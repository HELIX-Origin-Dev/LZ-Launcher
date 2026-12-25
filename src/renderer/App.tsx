import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ArrowLeft,
  Download,
  Inbox,
  LayoutDashboard,
  LibraryBig,
  Lock,
  Settings as SettingsIcon,
  Sparkles,
  User,
} from 'lucide-react';
import type {
  AppInfo,
  AppUpdateInfo,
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
import appIcon from './assets/app-icon.png';

import { Button } from './components/ui/Button';
import { useIsMobile } from './app/useIsMobile';
import type { Route } from './routes';
import styles from './App.module.scss';

const NAV_ITEMS: { page: Route['page']; label: string; icon: typeof LayoutDashboard }[] = [
  { page: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { page: 'catalog', label: 'Catalog', icon: Sparkles },
  { page: 'library', label: 'Library', icon: LibraryBig },
  { page: 'downloads', label: 'Downloads', icon: Download },
  { page: 'settings', label: 'Settings', icon: SettingsIcon },
];

type MobileTabId = 'home' | 'store' | 'library' | 'downloads' | 'account';

const MOBILE_NAV_ITEMS: { id: MobileTabId; page: Route['page']; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'home', page: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'store', page: 'catalog', label: 'Store', icon: Sparkles },
  { id: 'library', page: 'library', label: 'Library', icon: LibraryBig },
  { id: 'downloads', page: 'downloads', label: 'Queue', icon: Download },
  { id: 'account', page: 'settings', label: 'Account', icon: User },
];

const STORE_SUB_TABS: { page: 'catalog'; label: string }[] = [
  { page: 'catalog', label: 'Catalog' },
];

const ACCOUNT_SUB_TABS: { page: 'settings'; label: string }[] = [
  { page: 'settings', label: 'Settings' },
];

function routeKey(r: Route): string {
  if (r.page === 'game') return `game:${r.slug}:${r.version ?? ''}`;
  if (r.page === 'catalog') return `catalog:${JSON.stringify(r.query ?? {})}`;
  return r.page;
}

function LoadingPage({ title }: { title: string }) {
  return (
    <div className={styles.placeholder}>
      <h1>{title}</h1>
      <p>Loading…</p>
    </div>
  );
}

export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  // ── App update state (Tauri updater check, opt-in install) ───────────
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateInstallPct, setUpdateInstallPct] = useState<number | null>(null);
  const appUpdateCheckedRef = useRef(false);
  useEffect(() => {
    if (!settings || appUpdateCheckedRef.current) return;
    appUpdateCheckedRef.current = true;
    const desktop = window.desktop;
    if (!desktop) return;
    void desktop.app
      .checkForUpdate()
      .then(async (found) => {
        if (!found) return;
        if (localStorage.getItem('lz.update.dismissed') === found.version) return;
        setAppUpdate(found);
        if (settings.desktopNotifications) {
          await desktop.app.notifyUpdate(found.version);
        }
      })
      .catch(() => undefined);
  }, [settings]);
  const [library, setLibrary] = useState<LibraryGame[]>([]);
  const [downloads, setDownloads] = useState<DownloadTask[]>([]);
  const [authState, setAuthState] = useState<LewdZoneAuthState>({ isAuthenticated: false, user: null });
  const [authResolved, setAuthResolved] = useState(false);
  const [runningSlugs, setRunningSlugs] = useState<Set<string>>(new Set());
  const [collections, setCollections] = useState<LibraryCollection[]>([]);
  const [routeStack, setRouteStack] = useState<Route[]>([{ page: 'dashboard' }]);
  const route = routeStack[routeStack.length - 1];
  const canBack = routeStack.length > 1;
  const [catalogQuery, setCatalogQuery] = useState<CatalogQuery>({ page: 1, sort: 'Last Update' });
  const [bossBlur, setBossBlur] = useState(false);
  const [locked, setLocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Page-provided bottom-bar segment (catalog pagination lives in
  // the dock frame, attached directly — never a floating bar).
  const [dockPagination, setDockPagination] = useState<ReactNode>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // ── Colour scheme: always follow the OS light/dark (device-themed);
  // the accent follows the system accent via the bridge (Rust read).
  useEffect(() => {
    // System resolution prefers Tauri's window theme (portal-backed
    // on Linux via tao) over the webview media query: WebKitGTK's
    // prefers-color-scheme heuristic (theme name ending in "-dark")
    // does not follow KDE color schemes reliably.
    let cancelled = false;
    let unlistenTheme: (() => void) | null = null;
    let unlistenFocus: (() => void) | null = null;
    const applySystem = async () => {
      let resolved: 'light' | 'dark' | null = null;
      try {
        const sys = await invoke<{ theme?: string | null } | null>('system_colors', { light: false });
        if (sys?.theme === 'light' || sys?.theme === 'dark') resolved = sys.theme;
      } catch {
        // fall through to window theme
      }
      if (!resolved) {
        try {
          const t = await getCurrentWindow().theme();
          if (t === 'light' || t === 'dark') resolved = t;
        } catch {
          // fall through to the media query
        }
      }
      if (!resolved) {
        resolved = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
      }
      if (!cancelled) document.documentElement.dataset.theme = resolved;
    };
    void applySystem();
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const onMedia = () => {
      void applySystem();
    };
    query.addEventListener('change', onMedia);
    void getCurrentWindow()
      .onThemeChanged(() => {
        void applySystem();
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenTheme = fn;
      })
      .catch(() => undefined);
    void getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        if (focused) void applySystem();
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenFocus = fn;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      query.removeEventListener('change', onMedia);
      unlistenTheme?.();
      unlistenFocus?.();
    };
  }, []);

  // Due scheduled updates only ever notify — installation always waits
  // for an explicit click in the Update Center (backup semantics).
  const scheduledNotifyRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!settings) return;
    const evaluate = () => {
      const now = Date.now();
      for (const item of settings.scheduledUpdates) {
        if (item.scheduledAt > now || scheduledNotifyRef.current.has(item.slug)) continue;
        scheduledNotifyRef.current.add(item.slug);
        if (runningSlugs.has(item.slug)) {
          notify(
            `Scheduled update for ${item.title} is due, but the game is running. Stop it, then start the update from Library → Updates.`
          );
        } else {
          notify(
            `Scheduled update for ${item.title} is ready. Start it from Library → Updates — nothing installs automatically.`
          );
        }
      }
    };
    evaluate();
    const timer = setInterval(evaluate, 30_000);
    return () => clearInterval(timer);
  }, [settings, runningSlugs, notify]);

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
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setAuthResolved(true);
      });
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
    setRouteStack((prev) => {
      if (routeKey(prev[prev.length - 1]) === routeKey(next)) return prev;
      return [...prev.slice(-49), next];
    });
  }, []);

  const goBack = useCallback(() => {
    setRouteStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  const openGame = useCallback(
    (slug: string, version?: string) => {
      navigate({ page: 'game', slug, version });
    },
    [navigate]
  );

  const installedSlugs = useMemo(
    () => new Set(library.filter((g) => g.executablePath).map((g) => g.slug)),
    [library]
  );
  const bookmarkedSlugs = useMemo(
    () => new Set(library.filter((g) => !g.executablePath).map((g) => g.slug)),
    [library]
  );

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

  const isMobile = useIsMobile();
  const customControls = info?.windowControls === 'custom' && !isMobile;
  // Age/login gate: unauthenticated sessions are always SFW-blurred;
  // signing in (or the boss key, inversely) controls it. There is no
  // user toggle anymore — the gate IS the blur state.
  const sfwBlur = !authState.isAuthenticated || bossBlur;

  // Signed-out click redirect (age gate): any click outside the
  // Settings page bounces to Settings (login section on top) instead
  // of acting. Exceptions: the Settings dock item and the window
  // caption controls. While auth state is still loading, clicks pass.
  const handleSignedOutClickCapture = (event: ReactMouseEvent) => {
    if (!authResolved || authState.isAuthenticated || route.page === 'settings' || locked) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-testid="dock-settings"]')) return;
    if (target.closest('[data-testid="window-controls"]')) return;
    event.preventDefault();
    event.stopPropagation();
    navigate({ page: 'settings' });
  };
  const isStoreSection =
    route.page === 'catalog' || route.page === 'game';
  const isAccountSection = route.page === 'settings';

  return (
    <div className={styles.shell} data-sfw={sfwBlur ? 'true' : 'false'} onClickCapture={handleSignedOutClickCapture}>
      <header className={`${styles.titlebar} ${isMobile ? styles.titlebarMobile : ''}`}>
        {!isMobile && <div className={styles.titlebarDrag} data-tauri-drag-region="true" aria-hidden="true" />}
        <div className={styles.titlebarLeft}>
          <button
            type="button"
            className={styles.backButton}
            aria-label="Back"
            title="Back"
            disabled={!canBack}
            onClick={goBack}
          >
            <ArrowLeft size={16} aria-hidden />
          </button>
          <div className={styles.brand}>
            <img src={appIcon} alt="" className={styles.brandIcon} />
            <span>LZ Launcher</span>
          </div>
        </div>
        <div className={styles.titlebarRight}>
          {customControls && (
            <div className={styles.captionControls} data-testid="window-controls">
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

      {appUpdate ? (
        <section className={styles.updateBanner} role="status">
          <span>Update available: version {appUpdate.version}</span>
          <button
            type="button"
            className={styles.backButton}
            disabled={updateInstallPct !== null}
            onClick={() => {
              setUpdateInstallPct(0);
              void window.desktop?.app
                .installUpdate((pct) => setUpdateInstallPct(pct))
                .then((ok) => {
                  if (!ok) setUpdateInstallPct(null);
                });
            }}
          >
            {updateInstallPct === null ? 'Download & install' : `Installing… ${updateInstallPct}%`}
          </button>
          <button
            type="button"
            className={styles.backButton}
            aria-label="Dismiss update notice"
            title="Dismiss"
            onClick={() => {
              localStorage.setItem('lz.update.dismissed', appUpdate.version);
              setAppUpdate(null);
            }}
          >
            ✕
          </button>
        </section>
      ) : null}

      {isMobile && (isStoreSection || isAccountSection) && !locked && (
        <div className={styles.mobileSubBar} role="tablist" aria-label={isStoreSection ? 'Store sections' : 'Account sections'}>
          {(isStoreSection ? STORE_SUB_TABS : ACCOUNT_SUB_TABS).map((tab) => {
            const active =
              route.page === tab.page || (tab.page === 'catalog' && route.page === 'game');
            return (
              <button
                key={tab.page}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.mobileSubTab} ${active ? styles.mobileSubTabActive : ''}`}
                onClick={() => navigate({ page: tab.page } as Route)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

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
              bookmarkedSlugs={bookmarkedSlugs}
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
              bookmarkedSlugs={bookmarkedSlugs}
              openGame={openGame}
              onPagination={setDockPagination}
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
              bookmarkedSlugs={bookmarkedSlugs}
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
              <LoadingPage title="Settings" />
            )
          ) : (
            <DashboardPage
              library={library}
              downloads={downloads}
              authState={authState}
              installedSlugs={installedSlugs}
              bookmarkedSlugs={bookmarkedSlugs}
              navigate={navigate}
              openGame={openGame}
            />
          )}
      </main>

      {toast && (
        <div className={styles.toast} role="status">
          {toast}
        </div>
      )}

      {/* Org-standard bottom bar (ELECTRON-STANDARDS.md §6): icon-only
          buttons, names in tooltips/aria-labels, counts as icon
          badges. In-flow below the scrolling <main> — content never
          hides underneath it. On mobile/Android it compacts to 5 core tabs. */}
      <nav className={`${styles.dock} ${isMobile ? styles.dockMobile : ''}`} aria-label="Primary">
        {isMobile
          ? MOBILE_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.id === 'home'
                  ? route.page === 'dashboard'
                  : item.id === 'store'
                    ? isStoreSection
                    : item.id === 'account'
                      ? isAccountSection
                      : route.page === item.page;
              const badge =
                item.id === 'downloads' && activeDownloadsCount > 0
                  ? activeDownloadsCount
                  : item.id === 'library'
                    ? library.filter((g) => g.hasUpdate).length || null
                    : null;
              return (
                <button
                  key={item.id}
                  data-testid={`dock-${item.page}`}
                  type="button"
                  className={`${styles.dockButton} ${active ? styles.dockActive : ''}`}
                  onClick={() => navigate({ page: item.page } as Route)}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={18} aria-hidden />
                  <span className={styles.dockLabel}>{item.label}</span>
                  {badge !== null && <span className={styles.dockBadge}>{badge}</span>}
                </button>
              );
            })
          : NAV_ITEMS.map((item) => {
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
                  data-testid={`dock-${item.page}`}
                  type="button"
                  className={`${styles.dockButton} ${active ? styles.dockActive : ''}`}
                  onClick={() => navigate({ page: item.page } as Route)}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={20} aria-hidden />
                  {badge !== null && <span className={styles.dockBadge}>{badge}</span>}
                </button>
              );
            })}
        {dockPagination ? <div className={styles.dockPagination}>{dockPagination}</div> : null}
      </nav>
    </div>
  );
}
