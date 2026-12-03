using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;

class SaveResult
{
    public bool Ok;
    public string Code;
    public string Message;
    public long Size;
    public DateTime MtimeUtc;
    public string Backup;
    public string SavedAs;

    public static SaveResult Fail(string code, string message)
    {
        SaveResult r = new SaveResult();
        r.Ok = false;
        r.Code = code;
        r.Message = message;
        return r;
    }
}

class RecoveryInfo
{
    public bool Exists;
    public string SavedAtUtc;
    public long Size;
    public string Path;
}

static class Storage
{
    public static string DataDir;

    public static string BackupsDir
    {
        get { return Path.Combine(DataDir, "backups"); }
    }

    public static string RecoveryDir
    {
        get { return Path.Combine(DataDir, "recovery"); }
    }

    public static bool ValidatePackage(string path, string fileType, out string error)
    {
        error = null;
        try
        {
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (fs.Length < 4)
                {
                    error = "文件太小";
                    return false;
                }
                byte[] head = new byte[4];
                int read = fs.Read(head, 0, 4);
                if (read != 4 || head[0] != 0x50 || head[1] != 0x4b || head[2] != 0x03 || head[3] != 0x04)
                {
                    error = "不是有效的 OOXML/ZIP 文件";
                    return false;
                }
                fs.Position = 0;

                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read, true))
                {
                    bool hasTypes = false;
                    bool hasMain = false;
                    string mainName = MainPartName(fileType);
                    int count = 0;
                    long total = 0;
                    foreach (ZipArchiveEntry entry in zip.Entries)
                    {
                        count++;
                        if (count > 20000)
                        {
                            error = "ZIP 条目过多";
                            return false;
                        }
                        total += entry.Length;
                        if (total > 1024L * 1024L * 1024L)
                        {
                            error = "ZIP 解压后过大";
                            return false;
                        }
                        if (string.Equals(entry.FullName, "[Content_Types].xml", StringComparison.OrdinalIgnoreCase))
                        {
                            hasTypes = true;
                        }
                        if (string.Equals(entry.FullName, mainName, StringComparison.OrdinalIgnoreCase))
                        {
                            hasMain = true;
                        }
                    }

                    if (!hasTypes || !hasMain)
                    {
                        error = "缺少 " + (hasTypes ? mainName : "[Content_Types].xml");
                        return false;
                    }
                }
            }
            return true;
        }
        catch (Exception ex)
        {
            error = "ZIP 校验失败：" + ex.Message;
            return false;
        }
    }

    static string MainPartName(string fileType)
    {
        if (fileType == "xlsx") return "xl/workbook.xml";
        if (fileType == "pptx") return "ppt/presentation.xml";
        return "word/document.xml";
    }

    public static SaveResult WriteRecovery(Session session, string tempPath)
    {
        try
        {
            string error;
            if (!ValidatePackage(tempPath, session.FileType, out error))
            {
                return SaveResult.Fail("invalid", error);
            }

            string dir = Path.Combine(RecoveryDir, Util.PathHash(session.Path));
            Directory.CreateDirectory(dir);
            string target = Path.Combine(dir, session.Sid + "." + session.FileType);
            MoveIntoPlace(tempPath, target);

            string metaPath = target + ".json";
            StringBuilder json = new StringBuilder();
            json.Append("{\n");
            json.Append("  \"originalPath\": \"").Append(Util.JsonEscape(session.Path)).Append("\",\n");
            json.Append("  \"fileType\": \"").Append(Util.JsonEscape(session.FileType)).Append("\",\n");
            json.Append("  \"baseMtimeUtc\": \"").Append(Util.IsoUtc(session.BaseMtimeUtc)).Append("\",\n");
            json.Append("  \"savedAtUtc\": \"").Append(Util.IsoUtc(DateTime.UtcNow)).Append("\",\n");
            json.Append("  \"size\": ").Append(new FileInfo(target).Length).Append(",\n");
            json.Append("  \"engine\": \"").Append(Util.JsonEscape(Program.EngineVersion)).Append("\"\n");
            json.Append("}\n");
            File.WriteAllText(metaPath, json.ToString(), new UTF8Encoding(false));

            SaveResult ok = new SaveResult();
            ok.Ok = true;
            ok.Size = new FileInfo(target).Length;
            ok.MtimeUtc = DateTime.UtcNow;
            ok.SavedAs = target;
            return ok;
        }
        catch (Exception ex)
        {
            return SaveResult.Fail("io", "写恢复副本失败：" + ex.Message);
        }
    }

    public static SaveResult Save(Session session, string tempPath, bool force)
    {
        try
        {
            string error;
            if (!ValidatePackage(tempPath, session.FileType, out error))
            {
                return SaveResult.Fail("invalid", error);
            }

            FileInfo current = new FileInfo(session.Path);
            if (!current.Exists)
            {
                return SaveResult.Fail("missing", "原文件已不存在");
            }

            if (!force
                && (current.Length != session.BaseSize
                    || Math.Abs((current.LastWriteTimeUtc - session.BaseMtimeUtc).TotalSeconds) > 1.0))
            {
                return SaveResult.Fail("conflict", "原文件已被其他程序修改");
            }

            string backup = null;
            try
            {
                backup = Backup(session);
            }
            catch (Exception ex)
            {
                return SaveResult.Fail("io", "备份失败，未覆盖原文件：" + ex.Message);
            }

            Exception last = null;
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try
                {
                    if (File.Exists(session.Path))
                    {
                        File.Replace(tempPath, session.Path, null, true);
                    }
                    else
                    {
                        File.Move(tempPath, session.Path);
                    }
                    last = null;
                    break;
                }
                catch (Exception ex)
                {
                    last = ex;
                    Thread.Sleep(200);
                }
            }

            SaveResult result = new SaveResult();
            result.Ok = true;
            result.Backup = backup;

            if (last != null)
            {
                string copy = SaveAsCopy(session, tempPath);
                result.SavedAs = copy;
                result.Size = new FileInfo(copy).Length;
                result.MtimeUtc = new FileInfo(copy).LastWriteTimeUtc;
                result.Message = "原文件被占用，已保存副本";
                DeleteRecovery(session);
                return result;
            }

            FileInfo saved = new FileInfo(session.Path);
            session.BaseMtimeUtc = saved.LastWriteTimeUtc;
            session.BaseSize = saved.Length;
            session.SaveCount++;
            result.Size = saved.Length;
            result.MtimeUtc = saved.LastWriteTimeUtc;
            DeleteRecovery(session);
            return result;
        }
        catch (Exception ex)
        {
            return SaveResult.Fail("io", "保存失败：" + ex.Message);
        }
    }

    static string Backup(Session session)
    {
        string dir = Path.Combine(BackupsDir, Util.PathHash(session.Path));
        Directory.CreateDirectory(dir);
        string name = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff", CultureInfo.InvariantCulture)
            + "." + session.FileType;
        string target = Path.Combine(dir, name);
        File.Copy(session.Path, target, true);
        TrimBackups(dir, session.FileType, 20);
        return target;
    }

    static void TrimBackups(string dir, string ext, int keep)
    {
        try
        {
            List<FileInfo> files = new List<FileInfo>();
            foreach (string f in Directory.GetFiles(dir, "*." + ext))
            {
                files.Add(new FileInfo(f));
            }
            files.Sort(delegate(FileInfo a, FileInfo b)
            {
                return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc);
            });
            for (int i = keep; i < files.Count; i++)
            {
                try { files[i].Delete(); }
                catch { }
            }
        }
        catch
        {
        }
    }

    static string SaveAsCopy(Session session, string tempPath)
    {
        string dir = Path.GetDirectoryName(session.Path);
        string baseName = Path.GetFileNameWithoutExtension(session.Path);
        string ext = Path.GetExtension(session.Path);
        string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
        string candidate = Path.Combine(dir, baseName + " (已保存副本 " + stamp + ")" + ext);
        int n = 2;
        while (File.Exists(candidate))
        {
            candidate = Path.Combine(dir, baseName + " (已保存副本 " + stamp + " " + n + ")" + ext);
            n++;
        }
        File.Copy(tempPath, candidate, false);
        try { File.Delete(tempPath); }
        catch { }
        return candidate;
    }

    static void MoveIntoPlace(string tempPath, string target)
    {
        if (File.Exists(target))
        {
            File.Replace(tempPath, target, null, true);
        }
        else
        {
            File.Move(tempPath, target);
        }
    }

    public static RecoveryInfo GetRecoveryInfo(Session session)
    {
        RecoveryInfo info = new RecoveryInfo();
        string target = Path.Combine(RecoveryDir, Util.PathHash(session.Path), session.Sid + "." + session.FileType);
        info.Path = target;
        info.Exists = File.Exists(target);
        if (info.Exists)
        {
            info.Size = new FileInfo(target).Length;
            try
            {
                string meta = File.ReadAllText(target + ".json");
                int p = meta.IndexOf("\"savedAtUtc\"", StringComparison.Ordinal);
                if (p >= 0)
                {
                    int q = meta.IndexOf('"', meta.IndexOf(':', p) + 1);
                    int r = meta.IndexOf('"', q + 1);
                    if (q >= 0 && r > q)
                    {
                        info.SavedAtUtc = meta.Substring(q + 1, r - q - 1);
                    }
                }
            }
            catch
            {
            }
        }
        return info;
    }

    public static SaveResult RestoreRecovery(Session session)
    {
        string recovery = Path.Combine(RecoveryDir, Util.PathHash(session.Path),
            session.Sid + "." + session.FileType);
        if (!File.Exists(recovery))
        {
            return SaveResult.Fail("missing", "恢复副本不存在");
        }

        string temp = null;
        try
        {
            string dir = Path.GetDirectoryName(session.Path);
            temp = Path.Combine(dir, "." + Path.GetFileName(session.Path) + "."
                + Guid.NewGuid().ToString("N") + ".restore.tmp");
            File.Copy(recovery, temp, true);
            SaveResult result = Save(session, temp, true);
            if (result.Ok)
            {
                DeleteRecovery(session);
            }
            return result;
        }
        catch (Exception ex)
        {
            return SaveResult.Fail("io", "恢复失败：" + ex.Message);
        }
        finally
        {
            try
            {
                if (temp != null && File.Exists(temp)) File.Delete(temp);
            }
            catch { }
        }
    }

    public static void DeleteRecovery(Session session)
    {
        try
        {
            string dir = Path.Combine(RecoveryDir, Util.PathHash(session.Path));
            string target = Path.Combine(dir, session.Sid + "." + session.FileType);
            if (File.Exists(target)) File.Delete(target);
            if (File.Exists(target + ".json")) File.Delete(target + ".json");
        }
        catch
        {
        }
    }
}
