import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Database,
  Download,
  Flame,
  Gamepad2,
  HardDrive,
  Heart,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type {
  CacheStats,
  DownloadTask,
  HomeData,
  LewdZoneAuthState,
  LibraryGame,
} from '../../shared/types';
import { formatBytes, formatPlaytime, getGameStateTone } from '../../shared/format';
import { GameCard } from '../components/GameCard';
import { SafeImage } from '../components/SafeImage';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { useGridColumns } from '../app/useGridColumns';
import type { Navigate, OpenGame } from '../routes';
import styles from './DashboardPage.module.scss';

interface DashboardPageProps {
  library: LibraryGame[];
  downloads: DownloadTask[];
  authState: LewdZoneAuthState;
  installedSlugs: Set<string>;
  bookmarkedSlugs: Set<string>;
  navigate: Navigate;
  openGame: OpenGame;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Command-center dashboard (Heroic home pattern): spotlight hero,
 * library/downloads/account stats, continue-playing, then the
 * storefront rails. Community shortcuts and the update center are
 * later sections; the stats tiles still link to their pages.
 */
export function DashboardPage({
  library,
  downloads,
  authState,
  installedSlugs,
  bookmarkedSlugs,
  navigate,
  openGame,
}: DashboardPageProps) {
  const [home, setHome] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [heroIdx, setHeroIdx] = useState(0);
  const { cols: gridCols, isMobile: gridIsMobile } = useGridColumns();
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void window.desktop?.store
      .getCacheStats()
      .then((s) => {
        if (alive) setCacheStats(s);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!home || home.featured.length <= 1) return undefined;
    const t = setInterval(() => {
      setHeroIdx((prev) => (prev + 1) % home.featured.length);
    }, 6500);
    return () => clearInterval(t);
  }, [home]);

