using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

static class Server
{
    const int MaxHeaderBytes = 65536;
    const int RequestTimeoutMs = 30000;
    const long MaxBodyBytes = 256L * 1024L * 1024L;
    const int CopyBufferSize = 65536;
    const int DefaultIdleMinutes = 30;

    static TcpListener _listener;
    static int _port;
    static string _secret;
    static long _lastActivityTicks;

    public static int Run()
    {
        Program.LogLine("serve mode starting");
        Mutex running = new Mutex(false, "OnlyOfficePersonalOpener.Server");

        if (!TryBind(Program.PreferredPort, out _listener, out _port))
        {
            Program.LogLine("preferred port unavailable: " + Program.PreferredPort);
            if (!TryBind(0, out _listener, out _port))
            {
                Program.LogLine("random port bind failed");
                return 2;
            }
        }

        _secret = Util.NewSecret();
        Program.Secret = _secret;
        Program.Port = _port;

        if (!Discovery.Write(_port, Process.GetCurrentProcess().Id, _secret))
        {
            Program.LogLine("discovery write failed: " + Discovery.FilePath);
            try { _listener.Stop(); }
            catch { }
            return 3;
        }

        Program.LogLine("server listening on 127.0.0.1:" + _port);
        _lastActivityTicks = DateTime.UtcNow.Ticks;

        Thread monitor = new Thread(MonitorLoop);
        monitor.IsBackground = true;
        monitor.Start();

        try
        {
            while (true)
            {
                TcpClient client = _listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(new WaitCallback(HandleClient), client);
            }
        }
        catch (Exception ex)
        {
            Program.LogLine("accept failed: " + ex.Message);
            return 4;
        }
    }

    static bool TryBind(int port, out TcpListener listener, out int boundPort)
    {
        listener = null;
        boundPort = 0;
        try
        {
            TcpListener candidate = new TcpListener(IPAddress.Loopback, port);
            candidate.ExclusiveAddressUse = true;
            candidate.Start();
            listener = candidate;
            boundPort = ((IPEndPoint)candidate.LocalEndpoint).Port;
            return true;
        }
        catch
        {
            return false;
        }
    }

    static void MonitorLoop()
    {
        int minutes = DefaultIdleMinutes;
        int configured;
        string text = Environment.GetEnvironmentVariable("OOPENER_IDLE_MINUTES");
        if (!string.IsNullOrEmpty(text)
            && int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out configured)
            && configured >= 0)
        {
            minutes = configured;
        }

