using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

class ServerInfo
{
    public readonly int Port;
    public readonly int Pid;
    public readonly string Secret;

    public ServerInfo(int port, int pid, string secret)
    {
        Port = port;
        Pid = pid;
        Secret = secret;
    }
}

static class Discovery
{
    static string _dir;

    public static string Dir
    {
        get
        {
            if (_dir == null)
            {
                _dir = ResolveDir();
            }
            return _dir;
        }
    }

    public static string FilePath
    {
        get { return Path.Combine(Dir, "server.txt"); }
    }

    static string ResolveDir()
    {
        string custom = Environment.GetEnvironmentVariable("OOPENER_STATE_DIR");
        if (!string.IsNullOrEmpty(custom))
        {
            string resolved;
            if (TryEnsureWritable(custom, out resolved))
            {
                return resolved;
            }
        }

        string local;
        if (TryEnsureWritable(Path.Combine(Program.Root, "state"), out local))
        {
            return local;
        }

        string userDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "OnlyOfficePersonalOpener");
        if (TryEnsureWritable(userDir, out local))
        {
            return local;
        }

        return Path.Combine(Path.GetTempPath(), "OnlyOfficePersonalOpener");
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

    public static string HealthBody()
    {
        return "OO|" + Program.ProtocolVersion + "|" + Program.RootHash + "|" + Program.EngineVersion;
    }

    public static bool Write(int port, int pid, string secret)
    {
        try
        {
            Directory.CreateDirectory(Dir);
            StringBuilder sb = new StringBuilder();
            sb.Append("proto=").Append(Program.ProtocolVersion).Append('\n');
            sb.Append("port=").Append(port).Append('\n');
            sb.Append("pid=").Append(pid).Append('\n');
            sb.Append("secret=").Append(secret).Append('\n');
            sb.Append("engine=").Append(Program.EngineVersion).Append('\n');
            sb.Append("root=").Append(Program.RootHash).Append('\n');
            sb.Append("started=").Append(Util.IsoUtc(DateTime.UtcNow)).Append('\n');

            string temp = FilePath + "." + Guid.NewGuid().ToString("N") + ".tmp";
            File.WriteAllText(temp, sb.ToString(), Encoding.ASCII);

            if (File.Exists(FilePath))
            {
                try
                {
                    File.Replace(temp, FilePath, null);
                    return true;
                }
                catch
                {
                }
                try
                {
                    File.Delete(FilePath);
                }
                catch
                {
                }
            }

            File.Move(temp, FilePath);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static bool TryLoad(out ServerInfo info)
    {
        info = null;
        try
        {
            if (!File.Exists(FilePath))
            {
                return false;
            }

            Dictionary<string, string> values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (string line in File.ReadAllLines(FilePath))
            {
                int equals = line.IndexOf('=');
                if (equals <= 0)
                {
                    continue;
                }
                values[line.Substring(0, equals).Trim()] = line.Substring(equals + 1).Trim();
            }

            string protoText;
            string portText;
            string pidText;
            string secret;
            if (!values.TryGetValue("proto", out protoText)
                || !values.TryGetValue("port", out portText)
                || !values.TryGetValue("pid", out pidText)
                || !values.TryGetValue("secret", out secret))
            {
                return false;
            }

            int proto;
            int port;
            int pid;
            if (!int.TryParse(protoText, NumberStyles.Integer, CultureInfo.InvariantCulture, out proto)
                || proto != Program.ProtocolVersion)
            {
                return false;
            }
            if (!int.TryParse(portText, NumberStyles.Integer, CultureInfo.InvariantCulture, out port)
                || port <= 0 || port > 65535)
            {
                return false;
            }
            if (!int.TryParse(pidText, NumberStyles.Integer, CultureInfo.InvariantCulture, out pid))
            {
                return false;
            }
            if (string.IsNullOrEmpty(secret) || secret.Length < 32)
            {
                return false;
            }

            info = new ServerInfo(port, pid, secret);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static void Remove(int port, int pid)
    {
        try
        {
            ServerInfo info;
            if (!TryLoad(out info))
            {
                return;
            }
            if (info.Pid == pid && info.Port == port)
            {
                File.Delete(FilePath);
            }
        }
        catch
        {
        }
    }
}
