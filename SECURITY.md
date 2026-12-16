# Security Policy

## Security Design

LZ Launcher is a local-first desktop app. Its security posture:

- **Locked-down web platform.** The renderer runs with `contextIsolation`,
  `sandbox: true`, and `nodeIntegration: false`; the default session denies
  all web permissions; navigation is policy-guarded; external links open in
  the system browser only for http(s) and never file: URLs. The preload
  bridge (`window.desktop`) is the renderer's entire view of the OS.
- **Secrets at rest.** Credentials (account session, privacy PIN)
  never live in plaintext config, logs, or settings files. They are held via
  Electron `safeStorage` (OS-backed protection) or as a salted PBKDF2 hash.
- **Local-only state.** Library, downloads, and settings live
  on-device in the per-OS application directories.
- **Logging is opt-in in production.** Packaged builds are silent
  unless debug logging is explicitly enabled, so detailed logs are
  never written to disk by default.

## Supported Versions

Security fixes are applied on `main` and shipped in the next tagged
release.

## Reporting a Vulnerability

Please report responsibly:

- Open a **Private Security Advisory** on
  [GitHub Security Advisories](https://github.com/HELIX-Origin-Dev/lz-launcher/security/advisories/new).
- Do not publicly disclose issues before a fix is available.
- Include your OS, LZ Launcher version, reproduction steps, and expected
  vs. actual behaviour. If debug logging was enabled, the log file
  (`main.log` in the per-OS logs directory) is helpful context.
