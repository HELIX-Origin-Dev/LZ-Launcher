import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Download,
  Gamepad2,
  LayoutDashboard,
  LibraryBig,
  Lock,
  Settings as SettingsIcon,
  Sparkles,
  User,
} from 'lucide-react';
import type {
  AppInfo,
  AppSettings,
  CatalogQuery,
  DownloadTask,
  LewdZoneAuthState,
  LibraryCollection,
  LibraryGame,
} from '../shared/types';
import { platformFilterToMirrorPlatform } from '../shared/platform';
import { DashboardPage } from './pages/DashboardPage';
import { CatalogPage } from './pages/CatalogPage';
import { GameDetailPage } from './pages/GameDetailPage';
import { LibraryPage } from './pages/LibraryPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { SettingsPage } from './pages/SettingsPage';
import { ProfilePage } from './pages/ProfilePage';

/** Accent preset triplets applied as CSS variables on the shell. */
const ACCENT_VARS: Record<string, Record<string, string>> = {
  crimson: {},
  cyan: {
    '--color-accent': '#22b8cf',
    '--color-accent-hover': '#4fd4e8',
    '--color-accent-soft': 'rgba(34, 184, 207, 0.14)',
    '--color-accent-text': '#7be4f5',
  },
  violet: {
    '--color-accent': '#a855f7',
    '--color-accent-hover': '#bf7dfa',
    '--color-accent-soft': 'rgba(168, 85, 247, 0.14)',
    '--color-accent-text': '#d8b4fe',
  },
  emerald: {
    '--color-accent': '#10b981',
    '--color-accent-hover': '#34d399',
    '--color-accent-soft': 'rgba(16, 185, 129, 0.14)',
    '--color-accent-text': '#6ee7b7',
  },
  amber: {
    '--color-accent': '#f59e0b',
    '--color-accent-hover': '#fbbf24',
    '--color-accent-soft': 'rgba(245, 158, 11, 0.14)',
    '--color-accent-text': '#fcd34d',
  },
};
import { Button } from './components/ui/Button';
import type { Route } from './routes';
import styles from './App.module.scss';

const NAV_ITEMS: { page: Route['page']; label: string; icon: typeof LayoutDashboard }[] = [
  { page: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { page: 'catalog', label: 'Catalog', icon: Sparkles },
  { page: 'library', label: 'Library', icon: LibraryBig },
  { page: 'downloads', label: 'Downloads', icon: Download },
  { page: 'settings', label: 'Settings', icon: SettingsIcon },
  { page: 'profile', label: 'Profile', icon: User },
];

/** Placeholder bodies land with their Phase 3 chunks (3b–3e). */
function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className={styles.placeholder}>
      <h1>{title}</h1>
      <p>This page arrives in the next Phase 3 chunk. The service bridge behind it is live — check the Dashboard.</p>
    </div>
  );
}

