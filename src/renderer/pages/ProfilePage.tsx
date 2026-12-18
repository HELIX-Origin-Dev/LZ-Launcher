import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Bell,
  CheckCheck,
  Clock,
  ExternalLink,
  Gamepad2,
  Heart,
  List,
  LogOut,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  GameSummary,
  LewdZoneAuthState,
  LewdZoneNotification,
  LibraryGame,
  ProfileListItem,
} from '../../shared/types';
import { formatPlaytime, getPlatformLabel } from '../../shared/format';
import { isSlugTitle, normalizeGameSummary } from '../../shared/gameSummary';
import { GameCard } from '../components/GameCard';
import { SafeImage } from '../components/SafeImage';
import { ListGamesView, profileListViewProps } from '../components/ListGamesView';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import type { Navigate, OpenGame } from '../routes';
import styles from './ProfilePage.module.scss';

interface ProfilePageProps {
  authState: LewdZoneAuthState;
  library: LibraryGame[];
  navigate: Navigate;
  openGame: OpenGame;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

type ProfileTab = 'favorites' | 'history' | 'lists' | 'notifications';

/**
 * Profile collection markup is sparse (often only cover + title), which makes
 * uninstalled favorites render stripped-down cards. Enrich every profile
 * game from its canonical Game Detail (cached) so all cards carry the same
 * engine/version/platform/state data.
 */
async function enrichProfileGames(games: GameSummary[]): Promise<GameSummary[]> {
  const needsEnrichment = (g: GameSummary) =>
    !g.engine || !g.version || !g.platforms?.length || !g.state;

  const enriched = [...games];
  const targets = games.map((g, i) => ({ g, i })).filter(({ g }) => needsEnrichment(g));

  const BATCH = 4;
  for (let start = 0; start < targets.length; start += BATCH) {
    const batch = targets.slice(start, start + BATCH);
    await Promise.all(
      batch.map(async ({ g, i }) => {
        try {
          const detail = await window.desktop?.store.getGameDetail(g.slug);
          if (!detail) return;
          const merged: GameSummary = { ...g };
          if (!merged.engine && detail.engine) merged.engine = detail.engine;
          if (!merged.version && detail.version) merged.version = detail.version;
          if (!merged.developer && detail.developer) merged.developer = detail.developer;
          if (!merged.state && detail.state) merged.state = detail.state;
          if (!merged.excerpt && detail.synopsis) merged.excerpt = detail.synopsis;
          if (!merged.coverUrl && detail.coverUrl) merged.coverUrl = detail.coverUrl;
          if (!merged.views && detail.views) merged.views = detail.views;
          if (merged.rating === undefined && detail.rating?.votes > 0) {
            merged.rating = detail.rating.average;
          }
          if (!merged.tags?.length && detail.tags?.length) merged.tags = detail.tags;
          if (!merged.platforms?.length && detail.mirrors?.length) {
            merged.platforms = [...new Set(detail.mirrors.map((m) => getPlatformLabel(m.platform)))];
          }
          if (isSlugTitle(merged.title, merged.slug) && detail.title) {
            merged.title = detail.title;
          }
          enriched[i] = normalizeGameSummary(merged);
        } catch {
          // Keep the sparse profile card; enrichment is best-effort.
        }
      })
    );
  }

  return enriched.map(normalizeGameSummary);
}

/**
 * Profile: password-only LewdZone sign-in (the password is never
 * stored — Auth.js session cookie in the persist:lz partition, a
 * safeStorage username hint only), account status/logout, and the
 * local library's favorites + recent play history, plus remote
 * LewdZone profile collections (favorites/history/lists/notifications).
 */
export function ProfilePage({ authState, library, navigate, openGame }: ProfilePageProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<ProfileTab>('favorites');
  const [remoteGames, setRemoteGames] = useState<GameSummary[]>([]);
  const [profileLists, setProfileLists] = useState<ProfileListItem[]>([]);
  const [selectedList, setSelectedList] = useState<ProfileListItem | null>(null);
  const [notifications, setNotifications] = useState<LewdZoneNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [remoteLoading, setRemoteLoading] = useState(false);

  useEffect(() => {
    if (!authState.isAuthenticated) return;
    let cancelled = false;
    (async () => {
      setRemoteLoading(true);
      try {
        if (tab === 'notifications') {
          const res = await window.desktop?.auth.getNotifications(30);
          if (cancelled || !res) return;
          setNotifications(res.notifications);
          setUnreadCount(res.unreadCount);
        } else if (tab === 'lists') {
          const lists = await window.desktop?.auth.getProfileLists();
          if (!cancelled) setProfileLists(lists || []);
        } else {
          const items = await window.desktop?.auth.getProfileCollection(tab);
          if (cancelled || !items) return;
          setRemoteGames(await enrichProfileGames(items));
        }
      } catch (err: unknown) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setRemoteLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authState.isAuthenticated, tab]);

  const favorites = useMemo(() => library.filter((g) => g.favorite), [library]);
  const recent = useMemo(
    () =>
      [...library]
        .sort((a, b) => (b.lastPlayedAt || b.installedAt) - (a.lastPlayedAt || a.installedAt))
        .slice(0, 6),
    [library]
  );

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await window.desktop?.auth.loginWithCredentials(identifier.trim(), password);
      setPassword('');
      setNotice('Signed in — community mirrors are unlocked.');
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      await window.desktop?.auth.logout();
      setNotice('Signed out.');
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    try {
      await window.desktop?.auth.refresh();
      setNotice('Session refreshed.');
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const launch = (slug: string) => {
    void (async () => {
      try {
        const res = await window.desktop?.library.launch(slug);
        if (res && !res.ok) setError(res.error || 'Launch failed.');
      } catch (err: unknown) {
        setError(errorMessage(err));
      }
    })();
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1>Profile</h1>
        <p>Your LewdZone account, local favorites, and play history.</p>
      </div>

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className={styles.noticeBox} role="status">
          {notice}
        </div>
      )}

      <section className={styles.card}>
        <h2>
          <ShieldCheck size={16} className={styles.accentIcon} /> LewdZone Account
        </h2>

        {authState.isAuthenticated && authState.user ? (
          <>
            <div className={styles.accountRow}>
              <div className={styles.accountInfo}>
                <strong className={styles.accountName}>
                  {authState.user.name}
                  <Badge tone="success">Signed In</Badge>
                </strong>
                <span>
                  {authState.user.email
                    ? `${authState.user.email} — community host mirrors unlocked (Pixeldrain, Gofile, MEGA, Buzzheavier, etc.).`
                    : 'Community host mirrors are unlocked.'}
                </span>
              </div>
              <div className={styles.accountActions}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void window.desktop?.app.openExternal(authState.user?.profileUrl || '')}
                >
                  <ExternalLink size={13} /> Web Profile
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void refresh()}>
                  <RefreshCw size={13} /> Refresh
                </Button>
                <Button variant="danger" size="sm" disabled={busy} onClick={() => void logout()}>
                  <LogOut size={13} /> Sign Out
                </Button>
              </div>
            </div>
          </>
        ) : (
          <>
            <p className={styles.hint}>
              Sign in with your LewdZone username/email and password to unlock community download hosts. The password is
              never stored — only the session cookie (in the app&apos;s encrypted partition) and an optional username
              hint.
            </p>
            <form className={styles.loginForm} onSubmit={(e) => void submitLogin(e)}>
              <input
                type="text"
                placeholder="Username or email"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                disabled={busy}
                autoComplete="username"
                aria-label="Username or email"
              />
              <input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                autoComplete="current-password"
                aria-label="Password"
              />
              <Button type="submit" variant="primary" disabled={busy || !identifier.trim() || !password}>
                {busy ? 'Signing in…' : 'Sign In'}
              </Button>
            </form>
            <p className={styles.hint}>
              No account?{' '}
              <button
                type="button"
                className={styles.inlineLink}
                onClick={() => void window.desktop?.app.openExternal('https://lewdzone.com/register/')}
              >
                Register on LewdZone
              </button>
            </p>
          </>
        )}
      </section>

      {authState.isAuthenticated && (
        <section className={styles.card}>
          <h2>
            <ShieldCheck size={16} className={styles.accentIcon} /> LewdZone Remote
          </h2>
          <div className={styles.tabs}>
            <button
              className={`${styles.tabBtn} ${tab === 'favorites' ? styles.tabActive : ''}`}
              onClick={() => {
                setTab('favorites');
                setSelectedList(null);
              }}
            >
              <Heart size={14} /> Favorites
            </button>
            <button
              className={`${styles.tabBtn} ${tab === 'history' ? styles.tabActive : ''}`}
              onClick={() => {
                setTab('history');
                setSelectedList(null);
              }}
            >
              <Clock size={14} /> History
            </button>
            <button
              className={`${styles.tabBtn} ${tab === 'lists' ? styles.tabActive : ''}`}
              onClick={() => {
                setTab('lists');
                setSelectedList(null);
              }}
            >
              <List size={14} /> Lists
            </button>
            <button
              className={`${styles.tabBtn} ${tab === 'notifications' ? styles.tabActive : ''}`}
              onClick={() => {
                setTab('notifications');
                setSelectedList(null);
              }}
            >
              <Bell size={14} /> Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
            </button>
          </div>

          {remoteLoading ? (
            <EmptyState
              icon={<RefreshCw size={20} />}
              title="Loading profile data..."
              description="Syncing your LewdZone profile items."
            />
          ) : tab === 'notifications' ? (
            notifications.length === 0 ? (
              <EmptyState
                icon={<Bell size={22} />}
                title="No notifications"
                description="Game updates, forum replies, and developer alerts appear here."
              />
            ) : (
              <div className={styles.notifList}>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      await window.desktop?.auth.markNotificationsRead();
                      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
                      setUnreadCount(0);
                      setNotice('Marked all notifications as read.');
                    }}
                  >
                    <CheckCheck size={13} /> Mark All Read
                  </Button>
                </div>
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`${styles.notifRow} ${!n.isRead ? styles.notifUnread : ''}`}
                  >
                    <div className={styles.notifBody}>
                      <strong>{n.title || 'LewdZone Notification'}</strong>
                      {n.message && <span>{n.message}</span>}
                    </div>
                    {n.url && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void window.desktop?.app.openExternal(
                            n.url!.startsWith('http') ? n.url! : `https://lewdzone.com${n.url}`
                          )
                        }
                      >
                        <ExternalLink size={13} /> View
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : tab === 'lists' ? (
            selectedList ? (
              <ListGamesView
                {...profileListViewProps(selectedList)}
                onBack={() => setSelectedList(null)}
                openGame={openGame}
              />
            ) : profileLists.length === 0 ? (
              <EmptyState
                icon={<List size={22} />}
                title="No lists yet"
                description="Lists you create on LewdZone will appear here."
              />
            ) : (
              profileLists.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={styles.listRow}
                  onClick={() => setSelectedList(item)}
                  aria-label={`Open list ${item.title}`}
                >
                  <SafeImage
                    src={item.coverUrl}
                    loading="lazy"
                    className={styles.listThumb}
                    fallback={
                      <span className={styles.listIcon}>
                        {item.visibility === 'System' ? <Clock size={18} /> : <List size={18} />}
                      </span>
                    }
                  />
                  <span className={styles.listBody}>
                    <span className={styles.listTitleRow}>
                      <strong>{item.title}</strong>
                      {item.visibility && <span className={styles.visibilityBadge}>{item.visibility}</span>}
                    </span>
                    <span className={styles.listSub}>
                      {[
                        item.author ? `by ${item.author}` : '',
                        item.gameCount !== undefined
                          ? `${item.gameCount} game${item.gameCount === 1 ? '' : 's'}`
                          : '',
                        item.viewCount !== undefined ? `${item.viewCount.toLocaleString()} views` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </button>
              ))
            )
          ) : remoteGames.length === 0 ? (
            <EmptyState
              icon={tab === 'favorites' ? <Heart size={22} /> : <Clock size={22} />}
              title={tab === 'favorites' ? 'No remote favorites' : 'No play history'}
              description={
                tab === 'favorites'
                  ? 'Favorite games on LewdZone and they will appear here.'
                  : 'Games you open on LewdZone will appear here.'
              }
            />
          ) : (
            <div className={styles.remoteGrid}>
              {remoteGames.map((game) => (
                <GameCard
                  key={game.slug}
                  game={game}
                  compact
                  installed={library.some((g) => g.slug === game.slug)}
                  onOpen={openGame}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <div className={styles.split}>
        <section className={styles.card}>
          <h2>
            <Heart size={16} className={styles.accentIcon} /> Local Favorites ({favorites.length})
          </h2>
          {favorites.length === 0 ? (
            <EmptyState
              icon={<Heart size={20} />}
              title="No favorites yet"
              description="Heart a game in your Library or on its game page and it will live here."
            />
          ) : (
            <div className={styles.gameList}>
              {favorites.map((game) => (
                <div key={game.slug} className={styles.gameRow}>
                  <button type="button" className={styles.gameMain} onClick={() => openGame(game.slug)}>
                    <SafeImage
                      src={game.coverUrl}
                      loading="lazy"
                      thumb
                      className={styles.cover}
                      fallback={
                        <span className={styles.coverFallback}>
                          <Gamepad2 size={16} />
                        </span>
                      }
                    />
                    <span className={styles.gameMeta}>
                      <strong>{game.title}</strong>
                      <span>
                        {game.engine || 'Game'} · v{game.installedVersion}
                      </span>
                    </span>
                  </button>
                  <Button variant="success" size="sm" onClick={() => launch(game.slug)} title={`Play ${game.title}`}>
                    <Play size={13} />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.card}>
          <h2>
            <Clock size={16} className={styles.infoIcon} /> Recently Played
          </h2>
          {recent.length === 0 ? (
            <EmptyState
              icon={<Clock size={20} />}
              title="Nothing played yet"
              description="Installed games you launch will appear here with playtime."
              action={
                <Button variant="primary" size="sm" onClick={() => navigate({ page: 'catalog' })}>
                  Browse Catalog
                </Button>
              }
            />
          ) : (
            <div className={styles.gameList}>
              {recent.map((game) => (
                <div key={game.slug} className={styles.gameRow}>
                  <button type="button" className={styles.gameMain} onClick={() => openGame(game.slug)}>
                    <SafeImage
                      src={game.coverUrl}
                      loading="lazy"
                      thumb
                      className={styles.cover}
                      fallback={
                        <span className={styles.coverFallback}>
                          <Gamepad2 size={16} />
                        </span>
                      }
                    />
                    <span className={styles.gameMeta}>
                      <strong>{game.title}</strong>
                      <span>{formatPlaytime(game.playtimeSeconds)} played</span>
                    </span>
                  </button>
                  <Button variant="success" size="sm" onClick={() => launch(game.slug)} title={`Play ${game.title}`}>
                    <Play size={13} />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