  const load = async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = await window.desktop?.store.getHome(force);
      setHome(data ?? null);
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(false);
  }, []);

  const updatesGames = library.filter((g) => g.hasUpdate);
  const updatesCount = updatesGames.length;
  // Smart grid (NH Reader pattern): slice each rail to the exact
  // rendered column count — 1 row on desktop, 2 rows on mobile — so
  // rows always complete at any viewport width.
  const railCount = gridCols * (gridIsMobile ? 2 : 1);
  const favoriteCount = library.filter((game) => game.favorite).length;

  const recentGames = useMemo(
    () =>
      [...library]
        .sort((a, b) => (b.lastPlayedAt || b.installedAt) - (a.lastPlayedAt || a.installedAt))
        .slice(0, 5),
    [library]
  );

  const libraryStorageBytes = useMemo(
    () => library.reduce((sum, g) => sum + (g.diskSizeBytes || 0), 0),
    [library]
  );

  const activeDownloadTasks = useMemo(
    () =>
      downloads.filter(
        (d) => d.stage !== 'completed' && d.stage !== 'failed' && d.stage !== 'cancelled' && d.stage !== 'paused'
      ),
    [downloads]
  );

  const launch = async (slug: string) => {
    setLaunchError(null);
    try {
      const res = await window.desktop?.library.launch(slug);
      if (res && !res.ok) setLaunchError(res.error || 'Launch failed.');
    } catch (err: unknown) {
      setLaunchError(errorMessage(err));
    }
  };

  const spotlight = home?.featured?.[heroIdx] || home?.popular?.[0];

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>
            Dashboard <Sparkles size={18} className={styles.accentIcon} />
          </h1>
          <p className={styles.pageSubtitle}>
            Your LewdZone command center — library health, downloads, updates, and fresh
            releases in one place.
          </p>
        </div>
        <div className={styles.headerActions}>
          {authState.isAuthenticated ? (
            <Button variant="secondary" size="sm" onClick={() => navigate({ page: 'settings' })}>
              <UserCheck size={13} /> {authState.user?.name || 'Connected'}
            </Button>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => navigate({ page: 'settings' })}>
              <ShieldCheck size={13} /> Sign in to unlock mirrors
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => void load(true)} disabled={loading}>
            <RefreshCw size={13} /> Refresh
          </Button>
        </div>
      </section>

      {launchError && (
        <div className={styles.launchError} role="alert">
          {launchError}
        </div>
      )}

      {spotlight && (
        <section className={styles.hero}>
          {spotlight.coverUrl && (
            <SafeImage src={spotlight.coverUrl} alt={spotlight.title} thumb className={styles.heroBg} />
          )}
          <div className={styles.heroGradient} />
          <div className={styles.heroContent}>
            <div className={styles.heroBadges}>
              <Badge overlay tone="accent">
                Featured Spotlight
              </Badge>
              {spotlight.engine && (
                <Badge overlay tone="neutral">
                  {spotlight.engine}
                </Badge>
              )}
              {spotlight.state && (
                <Badge overlay tone={getGameStateTone(spotlight.state)}>
                  {spotlight.state}
                </Badge>
              )}
              {spotlight.version && <Badge overlay tone="neutral">v{spotlight.version}</Badge>}
            </div>
            <h2 className={styles.heroTitle}>{spotlight.title}</h2>
            {spotlight.excerpt && <p className={styles.heroExcerpt}>{spotlight.excerpt}</p>}
            <div className={styles.heroActions}>
              <Button variant="primary" size="lg" onClick={() => openGame(spotlight.slug)}>
                View Game & Install <ArrowRight size={15} />
              </Button>
              <Button variant="secondary" size="lg" onClick={() => void load(true)}>
                <RefreshCw size={14} /> Refresh
              </Button>
            </div>
          </div>

          {home && home.featured.length > 1 && (
            <div className={styles.heroDots}>
              {home.featured.map((g, i) => (
                <button
                  key={g.slug}
                  type="button"
                  className={`${styles.dot} ${i === heroIdx ? styles.dotActive : ''}`}
                  onClick={() => setHeroIdx(i)}
                  aria-label={`Spotlight ${g.title}`}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <section className={styles.stats}>
        <button type="button" className={styles.statCard} onClick={() => navigate({ page: 'library' })}>
          <span className={styles.statIcon}>
            <Gamepad2 size={18} />
          </span>
          <span className={styles.statBody}>
            <strong>{library.length}</strong>
            <span>Installed games</span>
          </span>
        </button>
        <button type="button" className={styles.statCard} onClick={() => navigate({ page: 'library' })}>
          <span className={`${styles.statIcon} ${updatesCount > 0 ? styles.statIconAccent : ''}`}>
            <RefreshCw size={18} />
          </span>
          <span className={styles.statBody}>
            <strong>{updatesCount}</strong>
            <span>Updates available</span>
          </span>
        </button>
        <button type="button" className={styles.statCard} onClick={() => navigate({ page: 'downloads' })}>
          <span className={`${styles.statIcon} ${activeDownloadTasks.length > 0 ? styles.statIconInfo : ''}`}>
            <Download size={18} />
          </span>
          <span className={styles.statBody}>
            <strong>{activeDownloadTasks.length}</strong>
            <span>Active downloads</span>
          </span>
        </button>
        <button type="button" className={styles.statCard} onClick={() => navigate({ page: 'library' })}>
          <span className={styles.statIcon}>
            <Heart size={18} />
          </span>
          <span className={styles.statBody}>
            <strong>{favoriteCount}</strong>
            <span>Favorites</span>
          </span>
        </button>
        <button type="button" className={styles.statCard} onClick={() => navigate({ page: 'library' })}>
          <span className={styles.statIcon}>
            <HardDrive size={18} />
          </span>
          <span className={styles.statBody}>
            <strong>{formatBytes(libraryStorageBytes)}</strong>
            <span>Library storage</span>
          </span>
        </button>
        <button type="button" className={styles.statCard} onClick={() => navigate({ page: 'settings' })}>
          <span className={styles.statIcon}>
            <Database size={18} />
          </span>
          <span className={styles.statBody}>
            <strong>{cacheStats ? cacheStats.entries : '—'}</strong>
            <span>Store cache{cacheStats ? ` · ${formatBytes(cacheStats.bytes)}` : ''}</span>
          </span>
        </button>
      </section>

      <section className={styles.quickActions}>
        <Button variant="primary" onClick={() => navigate({ page: 'catalog' })}>
          <Sparkles size={14} /> Browse Catalog
        </Button>
        <Button variant="secondary" onClick={() => navigate({ page: 'library' })}>
          <Gamepad2 size={14} /> My Library
        </Button>
        <Button variant="secondary" onClick={() => navigate({ page: 'downloads' })}>
          <Download size={14} /> Downloads
        </Button>
      </section>

      <div className={styles.split}>
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>
              <Clock size={17} className={styles.infoIcon} /> Continue Playing
            </h2>
            <Button variant="ghost" size="sm" onClick={() => navigate({ page: 'library' })}>
              All games <ArrowRight size={13} />
            </Button>
          </div>

          {recentGames.length === 0 ? (
            <EmptyState
              icon={<Gamepad2 size={22} />}
              title="Nothing installed yet"
              description="Install a game from the storefront or import an existing folder to start tracking playtime."
              action={
                <Button variant="primary" size="sm" onClick={() => navigate({ page: 'catalog' })}>
                  Browse Catalog
                </Button>
              }
            />
          ) : (
            <div className={styles.continueList}>
              {recentGames.map((game) => (
                <article key={game.slug} className={styles.continueRow}>
                  <button
                    type="button"
                    className={styles.continueMain}
                    onClick={() => openGame(game.slug)}
                  >
                    <SafeImage
                      src={game.coverUrl}
                      loading="lazy"
                      thumb
                      className={styles.cover}
                      fallback={
                        <span className={styles.coverFallback}>
                          <Gamepad2 size={18} />
                        </span>
                      }
                    />
                    <span className={styles.continueMeta}>
                      <strong>{game.title}</strong>
                      <span>
                        {game.engine || 'Game'} · {formatPlaytime(game.playtimeSeconds)} played
                      </span>
                      {game.hasUpdate && (
                        <span className={styles.updateBadge}>
                          Update to v{game.latestKnownVersion}
                        </span>
                      )}
                    </span>
                  </button>
                  <Button
                    variant="success"
                    size="sm"
                    onClick={() => void launch(game.slug)}
                    title={`Launch ${game.title}`}
                  >
                    <Play size={13} /> Play
                  </Button>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>
              <Download size={17} className={styles.infoIcon} />{' '}
              {activeDownloadTasks.length > 0 ? 'Downloading Now' : 'Downloads'}
            </h2>
            <Button variant="ghost" size="sm" onClick={() => navigate({ page: 'downloads' })}>
              All downloads <ArrowRight size={13} />
            </Button>
          </div>
          {activeDownloadTasks.length === 0 ? (
            <EmptyState
              icon={<Download size={22} />}
              title="No active downloads"
              description="Smart Installs and mirror downloads in progress will appear here with live progress."
              action={
                <Button variant="primary" size="sm" onClick={() => navigate({ page: 'catalog' })}>
                  Browse Catalog
                </Button>
              }
            />
          ) : (
            <div className={styles.continueList}>
              {activeDownloadTasks.slice(0, 5).map((task) => (
                <article key={task.id} className={styles.continueRow}>
                  <button
                    type="button"
                    className={styles.continueMain}
                    onClick={() => navigate({ page: 'downloads' })}
                  >
                    <SafeImage
                      src={task.gameCover}
                      loading="lazy"
                      thumb
                      className={styles.cover}
                      fallback={
                        <span className={styles.coverFallback}>
                          <Download size={18} />
                        </span>
                      }
                    />
                    <span className={styles.continueMeta}>
                      <strong>{task.gameTitle}</strong>
                      <span>
                        {task.stageMessage || task.stage}
                        {typeof task.progress === 'number' ? ` · ${Math.round(task.progress)}%` : ''}
                        {task.speedBytesPerSec > 0 ? ` · ${formatBytes(task.speedBytesPerSec)}/s` : ''}
                      </span>
                      <span className={styles.progressTrack}>
                        <span
                          className={styles.progressBar}
                          style={{ width: `${Math.min(100, Math.max(0, task.progress || 0))}%` }}
                        />
                      </span>
                    </span>
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className={`${styles.panel} ${styles.updatesPanel}`}>
        <div className={styles.panelHeader}>
          <h2>
            <RefreshCw size={17} className={styles.infoIcon} /> Updates Available
            {updatesCount > 0 && <Badge tone="accent">{updatesCount}</Badge>}
          </h2>
          <Button variant="ghost" size="sm" onClick={() => navigate({ page: 'library' })}>
            Open Library <ArrowRight size={13} />
          </Button>
        </div>
        <div className={styles.updatesBody}>
          {updatesGames.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck size={22} />}
              title="Everything up to date"
              description="Installed games with a newer version available will appear here."
            />
          ) : (
            <div className={styles.continueList}>
              {updatesGames.map((game) => (
                <article key={game.slug} className={styles.continueRow}>
                  <button
                    type="button"
                    className={styles.continueMain}
                    onClick={() => openGame(game.slug)}
                  >
                    <SafeImage
                      src={game.coverUrl}
                      loading="lazy"
                      thumb
                      className={styles.cover}
                      fallback={
                        <span className={styles.coverFallback}>
                          <Gamepad2 size={18} />
                        </span>
                      }
                    />
                    <span className={styles.continueMeta}>
                      <strong>{game.title}</strong>
                      <span>
                        v{game.installedVersion || '?'}
                        {game.latestKnownVersion ? ' → v' + game.latestKnownVersion : ''}
                      </span>
                      {game.hasUpdate && (
                        <span className={styles.updateBadge}>
                          Update to v{game.latestKnownVersion}
                        </span>
                      )}
                    </span>
                  </button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => openGame(game.slug)}
                    title={'Open ' + game.title + ' to update'}
                  >
                    Update <ArrowRight size={13} />
                  </Button>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
      {error && !home ? (
        <EmptyState
          icon={<RefreshCw size={22} />}
          title="Could not reach LewdZone"
          description={error}
          action={
            <Button variant="primary" onClick={() => void load(true)}>
              <RefreshCw size={14} /> Retry
            </Button>
          }
        />
      ) : (
        <>
          <section>
            <div className={styles.sectionHeader}>
              <h2>
                <Flame size={18} className={styles.accentIcon} /> Popular Right Now
              </h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate({ page: 'catalog', query: { page: 1, sort: 'Popularity' } })}
              >
                Browse All <ArrowRight size={13} />
              </Button>
            </div>
            {loading && !home ? (
              <div className={styles.grid}>
                {Array.from({ length: railCount }).map((_, i) => (
                  <div key={i} className={styles.skeletonCard} />
                ))}
              </div>
            ) : (
              <div className={styles.grid}>
                {(home?.popular || []).slice(0, railCount).map((game) => (
                  <GameCard
                    key={game.slug}
                    game={game}
                    installed={installedSlugs.has(game.slug)}
                  bookmarked={bookmarkedSlugs.has(game.slug)}
                    onOpen={openGame}
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <div className={styles.sectionHeader}>
              <h2>
                <Clock size={18} className={styles.infoIcon} /> Recently Updated
              </h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate({ page: 'catalog', query: { page: 1, sort: 'Last Update' } })}
              >
                Browse All <ArrowRight size={13} />
              </Button>
            </div>
            {(home?.recentlyUpdated || []).length > 0 ? (
              <div className={styles.grid}>
                {(home?.recentlyUpdated || []).slice(0, railCount).map((game) => (
                  <GameCard
                    key={game.slug}
                    game={game}
                    installed={installedSlugs.has(game.slug)}
                    bookmarked={bookmarkedSlugs.has(game.slug)}
                    onOpen={openGame}
                  />
                ))}
              </div>
            ) : (
              <p className={styles.sectionEmpty}>No recently updated games right now.</p>
            )}
          </section>

          <section>
            <div className={styles.sectionHeader}>
              <h2>
                <Sparkles size={18} className={styles.successIcon} /> New Releases
              </h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate({ page: 'catalog', query: { page: 1, sort: 'New to Old' } })}
              >
                Browse All <ArrowRight size={13} />
              </Button>
            </div>
            <div className={styles.grid}>
              {(home?.newGames || []).slice(0, railCount).map((game) => (
                <GameCard
                  key={game.slug}
                  game={game}
                  installed={installedSlugs.has(game.slug)}
                  bookmarked={bookmarkedSlugs.has(game.slug)}
                  onOpen={openGame}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