        while (true)
        {
            Thread.Sleep(5000);
            Sessions.RemoveExpired();

            if (minutes == 0)
            {
                continue;
            }

            List<Session> sessions = Sessions.Snapshot();
            bool saving = false;
            for (int i = 0; i < sessions.Count; i++)
            {
                if (sessions[i].Saving)
                {
                    saving = true;
                    break;
                }
            }
            if (saving)
            {
                continue;
            }

            long last = Interlocked.Read(ref _lastActivityTicks);
            if (TimeSpan.FromTicks(DateTime.UtcNow.Ticks - last).TotalMinutes < minutes)
            {
                continue;
            }

            Program.LogLine("idle timeout, exiting");
            Discovery.Remove(_port, Process.GetCurrentProcess().Id);
            Environment.Exit(0);
        }
    }

    static void HandleClient(object state)
    {
        TcpClient client = state as TcpClient;
        if (client == null)
        {
            return;
        }

        try
        {
            using (client)
            {
                client.NoDelay = true;
                client.ReceiveTimeout = RequestTimeoutMs;
                client.SendTimeout = RequestTimeoutMs;
                NetworkStream stream = client.GetStream();

                string head = ReadHead(stream);
                if (head == null)
                {
                    return;
                }

                Interlocked.Exchange(ref _lastActivityTicks, DateTime.UtcNow.Ticks);

                int lineEnd = head.IndexOf("\r\n", StringComparison.Ordinal);
                string requestLine = lineEnd >= 0 ? head.Substring(0, lineEnd) : head;
                string[] parts = requestLine.Split(' ');
                if (parts.Length < 2)
                {
                    SendError(stream, 400, "Bad Request");
                    return;
                }

                string method = parts[0].ToUpperInvariant();
                string target = parts[1];
                bool headOnly = method == "HEAD";
                if (method != "GET" && method != "HEAD" && method != "PUT" && method != "POST")
                {
                    SendError(stream, 405, "Method Not Allowed");
                    return;
                }

                Dictionary<string, string> headers = ParseHeaders(head);
                if (!HostAllowed(headers))
                {
                    SendError(stream, 403, "Forbidden");
                    return;
                }

                string contentLengthValue;
                string rangeValue;
                headers.TryGetValue("Content-Length", out contentLengthValue);
                headers.TryGetValue("Range", out rangeValue);
                _currentContentLength = contentLengthValue;
                _currentRange = rangeValue;
                _currentOrigin = GetHeader(headers, "Origin");

                string path;
                string query;
                if (!SplitTarget(target, out path, out query))
                {
                    SendError(stream, 400, "Bad Request");
                    return;
                }

                if (path == "/__health")
                {
                    HandleHealth(stream, query);
                    return;
                }
                if (path == "/__version")
                {
                    SendText(stream, 200, "OK", "{\"engine\":\"" + Util.JsonEscape(Program.EngineVersion)
                        + "\",\"proto\":" + Program.ProtocolVersion + "}", "application/json; charset=utf-8");
                    return;
                }
                if (path == "/__open")
                {
                    HandleOpen(stream, query);
                    return;
                }
                if (path == "/__shutdown")
                {
                    HandleShutdown(stream, query);
                    return;
                }

                if (path.StartsWith("/__doc/", StringComparison.Ordinal))
                {
                    HandleDoc(stream, path, query, headOnly);
                    return;
                }
                if (path.StartsWith("/__status/", StringComparison.Ordinal))
                {
                    HandleStatus(stream, path, query);
                    return;
                }
                if (path.StartsWith("/__save/", StringComparison.Ordinal))
                {
                    HandleSave(stream, path, query, false);
                    return;
                }
                if (path.StartsWith("/__recovery/", StringComparison.Ordinal))
                {
                    if (method == "PUT")
                    {
                        HandleSave(stream, path, query, true);
                    }
                    else
                    {
                        HandleRecoveryStatus(stream, path, query);
                    }
                    return;
                }
                if (path.StartsWith("/__heartbeat/", StringComparison.Ordinal))
                {
                    HandleHeartbeat(stream, path, query);
                    return;
                }
                if (path.StartsWith("/__close/", StringComparison.Ordinal))
                {
                    HandleClose(stream, path, query);
                    return;
                }
                if (path.StartsWith("/__restore/", StringComparison.Ordinal))
                {
                    HandleRestore(stream, path, query);
                    return;
                }
                if (path.StartsWith("/__discard-recovery/", StringComparison.Ordinal))
                {
                    HandleDiscardRecovery(stream, path, query);
                    return;
                }

                if (method == "GET" || method == "HEAD")
                {
                    HandleStatic(stream, path, headOnly, headers);
                    return;
                }

                SendError(stream, 404, "Not Found");
            }
        }
        catch (Exception ex)
        {
            Program.LogLine("client error: " + ex.Message);
        }
    }

    static string ReadHead(NetworkStream stream)
    {
        // Read byte-by-byte so a body that arrives in the same TCP segment is not
        // swallowed together with the header.
        StringBuilder sb = new StringBuilder();
        byte[] one = new byte[1];
        DateTime deadline = DateTime.UtcNow.AddMilliseconds(RequestTimeoutMs);

        while (sb.Length < MaxHeaderBytes)
        {
            if (DateTime.UtcNow > deadline)
            {
                return null;
            }
            int read;
            try
            {
                read = stream.Read(one, 0, 1);
            }
            catch
            {
                return null;
            }
            if (read <= 0)
            {
                break;
            }
            sb.Append((char)one[0]);
            int n = sb.Length;
            if (n >= 4
                && sb[n - 1] == '\n' && sb[n - 2] == '\r'
                && sb[n - 3] == '\n' && sb[n - 4] == '\r')
            {
                break;
            }
        }

        if (sb.Length == 0)
        {
            return null;
        }
        return sb.ToString();
    }

    static Dictionary<string, string> ParseHeaders(string head)
    {
        Dictionary<string, string> headers =
            new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        string[] lines = head.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        for (int i = 1; i < lines.Length; i++)
        {
            string line = lines[i];
            if (line.Length == 0)
            {
                break;
            }
            int colon = line.IndexOf(':');
            if (colon <= 0)
            {
                continue;
            }
            headers[line.Substring(0, colon).Trim()] = line.Substring(colon + 1).Trim();
        }
        return headers;
    }

    static bool HostAllowed(Dictionary<string, string> headers)
    {
        string host;
        if (!headers.TryGetValue("Host", out host) || string.IsNullOrEmpty(host))
        {
            return true;
        }
        return string.Equals(host, "127.0.0.1:" + _port, StringComparison.OrdinalIgnoreCase)
            || string.Equals(host, "127.0.0.1", StringComparison.OrdinalIgnoreCase);
    }

    static bool OriginAllowed(Dictionary<string, string> headers)
    {
        string origin;
        if (!headers.TryGetValue("Origin", out origin) || string.IsNullOrEmpty(origin))
        {
            return true;
        }
        return string.Equals(origin, "http://127.0.0.1:" + _port, StringComparison.OrdinalIgnoreCase);
    }

    static bool SplitTarget(string target, out string path, out string query)
    {
        path = null;
        query = string.Empty;
        if (string.IsNullOrEmpty(target))
        {
            return false;
        }
        if (target[0] != '/')
        {
            Uri uri;
            if (!Uri.TryCreate(target, UriKind.Absolute, out uri))
            {
                return false;
            }
            path = uri.AbsolutePath;
            query = uri.Query.Length > 0 ? uri.Query.Substring(1) : string.Empty;
            return true;
        }
        int question = target.IndexOf('?');
        if (question >= 0)
        {
            path = target.Substring(0, question);
            query = target.Substring(question + 1);
        }
        else
        {
            path = target;
        }
        return true;
    }

    static Session RequireSession(string sid, string query)
    {
        string token = Util.QueryValue(query, "t");
        return Sessions.Get(sid, token);
    }

    static void HandleHealth(NetworkStream stream, string query)
    {
        string key = Util.QueryValue(query, "k");
        if (key == null || !Util.FixedTimeEquals(key, _secret))
        {
            SendError(stream, 403, "Forbidden");
            return;
        }
        SendText(stream, 200, "OK", Discovery.HealthBody(), "text/plain; charset=utf-8");
    }

    static void HandleOpen(NetworkStream stream, string query)
    {
        string key = Util.QueryValue(query, "k");
        if (key == null || !Util.FixedTimeEquals(key, _secret))
        {
            SendError(stream, 403, "Forbidden");
            return;
        }

        string encoded = Util.QueryValue(query, "p");
        if (string.IsNullOrEmpty(encoded))
        {
            SendError(stream, 400, "missing path");
            return;
        }

        string path;
        try
        {
            path = Encoding.UTF8.GetString(Util.Base64UrlDecode(encoded));
        }
        catch
        {
            SendError(stream, 400, "bad path");
            return;
        }

        string error;
        Session session = Sessions.Create(path, out error);
        if (session == null)
        {
            SendError(stream, 400, error);
            return;
        }

        string token = Sessions.TokenFor(session);
        SendText(stream, 200, "OK", session.Sid + "|" + token, "text/plain; charset=utf-8");
    }

    static void HandleShutdown(NetworkStream stream, string query)
    {
        string key = Util.QueryValue(query, "k");
        if (key == null || !Util.FixedTimeEquals(key, _secret))
        {
            SendError(stream, 403, "Forbidden");
            return;
        }
        SendText(stream, 200, "OK", "bye", "text/plain; charset=utf-8");
        ThreadPool.QueueUserWorkItem(delegate(object state)
        {
            Thread.Sleep(200);
            Discovery.Remove(_port, Process.GetCurrentProcess().Id);
            Environment.Exit(0);
        });
    }

    static void HandleStatic(NetworkStream stream, string path, bool headOnly,
        Dictionary<string, string> headers)
    {
        string decoded;
        try
        {
            decoded = Uri.UnescapeDataString(path);
        }
        catch
        {
            SendError(stream, 400, "Bad Request");
            return;
        }

        if (decoded.IndexOf('\0') >= 0)
        {
            SendError(stream, 400, "Bad Request");
            return;
        }

        string relative = decoded.TrimStart('/').Replace('/', '\\');
        if (relative.Length == 0)
        {
            relative = "app.html";
        }

        string webRoot = Path.Combine(Program.Root, "web");
        string full;
        try
        {
            full = Path.GetFullPath(Path.Combine(webRoot, relative));
        }
        catch
        {
            SendError(stream, 400, "Bad Request");
            return;
        }

        string prefix = Path.GetFullPath(webRoot).TrimEnd('\\') + "\\";
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
        {
            SendError(stream, 404, "Not Found");
            return;
        }
        if (!File.Exists(full))
        {
            SendError(stream, 404, "Not Found");
            return;
        }

        bool vendor = decoded.IndexOf("/vendor/", StringComparison.OrdinalIgnoreCase) > 0;
        ServeFile(stream, full, headOnly, Util.MimeFor(full), vendor ? "public, max-age=31536000, immutable" : "no-cache", true);
    }

    static void HandleDoc(NetworkStream stream, string path, string query, bool headOnly)
    {
        string rest = path.Substring("/__doc/".Length);
        int slash = rest.IndexOf('/');
        string sid = slash >= 0 ? rest.Substring(0, slash) : rest;
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }

        ServeFile(stream, session.Path, headOnly, Util.MimeFor(session.Path), "no-store", true);
    }

    static void HandleStatus(NetworkStream stream, string path, string query)
    {
        string sid = path.Substring("/__status/".Length);
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }

        StringBuilder json = new StringBuilder();
        json.Append("{\"fileName\":\"").Append(Util.JsonEscape(session.FileName));
        json.Append("\",\"fileType\":\"").Append(Util.JsonEscape(session.FileType));
        json.Append("\",\"size\":").Append(session.BaseSize);
        json.Append(",\"mtimeUtc\":\"").Append(Util.IsoUtc(session.BaseMtimeUtc));
        json.Append("\",\"readOnly\":").Append(session.ReadOnly ? "true" : "false");
        json.Append(",\"saveCount\":").Append(session.SaveCount);
        json.Append(",\"expiresUnix\":").Append(session.ExpiresUnix);
        json.Append("}");
        SendText(stream, 200, "OK", json.ToString(), "application/json; charset=utf-8");
    }

    static void HandleRecoveryStatus(NetworkStream stream, string path, string query)
    {
        string sid = path.Substring("/__recovery/".Length);
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }

        RecoveryInfo info = Storage.GetRecoveryInfo(session);
        StringBuilder json = new StringBuilder();
        json.Append("{\"exists\":").Append(info.Exists ? "true" : "false");
        json.Append(",\"savedAtUtc\":\"").Append(Util.JsonEscape(info.SavedAtUtc));
        json.Append("\",\"size\":").Append(info.Size);
        json.Append("}");
        SendText(stream, 200, "OK", json.ToString(), "application/json; charset=utf-8");
    }

    static void HandleHeartbeat(NetworkStream stream, string path, string query)
    {
        string sid = path.Substring("/__heartbeat/".Length);
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }
        SendText(stream, 200, "OK", "{\"ok\":true}", "application/json; charset=utf-8");
    }

    static void HandleClose(NetworkStream stream, string path, string query)
    {
        string sid = path.Substring("/__close/".Length);
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }
        Sessions.Remove(sid);
        SendText(stream, 200, "OK", "{\"ok\":true}", "application/json; charset=utf-8");
    }

    static void HandleRestore(NetworkStream stream, string path, string query)
    {
        string sid = path.Substring("/__restore/".Length);
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }
        if (!OriginAllowedValue(_currentOrigin))
        {
            SendError(stream, 403, "Forbidden");
            return;
        }

        SaveResult result = Storage.RestoreRecovery(session);
        if (!result.Ok)
        {
            SendSaveError(stream, 500, result.Code, result.Message);
            return;
        }
        string json = "{\"ok\":true,\"size\":" + result.Size
            + ",\"mtime\":\"" + Util.IsoUtc(result.MtimeUtc) + "\"}";
        SendText(stream, 200, "OK", json, "application/json; charset=utf-8");
    }

    static void HandleDiscardRecovery(NetworkStream stream, string path, string query)
    {
        string sid = path.Substring("/__discard-recovery/".Length);
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }
        Storage.DeleteRecovery(session);
        SendText(stream, 200, "OK", "{\"ok\":true}", "application/json; charset=utf-8");
    }

    static void HandleSave(NetworkStream stream, string path, string query, bool recovery)
    {
        string prefix = recovery ? "/__recovery/" : "/__save/";
        string sid = path.Substring(prefix.Length);
        Session session = RequireSession(sid, query);
        if (session == null)
        {
            SendError(stream, 403, "Forbidden");
            return;
        }
        if (session.ReadOnly)
        {
            SendSaveError(stream, 403, "readonly", "文件是只读的");
            return;
        }
        if (!OriginAllowedValue(_currentOrigin))
        {
            SendSaveError(stream, 403, "forbidden", "跨源请求被拒绝");
            return;
        }
        if (session.Saving)
        {
            SendSaveError(stream, 409, "busy", "已有保存在进行");
            return;
        }

        string dir = recovery
            ? Storage.RecoveryDir
            : Path.GetDirectoryName(session.Path);
        if (string.IsNullOrEmpty(dir))
        {
            SendSaveError(stream, 400, "bad_path", "无法确定保存目录");
            return;
        }
        try
        {
            Directory.CreateDirectory(dir);
        }
        catch (Exception ex)
        {
            SendSaveError(stream, 500, "io", "无法创建目录：" + ex.Message);
            return;
        }

        string temp = Path.Combine(dir, "." + Path.GetFileName(session.Path) + "."
            + Guid.NewGuid().ToString("N") + ".tmp");

        session.Saving = true;
        Program.LogLine((recovery ? "recovery request: " : "save request: ")
            + session.FileName + " force=" + Util.QueryValue(query, "force"));
        try
        {
            string error;
            if (!ReadBodyToFile(stream, temp, out error))
            {
                Program.LogLine("save body failed: " + error);
                SendSaveError(stream, 413, "too_large", error);
                return;
            }
            Program.LogLine("save body: " + new FileInfo(temp).Length + " bytes");

            SaveResult result = recovery
                ? Storage.WriteRecovery(session, temp)
                : Storage.Save(session, temp, Util.QueryValue(query, "force") == "1");

            if (!result.Ok)
            {
                Program.LogLine("save failed: " + result.Code + " " + result.Message);
                int status = result.Code == "conflict" ? 409
                    : result.Code == "invalid" ? 400
                    : result.Code == "missing" ? 404
                    : 500;
                SendSaveError(stream, status, result.Code, result.Message);
                return;
            }
            Program.LogLine("save ok: size=" + result.Size
                + (result.SavedAs == null ? "" : " savedAs=" + result.SavedAs));

            StringBuilder json = new StringBuilder();
            json.Append("{\"ok\":true,\"size\":").Append(result.Size);
            json.Append(",\"mtime\":\"").Append(Util.IsoUtc(result.MtimeUtc));
            json.Append("\",\"backup\":");
            if (result.Backup == null) json.Append("null");
            else json.Append("\"").Append(Util.JsonEscape(result.Backup)).Append("\"");
            json.Append(",\"savedAs\":");
            if (result.SavedAs == null) json.Append("null");
            else json.Append("\"").Append(Util.JsonEscape(result.SavedAs)).Append("\"");
            json.Append(",\"message\":\"").Append(Util.JsonEscape(result.Message)).Append("\"}");
            SendText(stream, 200, "OK", json.ToString(), "application/json; charset=utf-8");
        }
        finally
        {
            session.Saving = false;
            try
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
            catch { }
        }
    }

    static void SendSaveError(NetworkStream stream, int status, string code, string message)
    {
        string json = "{\"ok\":false,\"code\":\"" + Util.JsonEscape(code)
            + "\",\"message\":\"" + Util.JsonEscape(message) + "\"}";
        SendText(stream, status, "Error", json, "application/json; charset=utf-8");
    }

    static bool ReadBodyToFile(NetworkStream stream, string tempPath, out string error)
    {
        error = null;
        try
        {
            long length;
            if (string.IsNullOrEmpty(_currentContentLength)
                || !long.TryParse(_currentContentLength.Trim(), out length))
            {
                error = "缺少 Content-Length";
                return false;
            }
            if (length < 0 || length > MaxBodyBytes)
            {
                error = "请求体过大";
                return false;
            }

            using (FileStream file = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                byte[] buffer = new byte[CopyBufferSize];
                long remaining = length;
                while (remaining > 0)
                {
                    int want = (int)Math.Min(buffer.Length, remaining);
                    int read = stream.Read(buffer, 0, want);
                    if (read <= 0)
                    {
                        error = "请求体不完整";
                        return false;
                    }
                    file.Write(buffer, 0, read);
                    remaining -= read;
                }
                file.Flush(true);
            }
            return true;
        }
        catch (Exception ex)
        {
            error = "读取请求体失败：" + ex.Message;
            return false;
        }
    }

    [ThreadStatic]
    static string _currentContentLength;

    [ThreadStatic]
    static string _currentRange;

    [ThreadStatic]
    static string _currentOrigin;

    static string GetHeader(Dictionary<string, string> headers, string name)
    {
        string value;
        return headers.TryGetValue(name, out value) ? value : null;
    }

    static bool OriginAllowedValue(string origin)
    {
        if (string.IsNullOrEmpty(origin))
        {
            return true;
        }
        return string.Equals(origin, "http://127.0.0.1:" + _port, StringComparison.OrdinalIgnoreCase);
    }

    static void ServeFile(NetworkStream stream, string fullPath, bool headOnly,
        string contentType, string cacheControl, bool allowRange)
    {
        FileStream file;
        try
        {
            file = new FileStream(fullPath, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete, CopyBufferSize);
        }
        catch
        {
            SendError(stream, 404, "Not Found");
            return;
        }

        try
        {
            long length = file.Length;
            DateTime lastWrite = File.GetLastWriteTimeUtc(fullPath);
            long start = 0;
            long end = length - 1;
            bool partial = false;

            if (allowRange && !string.IsNullOrEmpty(_currentRange))
            {
                if (TryParseRange(_currentRange, length, out start, out end))
                {
                    partial = true;
                }
            }

            StringBuilder head = new StringBuilder();
            head.Append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            head.Append("Server: OnlyOfficePersonalOpener\r\n");
            head.Append("Date: ").Append(DateTime.UtcNow.ToString("R", CultureInfo.InvariantCulture)).Append("\r\n");
            head.Append("Content-Type: ").Append(contentType).Append("\r\n");
            head.Append("Content-Length: ").Append(partial ? (end - start + 1) : length).Append("\r\n");
            head.Append("Last-Modified: ").Append(lastWrite.ToString("R", CultureInfo.InvariantCulture)).Append("\r\n");
            head.Append("Cache-Control: ").Append(cacheControl).Append("\r\n");
            head.Append("Accept-Ranges: bytes\r\n");
            head.Append("Connection: close\r\n");
            head.Append("X-Content-Type-Options: nosniff\r\n");
            if (partial)
            {
                head.Append("Content-Range: bytes ").Append(start).Append('-').Append(end)
                    .Append('/').Append(length).Append("\r\n");
            }
            head.Append("\r\n");

            byte[] header = Encoding.ASCII.GetBytes(head.ToString());
            stream.Write(header, 0, header.Length);
            if (headOnly)
            {
                return;
            }

            file.Position = start;
            long remaining = partial ? end - start + 1 : length;
            byte[] buffer = new byte[CopyBufferSize];
            while (remaining > 0)
            {
                int want = (int)Math.Min(buffer.Length, remaining);
                int read = file.Read(buffer, 0, want);
                if (read <= 0)
                {
                    break;
                }
                stream.Write(buffer, 0, read);
                remaining -= read;
            }
        }
        catch
        {
        }
        finally
        {
            file.Dispose();
        }
    }

    static bool TryParseRange(string value, long size, out long start, out long end)
    {
        start = 0;
        end = size - 1;
        int eq = value.IndexOf('=');
        if (eq < 0)
        {
            return false;
        }
        string spec = value.Substring(eq + 1).Trim();
        int dash = spec.IndexOf('-');
        if (dash < 0)
        {
            return false;
        }
        string a = spec.Substring(0, dash);
        string b = spec.Substring(dash + 1);
        if (a.Length == 0)
        {
            long suffix;
            if (!long.TryParse(b, out suffix) || suffix <= 0)
            {
                return false;
            }
            start = Math.Max(0, size - suffix);
            end = size - 1;
            return true;
        }
        if (!long.TryParse(a, out start) || start < 0)
        {
            return false;
        }
        if (b.Length == 0)
        {
            end = size - 1;
        }
        else if (!long.TryParse(b, out end) || end < start)
        {
            return false;
        }
        if (end >= size) end = size - 1;
        return start <= end && start < size;
    }

    static void SendText(NetworkStream stream, int status, string statusText, string body, string contentType)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(body ?? string.Empty);
        StringBuilder head = new StringBuilder();
        head.Append("HTTP/1.1 ").Append(status).Append(' ').Append(statusText).Append("\r\n");
        head.Append("Server: OnlyOfficePersonalOpener\r\n");
        head.Append("Date: ").Append(DateTime.UtcNow.ToString("R", CultureInfo.InvariantCulture)).Append("\r\n");
        head.Append("Content-Type: ").Append(contentType).Append("\r\n");
        head.Append("Content-Length: ").Append(bytes.Length).Append("\r\n");
        head.Append("Cache-Control: no-store\r\n");
        head.Append("Connection: close\r\n");
        head.Append("X-Content-Type-Options: nosniff\r\n");
        head.Append("\r\n");

        byte[] header = Encoding.ASCII.GetBytes(head.ToString());
        stream.Write(header, 0, header.Length);
        stream.Write(bytes, 0, bytes.Length);
    }

    static void SendError(NetworkStream stream, int status, string message)
    {
        SendText(stream, status, message, message, "text/plain; charset=utf-8");
    }
}
