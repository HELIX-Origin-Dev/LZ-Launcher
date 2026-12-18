// LZ Launcher Setup — single-file portable launcher stub.
//
// The packaged Electron distribution (exe + DLLs + app.asar + embedded
// NSIS engine) is zipped into this exe as the "embedded.zip" resource,
// with a "stamp.txt" build marker. On run, the payload is extracted to
// %LOCALAPPDATA%\HELIX-Origin\LZ Launcher Setup\<stamp>\ (persistent cache —
// survives temp cleanup; reused when the stamp matches), a splash is
// shown while a first-time extraction runs (so the wait never looks
// like a hang), the real installer exe is started with the original
// arguments, and its exit code is propagated.
using System;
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
    private static string ReadStamp()
    {
        using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("stamp.txt"))
        using (var r = new StreamReader(s))
        {
            return r.ReadToEnd().Trim();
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
        try
        {
            string stamp = ReadStamp();
            string baseDir = Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrEmpty(baseDir)) baseDir = Path.GetTempPath();
            string root = Path.Combine(
                baseDir, "HELIX-Origin", "LZ Launcher Setup", stamp);
            string exe = Path.Combine(root, "LZ Launcher Setup.exe");
            string marker = Path.Combine(root, ".stamp");
            bool fresh =
                !File.Exists(exe) ||
                !File.Exists(marker) ||
                File.ReadAllText(marker).Trim() != stamp;
            if (fresh)
            {
                ExtractWithSplash(root);
                File.WriteAllText(marker, stamp);
            }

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
            Text = "Preparing installer — first launch extracts the built-in files (one-time only).",
            Location = new Point(24, 54),
            MaximumSize = new Size(332, 0),
        };
        Controls.Add(title);
        Controls.Add(sub);
    }
}
