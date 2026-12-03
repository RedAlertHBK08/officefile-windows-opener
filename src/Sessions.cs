using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

class Session
{
    public string Sid;
    public string Path;
    public string FileName;
    public string FileType;
    public DateTime BaseMtimeUtc;
    public long BaseSize;
    public bool ReadOnly;
    public DateTime CreatedUtc;
    public DateTime LastSeenUtc;
    public bool Saving;
    public int SaveCount;
    public long ExpiresUnix;
}

static class Sessions
{
    static readonly object _lock = new object();
    static readonly Dictionary<string, Session> _map =
        new Dictionary<string, Session>(StringComparer.Ordinal);
    const int TtlHours = 12;

    public static Session Create(string path, out string error)
    {
        error = null;
        Session session = null;
        try
        {
            string full = Path.GetFullPath(path);
            string ext = System.IO.Path.GetExtension(full).ToLowerInvariant();
            if (ext != ".docx" && ext != ".xlsx" && ext != ".pptx")
            {
                error = "只支持 .docx / .xlsx / .pptx";
                return null;
            }
            if (!File.Exists(full))
            {
                error = "文件不存在";
                return null;
            }

            FileInfo info = new FileInfo(full);
            if ((info.Attributes & FileAttributes.Directory) != 0)
            {
                error = "路径不是文件";
                return null;
            }

            using (FileStream probe = File.Open(full, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete))
            {
            }

            byte[] sidBytes = new byte[16];
            using (System.Security.Cryptography.RandomNumberGenerator rng =
                System.Security.Cryptography.RandomNumberGenerator.Create())
            {
                rng.GetBytes(sidBytes);
            }

            string sid = Util.Base64UrlEncode(sidBytes);
            long expires = Util.UnixSeconds(DateTime.UtcNow.AddHours(TtlHours));

            session = new Session();
            session.Sid = sid;
            session.Path = full;
            session.FileName = Path.GetFileName(full);
            session.FileType = ext.Substring(1);
            session.BaseMtimeUtc = info.LastWriteTimeUtc;
            session.BaseSize = info.Length;
            session.ReadOnly = info.IsReadOnly;
            session.CreatedUtc = DateTime.UtcNow;
            session.LastSeenUtc = DateTime.UtcNow;
            session.ExpiresUnix = expires;

            lock (_lock)
            {
                _map[sid] = session;
            }
            return session;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return null;
        }
    }

    public static string TokenFor(Session session)
    {
        return Util.Sign(Program.Secret,
            "v1|" + session.Sid + "|" + session.ExpiresUnix.ToString());
    }

    public static bool TokenValid(Session session, string token)
    {
        return session != null
            && token != null
            && Util.UnixSeconds(DateTime.UtcNow) <= session.ExpiresUnix
            && Util.FixedTimeEquals(TokenFor(session), token);
    }

    public static Session Get(string sid, string token)
    {
        if (string.IsNullOrEmpty(sid))
        {
            return null;
        }

        Session session;
        lock (_lock)
        {
            if (!_map.TryGetValue(sid, out session))
            {
                return null;
            }
        }

        if (!TokenValid(session, token))
        {
            return null;
        }

        session.LastSeenUtc = DateTime.UtcNow;
        return session;
    }

    public static void Remove(string sid)
    {
        lock (_lock)
        {
            _map.Remove(sid);
        }
    }

    public static List<Session> Snapshot()
    {
        lock (_lock)
        {
            return new List<Session>(_map.Values);
        }
    }

    public static void RemoveExpired()
    {
        List<string> remove = new List<string>();
        lock (_lock)
        {
            foreach (KeyValuePair<string, Session> pair in _map)
            {
                if (DateTime.UtcNow - pair.Value.LastSeenUtc > TimeSpan.FromHours(2))
                {
                    remove.Add(pair.Key);
                }
            }
            for (int i = 0; i < remove.Count; i++)
            {
                _map.Remove(remove[i]);
            }
        }
    }
}
