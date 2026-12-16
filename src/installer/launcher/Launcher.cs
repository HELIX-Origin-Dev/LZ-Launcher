// LZ Launcher Setup — single-file portable launcher stub.
//
// The packaged Electron distribution (exe + DLLs + app.asar + embedded
// NSIS engine) is zipped into this exe as the "embedded.zip" resource,
// with a "stamp.txt" build marker. On run, the payload is extracted to
// %TEMP%\HELIX-Origin\LZ Launcher Setup\<stamp>\ (reused when the stamp
// matches), the real installer exe is started with the original arguments,
// and its exit code is propagated. Extraction cache lives in temp and
// is left for the OS to clean; the deliverable the user carries is
// this one exe only.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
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

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            string stamp = ReadStamp();
            string root = Path.Combine(
                Path.GetTempPath(), "HELIX-Origin", "LZ Launcher Setup", stamp);
            string exe = Path.Combine(root, "LZ Launcher Setup.exe");
            string marker = Path.Combine(root, ".stamp");
            bool fresh =
                !File.Exists(exe) ||
                !File.Exists(marker) ||
                File.ReadAllText(marker).Trim() != stamp;
            if (fresh)
            {
                ExtractPayload(root);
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
