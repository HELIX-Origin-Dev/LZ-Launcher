// LZ Launcher Setup — single-file portable launcher stub.
//
// The packaged Electron runtime is embedded as "embedded.zip" (cached
// by Electron runtime stamp under %LOCALAPPDATA%\HELIX-Origin\LZ Launcher
// Setup\runtime-<stamp>\ so app updates on the same Electron version
// skip re-extracting the ~358 MB runtime), the installer UI is embedded
// as "app.asar" (tiny, refreshed in place), and the signed NSIS engine
// is embedded separately as "engine.exe" (extracted in the background or
// on demand via `--extract-engine` so initial Setup UI display never
// blocks on unpacking the app payload). Supports all original arguments
// (incl. silent /S, /DIR=) and propagates the Setup exit code.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    private static Dictionary<string, string> ReadStamps()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("stamp.txt"))
        using (var r = new StreamReader(s, Encoding.UTF8))
        {
            string line;
            while ((line = r.ReadLine()) != null)
            {
                int idx = line.IndexOf('=');
                if (idx <= 0) continue;
                map[line.Substring(0, idx).Trim()] = line.Substring(idx + 1).Trim();
            }
        }
        return map;
    }

    private static string GetStamp(Dictionary<string, string> stamps, string key, string fallback)
    {
        string value;
        return stamps.TryGetValue(key, out value) && !string.IsNullOrEmpty(value)
            ? value
            : fallback;
    }

    private static void ExtractResourceAtomic(
        string resourceName,
        string destPath,
        string readyMarkerPath,
        string markerValue,
        bool reportProgress)
    {
        string dir = Path.GetDirectoryName(destPath);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        string partPath = destPath + ".part";
        var asm = Assembly.GetExecutingAssembly();
        using (var src = asm.GetManifestResourceStream(resourceName))
        {
            if (src == null)
                throw new InvalidOperationException("Missing embedded resource: " + resourceName);
            long total = src.Length;
            long copied = 0;
            int lastPercent = -1;
            var buffer = new byte[1024 * 1024];
            using (var dst = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                int read;
                while ((read = src.Read(buffer, 0, buffer.Length)) > 0)
                {
                    dst.Write(buffer, 0, read);
                    copied += read;
                    if (reportProgress && total > 0)
                    {
                        int pct = (int)((copied * 100L) / total);
                        if (pct != lastPercent)
                        {
                            lastPercent = pct;
                            Console.Out.WriteLine("PROGRESS " + pct);
                            Console.Out.Flush();
                        }
                    }
                }
            }
        }
        if (!string.IsNullOrEmpty(readyMarkerPath) && File.Exists(readyMarkerPath))
            File.Delete(readyMarkerPath);
        if (File.Exists(destPath))
            File.Delete(destPath);
        File.Move(partPath, destPath);
        if (!string.IsNullOrEmpty(readyMarkerPath))
            File.WriteAllText(readyMarkerPath, markerValue);
    }

    private static void PruneOldCaches(string baseDir, string keepRuntimeDirName, string keepEngineStamp)
    {
        try
        {
            if (!Directory.Exists(baseDir)) return;
            foreach (string dir in Directory.GetDirectories(baseDir))
            {
                string name = Path.GetFileName(dir);
                if (string.Equals(name, keepRuntimeDirName, StringComparison.OrdinalIgnoreCase)) continue;
                if (string.Equals(name, "engines", StringComparison.OrdinalIgnoreCase)) continue;
                try { Directory.Delete(dir, true); }
                catch { /* best effort */ }
            }
            string enginesRoot = Path.Combine(baseDir, "engines");
            if (!Directory.Exists(enginesRoot)) return;
            foreach (string dir in Directory.GetDirectories(enginesRoot))
            {
                string name = Path.GetFileName(dir);
                if (string.Equals(name, keepEngineStamp, StringComparison.OrdinalIgnoreCase)) continue;
                try { Directory.Delete(dir, true); }
                catch { /* best effort */ }
            }
        }
        catch
        {
            /* best effort */
        }
    }

    private static string Quote(string arg)
    {
        if (string.IsNullOrEmpty(arg))
            return "\"\"";
        if (arg.IndexOfAny(new[] { ' ', '\t', '"' }) < 0)
            return arg;
        var sb = new StringBuilder();
        sb.Append('"');
        foreach (var c in arg)
        {
            if (c == '"')
                sb.Append("\\\"");
            else
                sb.Append(c);
        }
        sb.Append('"');
        return sb.ToString();
    }

    private static void ExtractPayload(string root)
    {
        Directory.CreateDirectory(root);
        var asm = Assembly.GetExecutingAssembly();
        using (var stream = asm.GetManifestResourceStream("embedded.zip"))
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
        {
            foreach (var entry in archive.Entries)
            {
                string dest = Path.GetFullPath(Path.Combine(root, entry.FullName));
                if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                    continue; // zip-slip guard
                if (string.IsNullOrEmpty(entry.Name))
                {
                    Directory.CreateDirectory(dest);
                    continue;
                }
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                entry.ExtractToFile(dest, true);
            }
        }
    }

    /// <summary>
    /// First-run extraction (~hundreds of MB) behind a small splash, so
    /// the one-time wait reads as progress instead of a silent hang.
    /// Extraction runs on a worker thread while the splash pumps messages.
    /// </summary>
    private static void ExtractWithSplash(string root)
    {
        Exception error = null;
        var splash = new SplashForm("LZ Launcher Setup");
        var worker = new Thread(() =>
        {
            try { ExtractPayload(root); }
            catch (Exception ex) { error = ex; }
            finally
            {
                try { splash.BeginInvoke((Action)(() => splash.Close())); }
                catch { /* splash handle may already be gone */ }
            }
        });
        splash.Load += (s, e) => worker.Start();
        Application.Run(splash);
        worker.Join();
        if (error != null) throw error;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        var stamps = ReadStamps();
        string engineStamp = GetStamp(stamps, "engine", "engine");

        if (args.Length >= 2 && string.Equals(args[0], "--extract-engine", StringComparison.Ordinal))
        {
            try
            {
                string target = Path.GetFullPath(args[1]);
                string readyMarker = target + ".ready";
                if (File.Exists(target) && File.Exists(readyMarker) &&
                    File.ReadAllText(readyMarker).Trim() == engineStamp)
                {
                    return 0;
                }
                ExtractResourceAtomic("engine.exe", target, readyMarker, engineStamp, true);
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message);
                return 1;
            }
        }

        try
        {
            string runtimeStamp = GetStamp(stamps, "runtime", "runtime");
            string appStamp = GetStamp(stamps, "app", "app");
            string engineName = GetStamp(stamps, "engineName", "LZ Launcher Setup.exe");

            string baseDir = Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrEmpty(baseDir)) baseDir = Path.GetTempPath();
            string cacheBase = Path.Combine(baseDir, "HELIX-Origin", "LZ Launcher Setup");
            string runtimeDirName = "runtime-" + runtimeStamp;
            string root = Path.Combine(cacheBase, runtimeDirName);
            string exe = Path.Combine(root, "LZ Launcher Setup.exe");
            string runtimeMarker = Path.Combine(root, ".runtime-stamp");
            bool needRuntime =
                !File.Exists(exe) ||
                !File.Exists(runtimeMarker) ||
                File.ReadAllText(runtimeMarker).Trim() != runtimeStamp;
            if (needRuntime)
            {
                PruneOldCaches(cacheBase, runtimeDirName, engineStamp);
                ExtractWithSplash(root);
                File.WriteAllText(runtimeMarker, runtimeStamp);
            }
            else
            {
                PruneOldCaches(cacheBase, runtimeDirName, engineStamp);
            }

            string asarDest = Path.Combine(root, "resources", "app.asar");
            string appMarker = Path.Combine(root, ".app-stamp");
            bool needApp =
                !File.Exists(asarDest) ||
                !File.Exists(appMarker) ||
                File.ReadAllText(appMarker).Trim() != appStamp;
            if (needApp)
            {
                ExtractResourceAtomic("app.asar", asarDest, appMarker, appStamp, false);
            }

            string engineExe = Path.Combine(cacheBase, "engines", engineStamp, engineName);

            var sb = new StringBuilder();
            foreach (var a in args)
            {
                if (sb.Length > 0) sb.Append(' ');
                sb.Append(Quote(a));
            }
            var psi = new ProcessStartInfo(exe)
            {
                Arguments = sb.ToString(),
                WorkingDirectory = root,
                UseShellExecute = false,
            };
            psi.EnvironmentVariables["HELIX_SETUP_LAUNCHER_EXE"] = Assembly.GetExecutingAssembly().Location;
            psi.EnvironmentVariables["HELIX_SETUP_ENGINE_PATH"] = engineExe;
            psi.EnvironmentVariables["HELIX_SETUP_ENGINE_STAMP"] = engineStamp;
            using (var proc = Process.Start(psi))
            {
                proc.WaitForExit();
                return proc.ExitCode;
            }
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                ex.Message,
                "LZ Launcher Setup",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return 1;
        }
    }
}

/// <summary>Minimal borderless splash shown during first-run extraction.</summary>
internal sealed class SplashForm : Form
{
    public SplashForm(string appName)
    {
        Text = appName;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ShowInTaskbar = true;
        BackColor = Color.FromArgb(11, 13, 20);
        ClientSize = new Size(380, 130);

        var title = new Label
        {
            AutoSize = true,
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 13f, FontStyle.Bold),
            Text = appName,
            Location = new Point(24, 22),
        };
        var sub = new Label
        {
            AutoSize = true,
            ForeColor = Color.FromArgb(182, 190, 206),
            Font = new Font("Segoe UI", 9f),
            Text = "Preparing installer — extracting runtime files (cached when unchanged).",
            Location = new Point(24, 54),
            MaximumSize = new Size(332, 0),
        };
        Controls.Add(title);
        Controls.Add(sub);
    }
}
