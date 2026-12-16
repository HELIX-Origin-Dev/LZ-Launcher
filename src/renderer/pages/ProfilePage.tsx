import { useMemo, useState, type FormEvent } from 'react';
import {
  Clock,
  ExternalLink,
  Gamepad2,
  Heart,
  LogOut,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { LewdZoneAuthState, LibraryGame } from '../../shared/types';
import { formatPlaytime } from '../../shared/format';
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

/**
 * Profile: password-only LewdZone sign-in (the password is never
 * stored — Auth.js session cookie in the persist:lz partition, a
 * safeStorage username hint only), account status/logout, and the
 * local library's favorites + recent play history. Remote profile
 * collections (favorites/history/lists/notifications) are a
 * deferred section and intentionally not stubbed here.
 */
export function ProfilePage({ authState, library, navigate, openGame }: ProfilePageProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
                    {game.coverUrl ? (
                      <img src={game.coverUrl} alt="" loading="lazy" data-thumb="" className={styles.cover} />
                    ) : (
                      <span className={styles.coverFallback}>
                        <Gamepad2 size={16} />
                      </span>
                    )}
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
                    {game.coverUrl ? (
                      <img src={game.coverUrl} alt="" loading="lazy" data-thumb="" className={styles.cover} />
                    ) : (
                      <span className={styles.coverFallback}>
                        <Gamepad2 size={16} />
                      </span>
                    )}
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