export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [library, setLibrary] = useState<LibraryGame[]>([]);
  const [downloads, setDownloads] = useState<DownloadTask[]>([]);
  const [authState, setAuthState] = useState<LewdZoneAuthState>({ isAuthenticated: false, user: null });
  const [runningSlugs, setRunningSlugs] = useState<Set<string>>(new Set());
  const [collections, setCollections] = useState<LibraryCollection[]>([]);
  const [route, setRoute] = useState<Route>({ page: 'dashboard' });
  const [catalogQuery, setCatalogQuery] = useState<CatalogQuery>({ page: 1, sort: 'Last Update' });
  const [bossBlur, setBossBlur] = useState(false);
  const [locked, setLocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const refreshSettings = useCallback(async () => {
    try {
      const value = await window.desktop?.settings.get();
      if (value) setSettings(value);
    } catch {
      // bridge unavailable outside Electron (plain web preview)
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void window.desktop?.app
      .getInfo()
      .then((value) => {
        if (!cancelled) setInfo(value);
      })
      .catch(() => undefined);
    void refreshSettings();
    void window.desktop?.library
      .list()
      .then((value) => {
        if (!cancelled) setLibrary(value);
      })
      .catch(() => undefined);
    void window.desktop?.downloads
      .list()
      .then((value) => {
        if (!cancelled) setDownloads(value);
      })
      .catch(() => undefined);
    void window.desktop?.library
      .listCollections()
      .then((value) => {
        if (!cancelled) setCollections(value);
      })
      .catch(() => undefined);
    void window.desktop?.auth
      .getState()
      .then((value) => {
        if (!cancelled) setAuthState(value);
      })
      .catch(() => undefined);
    void window.desktop?.privacy
      .hasPin()
      .then((has) => {
        if (!cancelled && has) setLocked(true);
      })
      .catch(() => undefined);

    void window.desktop?.library
      .getRunning()
      .then((value) => {
        if (!cancelled) setRunningSlugs(new Set(value.map((r) => r.slug)));
      })
      .catch(() => undefined);

    const unsubscribes = [
      window.desktop?.library.onUpdated(setLibrary),
      window.desktop?.library.onRunning((value) =>
        setRunningSlugs(new Set(value.map((r) => r.slug)))
      ),
      window.desktop?.library.onCollections(setCollections),
      window.desktop?.downloads.onUpdated(setDownloads),
      window.desktop?.auth.onStateChanged(setAuthState),
      window.desktop?.privacy.onBossKey(setBossBlur),
      window.desktop?.privacy.onLockRequested((requested) => {
        if (requested) setLocked(true);
      }),
    ];
    return () => {
      cancelled = true;
      for (const unsubscribe of unsubscribes) unsubscribe?.();
    };
  }, [refreshSettings]);

  const patchSettings = useCallback(async (patch: Partial<AppSettings>) => {
    try {
      const updated = await window.desktop?.settings.update(patch);
      if (updated) setSettings(updated);
    } catch {
      // bridge unavailable outside Electron
    }
  }, []);

  // Seed the catalog's platform filter from Settings once, on first load.
  const seededPlatform = useRef(false);
  useEffect(() => {
    if (seededPlatform.current || !settings) return;
    seededPlatform.current = true;
    setCatalogQuery((prev) =>
      prev.platform ? prev : { ...prev, platform: settings.defaultPlatform }
    );
  }, [settings]);

  const navigate = useCallback((next: Route) => {
    if (next.page === 'catalog' && next.query) {
      setCatalogQuery((prev) => ({ ...prev, ...next.query }));
    }
    setRoute(next);
  }, []);

  const openGame = useCallback((slug: string, version?: string) => {
    setRoute({ page: 'game', slug, version });
  }, []);

  const installedSlugs = useMemo(() => new Set(library.map((g) => g.slug)), [library]);

  const activeDownloadsCount = useMemo(
    () =>
      downloads.filter(
        (d) => d.stage !== 'completed' && d.stage !== 'failed' && d.stage !== 'cancelled' && d.stage !== 'paused'
      ).length,
    [downloads]
  );

  const unlock = async () => {
    setPinError(null);
    try {
      const ok = await window.desktop?.privacy.verifyPin(pinInput);
      if (ok) {
        setLocked(false);
        setPinInput('');
      } else {
        setPinError('Incorrect PIN.');
      }
    } catch (err: unknown) {
      setPinError(err instanceof Error ? err.message : String(err));
    }
  };

  const customControls = info?.windowControls === 'custom';
  const sfwBlur = Boolean(settings?.sfwBlurCovers) || bossBlur;
  const accentVars = ACCENT_VARS[settings?.accentPreset || 'crimson'] as CSSProperties | undefined;

  return (
    <div className={styles.shell} data-sfw={sfwBlur ? 'true' : 'false'} style={accentVars}>
      <header className={styles.titlebar}>
        <div className={styles.brand}>
          <Gamepad2 size={16} className={styles.brandIcon} />
          <span>LZ Launcher</span>
        </div>
        <div className={styles.titlebarRight}>
          {authState.isAuthenticated && authState.user && (
            <span className={styles.titlebarUser} title={authState.user.email || authState.user.profileUrl}>
              {authState.user.name}
            </span>
          )}
          {customControls && (
            <div className={styles.captionControls}>
              <button
                type="button"
                className={styles.captionButton}
                aria-label="Minimize"
                onClick={() => void window.desktop?.window.minimize()}
              >
                ─
              </button>
              <button
                type="button"
                className={styles.captionButton}
                aria-label="Maximize"
                onClick={() => void window.desktop?.window.maximize()}
              >
                ☐
              </button>
              <button
                type="button"
                className={styles.captionButton}
                aria-label="Close"
                onClick={() => void window.desktop?.window.close()}
              >
                ✕
              </button>
            </div>
          )}
        </div>
      </header>

      <div className={styles.body}>
        <main className={styles.main}>
          {locked ? (
            <div className={styles.lockScreen}>
              <Lock size={32} />
              <h1>Launcher Locked</h1>
              <p>Enter your privacy PIN to continue.</p>
              <form
                className={styles.lockForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  void unlock();
                }}
              >
                <input
                  type="password"
                  inputMode="numeric"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="PIN"
                  aria-label="Privacy PIN"
                  autoFocus
                />
                <Button type="submit" variant="primary">
                  Unlock
                </Button>
              </form>
              {pinError && (
                <p className={styles.lockError} role="alert">
                  {pinError}
                </p>
              )}
            </div>
          ) : route.page === 'dashboard' ? (
            <DashboardPage
              library={library}
              downloads={downloads}
              authState={authState}
              installedSlugs={installedSlugs}
              navigate={navigate}
              openGame={openGame}
            />
          ) : route.page === 'catalog' ? (
            <CatalogPage
              query={catalogQuery}
              onQueryChange={setCatalogQuery}
              settings={settings}
              onSettingsPatch={patchSettings}
              installedSlugs={installedSlugs}
              openGame={openGame}
            />
          ) : route.page === 'game' ? (
            <GameDetailPage
              slug={route.slug}
              version={route.version}
              preferredPlatform={platformFilterToMirrorPlatform(settings?.defaultPlatform)}
              library={library}
              downloads={downloads}
              runningSlugs={runningSlugs}
              authState={authState}
              installedSlugs={installedSlugs}
              navigate={navigate}
              openGame={openGame}
            />
          ) : route.page === 'library' ? (
            <LibraryPage
              library={library}
              collections={collections}
              runningSlugs={runningSlugs}
              settings={settings}
              onSettingsPatch={patchSettings}
              navigate={navigate}
              openGame={openGame}
            />
          ) : route.page === 'downloads' ? (
            <DownloadsPage downloads={downloads} settings={settings} navigate={navigate} openGame={openGame} />
          ) : route.page === 'settings' ? (
            settings ? (
              <SettingsPage
                settings={settings}
                authState={authState}
                onSettingsPatch={patchSettings}
                navigate={navigate}
              />
            ) : (
              <PlaceholderPage title="Settings" />
            )
          ) : (
            <ProfilePage
              authState={authState}
              library={library}
              navigate={navigate}
              openGame={openGame}
            />
          )}
        </main>
      </div>

      {/* Bottom navigation, NH-style floating pill dock (icon + label):
          LZ is a wide-window consumer storefront whose destinations
          carry live counts (downloads/updates) and whose pages end in
          pagination/footers — labels aid first-run discoverability,
          and the centered pill leaves the wide window edges as
          intentional background instead of an empty full-width bar
          (the r34v pattern). In-flow, so content never hides under it. */}
      <nav className={styles.dock} aria-label="Primary">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = route.page === item.page || (item.page === 'catalog' && route.page === 'game');
          const badge =
            item.page === 'downloads' && activeDownloadsCount > 0
              ? activeDownloadsCount
              : item.page === 'library'
                ? library.filter((g) => g.hasUpdate).length || null
                : null;
          return (
            <button
              key={item.page}
              type="button"
              className={`${styles.dockButton} ${active ? styles.dockActive : ''}`}
              onClick={() => navigate({ page: item.page } as Route)}
              title={item.label}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={20} aria-hidden />
              <span className={styles.dockLabel}>{item.label}</span>
              {badge !== null && <span className={styles.dockBadge}>{badge}</span>}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
