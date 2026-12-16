import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  LibraryGame,
} from '../shared/types';
import { DashboardPage } from './pages/DashboardPage';
import { CatalogPage } from './pages/CatalogPage';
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

    const unsubscribes = [
      window.desktop?.library.onUpdated(setLibrary),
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

  return (
    <div className={styles.shell} data-sfw={sfwBlur ? 'true' : 'false'}>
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
        <nav className={styles.sidebar} aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = route.page === item.page || (item.page === 'catalog' && route.page === 'game');
            return (
              <button
                key={item.page}
                type="button"
                className={`${styles.navItem} ${active ? styles.navItemActive : ''}`}
                onClick={() => navigate({ page: item.page } as Route)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={17} />
                <span>{item.label}</span>
                {item.page === 'downloads' && activeDownloadsCount > 0 && (
                  <span className={styles.navBadge}>{activeDownloadsCount}</span>
                )}
                {item.page === 'library' && library.some((g) => g.hasUpdate) && (
                  <span className={styles.navBadge}>{library.filter((g) => g.hasUpdate).length}</span>
                )}
              </button>
            );
          })}
          <div className={styles.sidebarFooter}>
            {info && (
              <span className={styles.sidebarMeta}>
                v{info.version}
                {info.isPackaged ? '' : ' · dev'}
              </span>
            )}
          </div>
        </nav>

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
            <PlaceholderPage title="Game Details" />
          ) : route.page === 'library' ? (
            <PlaceholderPage title="Library" />
          ) : route.page === 'downloads' ? (
            <PlaceholderPage title="Downloads" />
          ) : route.page === 'settings' ? (
            <PlaceholderPage title="Settings" />
          ) : (
            <PlaceholderPage title="Profile" />
          )}
        </main>
      </div>
    </div>
  );
}
