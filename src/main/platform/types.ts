/**
 * Platform adapter contract.
 *
 * Every OS-specific decision lives behind this interface, in one module per
 * platform (`windows.ts`, `macos.ts`, `linux.ts`). Nothing else in the codebase
 * should branch on `process.platform` — it asks its platform adapter instead.
 *
 * Why this exists: an Electron app ships to Windows, macOS and Linux, and the
 * differences are not cosmetic. Filesystem naming rules, directory layout,
 * reserved names and tool locations all differ. Scattering `if (isWin)`
 * through feature code produces "Windows with fallbacks"; a per-OS adapter
 * produces genuine support for each.
 */

export type PlatformId = 'windows' | 'macos' | 'linux';

export interface AppDirectories {
  configDir: string;
  dataDir: string;
  downloadsDir: string;
  cacheDir: string;
  /** Per-OS conventional log directory (see each adapter). */
  logsDir: string;
  settingsFile: string;
  libraryFile: string;
  vaultFile: string;
  /** Global Ren'Py save root (per-game subfolders live inside). */
  renpySavesRoot: string;
  /** Global Unity saves root (per-developer/title subfolders inside). */
  unitySavesRoot: string;
}

/** BrowserWindow chrome for this OS (frame + title-bar style + who draws buttons). */
export interface WindowChrome {
  frame: boolean;
  titleBarStyle?: 'hidden' | 'hiddenInset';
  /**
   * Who provides the min/max/close buttons: `native` = the OS/WM draws
   * them (macOS traffic lights, KDE server decorations); `custom` = the
   * renderer draws its own compact controls.
   */
  controls: 'native' | 'custom';
  /**
   * App icon path relative to `build/icons/` (branding-kit output) for
   * BrowserWindow `icon:` (taskbar/Alt-Tab/title), or null when the OS
   * bundle icon suffices (macOS). Composition resolves it against
   * either the repo (dev) or `resources/app.asar.unpacked` (packaged).
   */
  iconFile: string | null;
}

export interface PlatformAdapter {
  readonly id: PlatformId;

  /**
   * Window chrome for this OS. macOS keeps the OS-provided traffic lights
   * (`hiddenInset`, top-left) — never recreate them; Windows is frameless
   * with renderer-drawn controls flush right; Linux varies by desktop
   * environment (see the Linux adapter — KDE gets native decorations).
   * `env` is injectable for tests; adapters that need no environment
   * ignore it.
   */
  windowChrome(env?: NodeJS.ProcessEnv): WindowChrome;

  /**
   * Per-platform application directory layout.
   *
   * @param rootOverride Replace the platform-derived base entirely. Tests use
   *   this to point at a temp directory instead of the user's real profile.
   */
  directories(rootOverride?: string): AppDirectories;

  /**
   * Make a string safe as a single path segment **on this OS**.
   *
   * Note this is per-platform, so the same title can yield a different name on
   * different systems. Callers that need a name portable across all three
   * should use `portableFileName` instead.
   */
  sanitizeFileName(input: string): string;

  /**
   * True when a path segment is legal on this OS without modification.
   * Used to validate names that arrived from elsewhere (imports, restored
   * downloads) rather than to generate them.
   */
  isValidFileName(name: string): boolean;

  /**
   * Directories where installed programs conventionally live, most
   * conventional first.
   *
   * Used to locate tools by probing — deliberately **not** by reading
   * file-type associations, which Windows 11 protects with a machine-bound
   * hash (`UserChoiceLatest`) and the UCPD kernel driver. `PATH` is searched
   * in addition to these.
   */
  searchProgramDirs(): string[];
}
