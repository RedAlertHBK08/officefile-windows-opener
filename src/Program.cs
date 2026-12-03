using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Program
{
    public const int ProtocolVersion = 1;
    public const int PreferredPort = 8090;
    public const string EngineVersion = "9.3.0.133";

    public static string Root;
    public static string RootHash;
    public static string DataDir;
    public static string Secret;
    public static int Port;

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

    static int Main(string[] args)
    {
        try
        {
            Root = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            RootHash = Util.HashText(Path.GetFullPath(Root));
            DataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "OnlyOfficePersonalOpener");
            string customData = Environment.GetEnvironmentVariable("OOPENER_DATA_DIR");
            if (!string.IsNullOrEmpty(customData))
            {
                string resolved;
                if (TryEnsureWritable(customData, out resolved))
                {
                    DataDir = resolved;
                }
            }
            try { Directory.CreateDirectory(DataDir); }
            catch { DataDir = Path.Combine(Path.GetTempPath(), "OnlyOfficePersonalOpener"); }

            string writable;
            if (!TryEnsureWritable(DataDir, out writable))
            {
                string installData = Path.Combine(Root, "data");
                if (TryEnsureWritable(installData, out writable))
                {
                    DataDir = writable;
                }
                else
                {
                    DataDir = Path.Combine(Path.GetTempPath(), "OnlyOfficePersonalOpener");
                    try { Directory.CreateDirectory(DataDir); }
                    catch { }
                }
            }
            else
            {
                DataDir = writable;
            }

            Storage.DataDir = DataDir;
            LogLine("main start args=" + string.Join(" ", args) + " root=" + Root + " data=" + DataDir);
        }
        catch (Exception ex)
        {
            ShowError("初始化失败：" + ex.Message);
            return 1;
        }

        if (args.Length > 0 && args[0] == "--serve")
        {
            return Server.Run();
        }
        if (args.Length > 0 && args[0] == "--stop")
        {
            return StopServer();
        }
        if (args.Length == 0)
        {
            ShowError("请通过资源管理器右键 .docx / .xlsx / .pptx 选择“打开方式”，或把文件路径作为参数传入。");
            return 0;
        }

        return OpenFile(args[0]);
    }

    static int OpenFile(string argument)
    {
        string path;
        try
        {
            path = Path.GetFullPath(argument);
        }
        catch
        {
            ShowError("无法解析文件路径：\r\n" + argument);
            return 1;
        }

        LogLine("open request: " + path);

        string ext = Path.GetExtension(path).ToLowerInvariant();
        if (ext != ".docx" && ext != ".xlsx" && ext != ".pptx")
        {
            ShowError("只支持 .docx / .xlsx / .pptx：\r\n" + path);
            return 1;
        }

        if (!File.Exists(path))
        {
            ShowError("文件不存在：\r\n" + path);
            return 1;
        }

        if (!File.Exists(Path.Combine(Root, @"web\app.html")))
        {
            ShowError("安装目录缺少 web\\app.html：\r\n" + Root);
            return 1;
        }

        try
        {
            using (FileStream probe = File.Open(path, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete))
            {
            }
        }
        catch (Exception ex)
        {
            ShowError("无法读取文件：\r\n" + path + "\r\n\r\n" + ex.Message);
            return 1;
        }

        ServerInfo info;
        string error;
        if (!EnsureServer(out info, out error))
        {
            ShowError(error);
            return 1;
        }

        string openUrl = "http://127.0.0.1:" + info.Port + "/__open?k=" + info.Secret
            + "&p=" + Uri.EscapeDataString(Util.Base64UrlEncode(path));
        string response = HttpGet(openUrl, 5000);
        if (response == null)
        {
            ShowError("无法创建编辑会话（服务无响应）。");
            return 1;
        }

        string[] parts = response.Trim().Split('|');
        if (parts.Length != 2)
        {
            ShowError("编辑会话响应无效：" + response);
            return 1;
        }

        string url = "http://127.0.0.1:" + info.Port + "/?sid=" + Uri.EscapeDataString(parts[0])
            + "&t=" + Uri.EscapeDataString(parts[1]);
        try
        {
            Process.Start(url);
        }
        catch (Exception ex)
        {
            ShowError("无法打开浏览器：\r\n" + url + "\r\n\r\n" + ex.Message);
            return 1;
        }

        return 0;
    }

    static bool EnsureServer(out ServerInfo info, out string error)
    {
        info = null;
        error = null;

        Mutex mutex = null;
        bool locked = false;
        try
        {
            try
            {
                mutex = new Mutex(false, @"Local\OnlyOfficePersonalOpener.Server.Resolve");
                locked = mutex.WaitOne(20000, false);
            }
            catch (AbandonedMutexException)
            {
                locked = true;
            }
            catch
            {
                mutex = null;
            }

            ServerInfo existing;
            if (Discovery.TryLoad(out existing) && Validate(existing))
            {
                LogLine("reuse server port=" + existing.Port);
                info = existing;
                return true;
            }

            LogLine("starting server child");
            Process child;
            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = Assembly.GetExecutingAssembly().Location;
                startInfo.Arguments = "--serve";
                startInfo.WorkingDirectory = Root;
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = true;
                child = Process.Start(startInfo);
            }
            catch (Exception ex)
            {
                error = "无法启动内置服务器：\r\n" + ex.Message;
                return false;
            }

            Stopwatch watch = Stopwatch.StartNew();
            while (watch.ElapsedMilliseconds < 15000)
            {
                ServerInfo candidate;
                if (Discovery.TryLoad(out candidate) && candidate.Pid == child.Id && Validate(candidate))
                {
                    info = candidate;
                    return true;
                }
                if (child.HasExited)
                {
                    break;
                }
                Thread.Sleep(120);
            }

            if (child.HasExited)
            {
                error = "内置服务器启动失败（退出码 " + child.ExitCode + "）。\r\n\r\n"
                    + "请确认安装目录可写，或查看日志：" + Path.Combine(DataDir, "logs");
            }
            else
            {
                error = "内置服务器启动超时，请稍后重试。";
            }
            return false;
        }
        finally
        {
            if (locked && mutex != null)
            {
                try { mutex.ReleaseMutex(); }
                catch { }
            }
            if (mutex != null) mutex.Dispose();
        }
    }

    static int StopServer()
    {
        ServerInfo info;
        if (!Discovery.TryLoad(out info))
        {
            return 0;
        }

        string url = "http://127.0.0.1:" + info.Port + "/__shutdown?k=" + info.Secret;
        HttpPost(url, 3000);
        for (int i = 0; i < 15; i++)
        {
            Thread.Sleep(200);
            if (!Validate(info))
            {
                Discovery.Remove(info.Port, info.Pid);
                return 0;
            }
        }
        return 1;
    }

    static bool Validate(ServerInfo info)
    {
        string body = HttpGet("http://127.0.0.1:" + info.Port + "/__health?k=" + info.Secret, 1500);
        return body != null && body.Trim() == Discovery.HealthBody();
    }

    static bool TryEnsureWritable(string dir, out string resolved)
    {
        resolved = null;
        try
        {
            string full = Path.GetFullPath(dir);
            Directory.CreateDirectory(full);
            string probe = Path.Combine(full, ".write-test");
            File.WriteAllText(probe, "1");
            File.Delete(probe);
            resolved = full;
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static void LogLine(string message)
    {
        try
        {
            string dir = Path.Combine(DataDir, "logs");
            Directory.CreateDirectory(dir);
            string file = Path.Combine(dir, DateTime.Now.ToString("yyyy-MM-dd") + ".log");
            File.AppendAllText(file,
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture)
                + " " + message + Environment.NewLine,
                new UTF8Encoding(false));
        }
        catch
        {
        }
        Debug.WriteLine(message);
        try { Console.WriteLine(message); }
        catch { }
    }

    static string HttpGet(string url, int timeoutMs)
    {
        try
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
            request.Proxy = null;
            request.Method = "GET";
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;
            request.KeepAlive = false;
            request.AllowAutoRedirect = false;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (Stream stream = response.GetResponseStream())
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }
        catch
        {
            return null;
        }
    }

    static void HttpPost(string url, int timeoutMs)
    {
        try
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
            request.Proxy = null;
            request.Method = "POST";
            request.ContentLength = 0;
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;
            request.KeepAlive = false;
            request.AllowAutoRedirect = false;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            {
            }
        }
        catch
        {
        }
    }

    static void ShowError(string message)
    {
        try
        {
            MessageBoxW(IntPtr.Zero, message, "ONLYOFFICE Personal 文档编辑器", 0x00000010);
        }
        catch
        {
        }
    }
}
