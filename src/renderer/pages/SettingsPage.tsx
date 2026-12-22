import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  ExternalLink,
  EyeOff,
  FolderCog,
  Gamepad2,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  Palette,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sliders,
  Trash2,
} from 'lucide-react';
import type {
  AccentPreset,
  AppSettings,
  HostVaultSummary,
  LewdZoneAuthState,
  PlatformFilter,
  TagItem,
} from '../../shared/types';
import { DEFAULT_MIRROR_PRIORITY, getHostMeta, isSupportedHost } from '../../shared/hosts';
import { LAUNCHER_ISSUES_URL, LEWDZONE_DISCORD_DISCLAIMER, LEWDZONE_DISCORD_URL } from '../../shared/links';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import type { Navigate } from '../routes';
import styles from './SettingsPage.module.scss';

type VaultKey = 'pixeldrainApiKey' | 'gofileToken' | 'fileknotCookie' | 'transfazeCookie';

const VAULT_FIELDS: { key: VaultKey; label: string; hint: string; placeholder: string }[] = [
  {
    key: 'pixeldrainApiKey',
    label: 'Pixeldrain API Key',
    hint: 'Removes free 6 GB/day throttle if you have a Pixeldrain Pro key.',
    placeholder: 'Paste Pixeldrain API key...',
  },
  {
    key: 'gofileToken',
    label: 'Gofile Account Token',
    hint: 'Optional personal Gofile token (otherwise anonymous guest sessions are used).',
    placeholder: 'Paste Gofile token...',
  },
  {
    key: 'fileknotCookie',
    label: 'FileKnot Session Cookie',
    hint: 'Optional Cookie header for FileKnot Premium instant downloads.',
    placeholder: 'filehost=...',
  },
  {
    key: 'transfazeCookie',
    label: 'Transfaze Session Cookie',
    hint: 'Optional Cookie header for Transfaze Premium instant downloads.',
    placeholder: 'xfss=...',
  },
];

const SPEED_OPTIONS = [
  { kbps: 0, label: 'Unlimited' },
  { kbps: 1024, label: '1 MB/s' },
  { kbps: 2560, label: '2.5 MB/s' },
  { kbps: 5120, label: '5 MB/s' },
  { kbps: 10240, label: '10 MB/s' },
  { kbps: 25600, label: '25 MB/s' },
  { kbps: 51200, label: '50 MB/s' },
];

const ACCENT_PRESETS: { id: AccentPreset; label: string; color: string }[] = [
  { id: 'crimson', label: 'Crimson', color: '#f43f5e' },
  { id: 'cyan', label: 'LZ Cyan', color: '#22b8cf' },
  { id: 'violet', label: 'Violet', color: '#a855f7' },
  { id: 'emerald', label: 'Emerald', color: '#10b981' },
  { id: 'amber', label: 'Amber', color: '#f59e0b' },
];

interface SettingsPageProps {
  settings: AppSettings;
  authState: LewdZoneAuthState;
  onSettingsPatch: (patch: Partial<AppSettings>) => Promise<void>;
  navigate: Navigate;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Settings: optional 7-Zip tool, storage & extraction, appearance/
 * tray/privacy (accent preset, SFW blur, PIN lock, boss key),
 * Smart Install mirror priority, encrypted host
 * credential vault, global excluded tags, cache controls, and the
 * community disclaimer. Account sign-in/logout lives in the LewdZone
 * Account section below (the standalone Profile page was merged here;
 * favorites/history/lists/notifications now live on the Dashboard).
 */
export function SettingsPage({ settings, authState, onSettingsPatch, navigate }: SettingsPageProps) {
  const isAndroid =
    typeof document !== 'undefined' && document.documentElement.dataset.platform === 'android';
  const [vault, setVault] = useState<HostVaultSummary | null>(null);
  const [vaultDrafts, setVaultDrafts] = useState<Partial<Record<VaultKey, string>>>({});
  const [pinDraft, setPinDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [catalogTags, setCatalogTags] = useState<TagItem[]>([]);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [steamBusy, setSteamBusy] = useState(false);
  const [activeLauncher, setActiveLauncher] = useState<{
    packageName: string;
    name: string;
    known: boolean;
    hint: string;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    void window.desktop?.vault
      .getSummary()
      .then(setVault)
      .catch(() => setVault(null));
    if (isAndroid && window.desktop?.system.getActiveLauncher) {
      void window.desktop.system
        .getActiveLauncher()
        .then((info) => {
          if (alive) setActiveLauncher(info);
        })
        .catch(() => undefined);
    }
    void window.desktop?.store
      .getTags()
      .then((t) => {
        if (alive) setCatalogTags(t);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isAndroid]);

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password || authBusy) return;
    setAuthBusy(true);
    try {
      await window.desktop?.auth.loginWithCredentials(identifier.trim(), password);
      setPassword('');
      setNotice('Signed in — community mirrors are unlocked.');
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  // Two-way favorites sync: local changes stay on this device until
  // this runs. The bridge compares both sides against the last-synced
  // baseline, so removals propagate too instead of resurrecting.
  const runTwoWaySync = async () => {
    if (syncBusy || !authState.isAuthenticated) return;
    setSyncBusy(true);
    try {
      const res = await window.desktop?.auth.syncFavorites();
      const pushed = res?.pushed ?? 0;
      const pulled = res?.pulled ?? 0;
      const conflicts = res?.conflicts ?? 0;
      setNotice(
        `Two-way sync complete — pushed ${pushed} change(s) to your account, pulled ${pulled} change(s) into your library${
          conflicts > 0 ? `; ${conflicts} conflict(s) resolved local-wins` : ''
        }.`
      );
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    } finally {
      setSyncBusy(false);
    }
  };

  const logout = async () => {
    setAuthBusy(true);
    try {
      await window.desktop?.auth.logout();
      setNotice('Signed out.');
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const refreshSession = async () => {
    setAuthBusy(true);
    try {
      await window.desktop?.auth.refresh();
      setNotice('Session refreshed.');
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const supportedPriority = settings.mirrorPriority.filter((slug) => isSupportedHost(slug));
  const moveHost = (idx: number, delta: -1 | 1) => {
    const next = [...supportedPriority];
    const target = idx + delta;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    void onSettingsPatch({ mirrorPriority: next });
  };

  const toggleExcludedTag = (slug: string) => {
    const cur = settings.globalExcludedTags || [];
    const next = cur.includes(slug) ? cur.filter((t) => t !== slug) : [...cur, slug];
    void onSettingsPatch({ globalExcludedTags: next });
  };

  const pickDirectory = (field: 'libraryDir' | 'downloadsDir', label: string) => {
    void (async () => {
      try {
        const picked = await window.desktop?.window.pickDirectory();
        if (picked) {
          await onSettingsPatch({ [field]: picked });
          setNotice(`${label} updated.`);
        }
      } catch (err: unknown) {
        setNotice(errorMessage(err));
      }
    })();
  };

  const toggleRow = (
    label: string,
    hint: string,
    value: boolean,
    onToggle: () => void,
    onLabel = 'Enabled',
    offLabel = 'Disabled'
  ) => (
    <div className={styles.row}>
      <div className={styles.rowInfo}>
        <strong>{label}</strong>
        <span>{hint}</span>
      </div>
      <Button variant={value ? 'primary' : 'secondary'} size="sm" onClick={onToggle}>
        {value ? onLabel : offLabel}
      </Button>
    </div>
  );

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1>Settings</h1>
        <p>
          {isAndroid
            ? 'Configure downloads, Smart Install mirror ranking, Android app drawer integration, privacy, and content filters.'
            : 'Configure game storage, Smart Install mirror ranking, privacy, and default content filters.'}
        </p>
      </div>

      {notice && (
        <div className={styles.notice} role="status">
          {notice}
          <button type="button" className={styles.noticeClose} onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <div className={styles.cardsGrid}>
      <section className={`${styles.card} ${styles.cardWide}`}>
        <h2>
          <ShieldCheck size={16} /> LewdZone Account
        </h2>

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <span>
              {authState.isAuthenticated && authState.user
                ? `Signed in as ${authState.user.name} — community mirrors unlocked.`
                : 'Sign in to unlock community download hosts. The password is never stored — only the session cookie and an optional username hint.'}
            </span>
          </div>
          {authState.isAuthenticated && authState.user ? (
            <div className={styles.accountActions}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void window.desktop?.app.openExternal(authState.user?.profileUrl || '')}
              >
                <ExternalLink size={13} /> Web Profile
              </Button>
              <Button variant="ghost" size="sm" disabled={authBusy} onClick={() => void refreshSession()}>
                <RefreshCw size={13} /> Refresh
              </Button>
              <Button variant="danger" size="sm" disabled={authBusy} onClick={() => void logout()}>
                <LogOut size={13} /> Sign Out
              </Button>
            </div>
          ) : (
            <>
            <form className={styles.loginForm} onSubmit={(e) => void submitLogin(e)}>
              <input
                type="text"
                placeholder="Username or email"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                disabled={authBusy}
                autoComplete="username"
                aria-label="Username or email"
              />
              <input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={authBusy}
                autoComplete="current-password"
                aria-label="Password"
              />
              <Button type="submit" variant="primary" disabled={authBusy || !identifier.trim() || !password}>
                {authBusy ? 'Signing in…' : 'Sign In'}
              </Button>
            </form>
            </>
          )}
        </div>
        {authState.isAuthenticated && (
          <div className={styles.row}>
            <div className={styles.rowInfo}>
              <strong>Two-Way Sync</strong>
              <span>
                Favorite changes stay on this device until you sync. Sync pushes local favorites to your LewdZone account and pulls remote favorites into your library — removals sync too, so unfavoriting on either side removes it on the other instead of resurrecting it.
              </span>
            </div>
            <Button variant="primary" size="sm" disabled={syncBusy} onClick={() => void runTwoWaySync()}>
              <RefreshCw size={13} /> {syncBusy ? 'Syncing…' : 'Sync Now'}
            </Button>
          </div>
        )}
        {!authState.isAuthenticated && (
          <div className={styles.row}>
            <div className={styles.rowInfo}>
              <span>
                No account?{' '}
                <button
                  type="button"
                  className={styles.inlineLink}
                  onClick={() => void window.desktop?.app.openExternal('https://lewdzone.com/register/')}
                >
                  Register on LewdZone
                </button>
              </span>
            </div>
          </div>
        )}
      </section>

      <section className={`${styles.card} ${styles.cardWide}`}>
        <h2>
          <FolderCog size={16} /> {isAndroid ? 'Downloads & Platform Defaults' : 'Storage & Extraction'}
        </h2>

        {!isAndroid && (
          <>
            <div className={styles.row}>
              <div className={styles.rowInfo}>
                <strong>Game Library Directory</strong>
                <span>Where extracted games are installed and launched from.</span>
              </div>
              <div className={styles.pathBox}>
                <code title={settings.libraryDir}>{settings.libraryDir}</code>
                <Button variant="secondary" size="sm" onClick={() => pickDirectory('libraryDir', 'Library directory')}>
                  Change
                </Button>
              </div>
            </div>

            <div className={styles.row}>
              <div className={styles.rowInfo}>
                <strong>Downloads Staging Directory</strong>
                <span>Temporary location for archives while downloading and verifying.</span>
              </div>
              <div className={styles.pathBox}>
                <code title={settings.downloadsDir}>{settings.downloadsDir}</code>
                <Button variant="secondary" size="sm" onClick={() => pickDirectory('downloadsDir', 'Downloads directory')}>
                  Change
                </Button>
              </div>
            </div>

            {toggleRow(
              'Auto-Delete Archives After Extraction',
              'Free disk space automatically once a game is extracted into your Library.',
              settings.autoDeleteArchives,
              () => void onSettingsPatch({ autoDeleteArchives: !settings.autoDeleteArchives })
            )}
          </>
        )}

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>Max Concurrent Downloads</strong>
            <span>Number of games downloaded simultaneously; extra installs wait cleanly in the queue.</span>
          </div>
          <select
            className={styles.select}
            value={settings.maxConcurrentDownloads || 2}
            aria-label="Max concurrent downloads"
            onChange={(e) => void onSettingsPatch({ maxConcurrentDownloads: Number(e.target.value) })}
          >
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} concurrent
              </option>
            ))}
          </select>
        </div>

        {!isAndroid && (
          <div className={styles.row}>
            <div className={styles.rowInfo}>
              <strong>Download Bandwidth Limit</strong>
              <span>Throttle download speed dynamically (takes effect immediately mid-download).</span>
            </div>
            <select
              className={styles.select}
              value={settings.speedLimitKBps || 0}
              aria-label="Download bandwidth limit"
              onChange={(e) => void onSettingsPatch({ speedLimitKBps: Number(e.target.value) })}
            >
              {SPEED_OPTIONS.map((opt) => (
                <option key={opt.kbps} value={opt.kbps}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>
              <Gamepad2 size={13} /> Steam Library (LewdZone Collection)
            </strong>
            <span>Add every installed game to Steam as a shortcut in the “LewdZone” collection, with cover artwork. Existing shortcuts are kept and deduplicated.</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={steamBusy}
            onClick={() =>
              void (async () => {
                setSteamBusy(true);
                try {
                  const res = await window.desktop?.library.addAllToSteam();
                  setNotice(res?.message || 'Steam integration handled.');
                } catch (err: unknown) {
                  setNotice(errorMessage(err));
                } finally {
                  setSteamBusy(false);
                }
              })()
            }
          >
            {steamBusy ? 'Adding…' : 'Add All to Steam'}
          </Button>
        </div>

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>Default Storefront Platform</strong>
            <span>Pre-selected OS filter when browsing the catalog.</span>
          </div>
          <select
            className={styles.select}
            value={settings.defaultPlatform}
            aria-label="Default storefront platform"
            onChange={(e) => void onSettingsPatch({ defaultPlatform: e.target.value as PlatformFilter })}
          >
            <option value="PC">Windows</option>
            <option value="Mac">macOS</option>
            <option value="Linux">Linux</option>
            <option value="Android">Android</option>
            <option value="All">All Platforms</option>
          </select>
        </div>
      </section>

      <section className={styles.card}>
        <h2>
          <Palette size={16} /> Appearance, Tray & Privacy
        </h2>

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>Theme Accent Preset</strong>
            <span>Applies instantly across buttons, active navigation, and progress indicators.</span>
          </div>
          <div className={styles.swatches}>
            {ACCENT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`${styles.swatch} ${(settings.accentPreset || 'crimson') === preset.id ? styles.swatchActive : ''}`}
                onClick={() => void onSettingsPatch({ accentPreset: preset.id })}
              >
                <span className={styles.swatchDot} style={{ background: preset.color }} />
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {!isAndroid &&
          toggleRow(
            'Minimize to System Tray',
            'Keep downloads running silently in the system tray when closing the window.',
            settings.minimizeToTray,
            () => void onSettingsPatch({ minimizeToTray: !settings.minimizeToTray })
          )}

        {!isAndroid && (
          <div className={styles.row}>
            <div className={styles.rowInfo}>
              <strong>
                <Bell size={13} /> Desktop Install Notifications
              </strong>
              <span>Show a native OS notification whenever a game finishes downloading and extracting.</span>
            </div>
            <Button
              variant={settings.desktopNotifications ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => void onSettingsPatch({ desktopNotifications: !settings.desktopNotifications })}
            >
              {settings.desktopNotifications ? 'Enabled' : 'Disabled'}
            </Button>
          </div>
        )}

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>
              <RefreshCw size={13} /> Check for Game Updates on Launch
            </strong>
            <span>
              Compare installed versions with the latest LewdZone releases when the launcher starts. You will always be
              notified and can choose when to install an update.
            </span>
          </div>
          <Button
            variant={settings.autoCheckUpdatesOnLaunch ? 'primary' : 'secondary'}
            size="sm"
            onClick={() =>
              void onSettingsPatch({ autoCheckUpdatesOnLaunch: !settings.autoCheckUpdatesOnLaunch })
            }
          >
            {settings.autoCheckUpdatesOnLaunch ? 'Enabled' : 'Disabled'}
          </Button>
        </div>

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>
              <Lock size={13} /> Launch Privacy PIN Lock
              {settings.privacyPinEnabled && <Badge tone="success">Active</Badge>}
            </strong>
            <span>
              {isAndroid
                ? 'Require a PIN (4+ digits, salted PBKDF2 in AndroidKeyStore) on launch.'
                : 'Require a PIN (4+ digits, salted PBKDF2) on launch. Boss Key shortcut: '}
              {!isAndroid && (
                <>
                  <code>Ctrl+Shift+B</code> (instant blur &amp; hide).
                </>
              )}
            </span>
          </div>
          <div className={styles.vaultInputRow}>
            <input
              type="password"
              inputMode="numeric"
              placeholder={settings.privacyPinEnabled ? 'New PIN...' : 'Enter 4+ digit PIN'}
              value={pinDraft}
              onChange={(e) => setPinDraft(e.target.value)}
              aria-label="Privacy PIN"
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={pinDraft.trim().length < 4}
              onClick={() =>
                void (async () => {
                  try {
                    const ok = await window.desktop?.privacy.setPin(pinDraft.trim());
                    if (ok) {
                      await onSettingsPatch({ privacyPinEnabled: true });
                      setPinDraft('');
                      setNotice('Privacy PIN enabled.');
                    } else {
                      setNotice('PIN must be at least 4 characters.');
                    }
                  } catch (err: unknown) {
                    setNotice(errorMessage(err));
                  }
                })()
              }
            >
              {settings.privacyPinEnabled ? 'Update PIN' : 'Enable PIN'}
            </Button>
            {settings.privacyPinEnabled && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void (async () => {
                    await window.desktop?.privacy.clearPin();
                    await onSettingsPatch({ privacyPinEnabled: false });
                    setNotice('Privacy PIN disabled.');
                  })()
                }
              >
                Disable
              </Button>
            )}
          </div>
        </div>
      </section>

      {isAndroid && (
        <section className={styles.card}>
          <h2>
            <EyeOff size={16} /> Android App Drawer &amp; Hidden Apps
          </h2>

          {toggleRow(
            'Open Hidden Apps Menu After Install',
            'Automatically open your home launcher Hidden Apps / settings screen after an APK install completes so installed games stay tucked inside LZ Launcher.',
            Boolean(settings.hideInstalledGamesPrompt),
            () => void onSettingsPatch({ hideInstalledGamesPrompt: !settings.hideInstalledGamesPrompt })
          )}

          <div className={styles.row}>
            <div className={styles.rowInfo}>
              <strong>
                Active Home Launcher: {activeLauncher?.name || 'System Launcher'}
              </strong>
              <span>
                {activeLauncher?.hint ||
                  'Supports Smart Launcher, Nova Launcher, Lawnchair, Niagara, Microsoft Launcher, Samsung One UI, and stock Android launchers.'}
              </span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void (async () => {
                  try {
                    const res = await window.desktop?.system.openHiddenAppsMenu?.();
                    if (res?.opened) {
                      setNotice(
                        res.hint
                          ? `Opened ${res.launcherName || 'launcher'} settings. Menu path: ${res.hint}`
                          : `Opened ${res.launcherName || 'launcher'} Hidden Apps settings.`
                      );
                    } else {
                      setNotice(
                        res?.hint
                          ? `Could not open automatically (${res.launcherName || 'launcher'}). Manual path: ${res.hint}`
                          : 'Could not open launcher settings automatically.'
                      );
                    }
                  } catch (err: unknown) {
                    setNotice(errorMessage(err));
                  }
                })()
              }
            >
              Open Hidden Apps Menu
            </Button>
          </div>
        </section>
      )}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2>
            <Server size={16} /> Smart Install Mirror Priority
          </h2>
          <Button variant="ghost" size="sm" onClick={() => void onSettingsPatch({ mirrorPriority: [...DEFAULT_MIRROR_PRIORITY] })}>
            <RotateCcw size={13} /> Reset Default Order
          </Button>
        </div>
        <div className={styles.priorityList}>
          {supportedPriority.map((slug, idx) => {
            const meta = getHostMeta(slug);
            return (
              <div key={slug} className={styles.priorityRow}>
                <div className={styles.priorityInfo}>
                  <span className={styles.priorityIndex}>#{idx + 1}</span>
                  <strong>{meta.label}</strong>
                  <Badge tone="success">Auto</Badge>
                </div>
                <div className={styles.priorityControls}>
                  <Button variant="ghost" size="sm" disabled={idx === 0} onClick={() => moveHost(idx, -1)} aria-label={`Move ${meta.label} up`}>
                    <ArrowUp size={13} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={idx === supportedPriority.length - 1}
                    onClick={() => moveHost(idx, 1)}
                    aria-label={`Move ${meta.label} down`}
                  >
                    <ArrowDown size={13} />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className={`${styles.card} ${styles.cardWide}`}>
        <h2>
          <KeyRound size={16} /> Optional Local Host Credentials Vault
        </h2>
        <div className={styles.rowInfo}>
          <strong>OS-Encrypted Local Storage</strong>
          <span>
            Credentials are encrypted on your device via AndroidKeyStore / OS DPAPI / Keychain and never stored in
            plaintext or sent anywhere except the selected host.
          </span>
        </div>
        {VAULT_FIELDS.map((field) => {
          const isSet = Boolean(vault?.configuredHosts[field.key]);
          return (
            <div key={field.key} className={styles.row}>
              <div className={styles.rowInfo}>
                <strong className={styles.labelWithBadge}>
                  {field.label}
                  {isSet && <Badge tone="success">Configured</Badge>}
                </strong>
                <span>{field.hint}</span>
              </div>
              <div className={styles.vaultInputRow}>
                <input
                  type="password"
                  placeholder={isSet ? '•••••••• (saved)' : field.placeholder}
                  value={vaultDrafts[field.key] || ''}
                  onChange={(e) => setVaultDrafts((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  aria-label={field.label}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!vault?.encryptionAvailable || !(vaultDrafts[field.key] || '').trim()}
                  onClick={() =>
                    void (async () => {
                      try {
                        const updated = await window.desktop?.vault.setCredential(field.key, vaultDrafts[field.key] || '');
                        if (updated) setVault(updated);
                        setVaultDrafts((prev) => ({ ...prev, [field.key]: '' }));
                        setNotice(`Saved ${field.label} in encrypted local vault.`);
                      } catch (err: unknown) {
                        setNotice(errorMessage(err));
                      }
                    })()
                  }
                >
                  Save
                </Button>
                {isSet && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void window.desktop?.vault.clearCredential(field.key).then((updated) => {
                        if (updated) setVault(updated);
                        setNotice(`Cleared ${field.label}.`);
                      })
                    }
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {vault && !vault.encryptionAvailable && (
          <p className={styles.vaultWarning}>
            OS encryption (safeStorage) is unavailable on this system — credentials can only be kept for this session
            and will not be saved to disk.
          </p>
        )}
      </section>

      <section className={`${styles.card} ${styles.cardWide}`}>
        <h2>
          <Sliders size={16} /> Global Excluded Tags & Cache
        </h2>
        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>Default Excluded Tags ({catalogTags.length} live tags synced)</strong>
            <span>Selected tags are automatically excluded when browsing the catalog.</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void window.desktop?.store.getTags(true).then((t) => {
                setCatalogTags(t);
                setNotice('Live tags synced.');
              })
            }
          >
            <RotateCcw size={13} /> Sync Live Tags
          </Button>
        </div>
        <div className={styles.tagGrid}>
          {catalogTags.map((tag) => {
            const excluded = (settings.globalExcludedTags || []).includes(tag.slug);
            return (
              <button
                key={tag.slug}
                type="button"
                className={`${styles.tagBtn} ${excluded ? styles.tagExcluded : ''}`}
                onClick={() => toggleExcludedTag(tag.slug)}
              >
                {excluded ? '− ' : ''}
                {tag.label}
              </button>
            );
          })}
        </div>

        <div className={styles.rowLast}>
          <div className={styles.rowInfo}>
            <strong>Storefront Response Cache</strong>
            <span>Clear cached catalog and game detail pages to fetch fresh data immediately.</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void window.desktop?.store.clearCache().then(() => setNotice('Storefront cache cleared.'))
            }
          >
            <Trash2 size={13} /> Clear Cache
          </Button>
        </div>
      </section>

      <section className={`${styles.card} ${styles.cardWide}`}>
        <h2>
          <MessageSquare size={16} /> Community & Disclaimer
        </h2>

        <div className={styles.disclaimerBox}>
          <AlertTriangle size={16} className={styles.disclaimerIcon} />
          <div>
            <strong>Independent Third-Party Client</strong>
            <p>{LEWDZONE_DISCORD_DISCLAIMER}</p>
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>Official LewdZone Discord</strong>
            <span>
              Linked solely for accessing LewdZone&apos;s community service — launcher questions belong on GitHub Issues
              unless LewdZone grants direct consent.
            </span>
          </div>
          <div className={styles.rowActions}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void window.desktop?.app.openExternal(LEWDZONE_DISCORD_URL)}
            >
              <ExternalLink size={13} /> Join LewdZone Discord
            </Button>
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <strong>LZ Launcher Support</strong>
            <span>Report launcher bugs, download errors, or feature requests directly to the HELIX Origin maintainers.</span>
          </div>
          <div className={styles.rowActions}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void window.desktop?.app.openExternal(LAUNCHER_ISSUES_URL)}
            >
              <ExternalLink size={13} /> Open GitHub Issues
            </Button>
          </div>
        </div>
      </section>
      </div>
    </div>
  );
}
