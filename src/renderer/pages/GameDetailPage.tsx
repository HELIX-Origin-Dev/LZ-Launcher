import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  BookmarkCheck,
  Download,
  ExternalLink,
  Flag,
  FolderOpen,
  Globe,
  Lock,
  Play,
  RefreshCw,
  Server,
  Square,
  Star,
} from 'lucide-react';

const RATING_LABELS = ['', 'Terrible', 'Poor', 'Okay', 'Good', 'Excellent'];
import type {
  DownloadTask,
  GameDetail,
  GameReviewSummary,
  GameStatsSummary,
  LewdZoneAuthState,
  LibraryGame,
  MirrorLink,
  MirrorPlatform,
} from '../../shared/types';
import { getGameStateTone, getPlatformLabel } from '../../shared/format';
import { LEWDZONE_BASE_URL, sanitizeHtmlFragment } from '../../shared/lewdzoneParser';
import { AddToLibraryModal } from '../components/AddToLibraryModal';
import { GameCard } from '../components/GameCard';
import { SafeImage } from '../components/SafeImage';
import { MirrorPickerModal } from '../components/MirrorPickerModal';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import type { Navigate, OpenGame } from '../routes';
import styles from './GameDetailPage.module.scss';

interface GameDetailPageProps {
  slug: string;
  version?: string;
  preferredPlatform: MirrorPlatform;
  library: LibraryGame[];
  downloads: DownloadTask[];
  runningSlugs: Set<string>;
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
 * Game page: banner CTAs (Play/Stop/Folder, Smart Install with
 * platform select, mirror picker stepped install, ad-blocked web
 * play), locked-mirror unlock notice, screenshot gallery with
 * lightbox, synopsis, version notes/changelog, rate & review,
 * info rail with version switching, tags, extras, external links,
 * and related games. Social features (comments/reviews) are
 * intentionally absent — ratings stay, conversation does not.
 *
 * Favorite changes stay local until the two-way Sync button in
 * Settings pushes/pulls with the LewdZone remote
 * favorite when signed in (backup semantics).
 */
export function GameDetailPage({
  slug,
  version,
  preferredPlatform,
  library,
  downloads,
  runningSlugs,
  authState,
  installedSlugs,
  bookmarkedSlugs,
  navigate,
  openGame,
}: GameDetailPageProps) {
  const [game, setGame] = useState<GameDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mirrorOpen, setMirrorOpen] = useState(false);
  const [libraryModalOpen, setLibraryModalOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Link is dead / 404');
  const [reportHost, setReportHost] = useState('');
  const [reportDetails, setReportDetails] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [installingExtraUrl, setInstallingExtraUrl] = useState<string | null>(null);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);
  const [targetPlatform, setTargetPlatform] = useState<MirrorPlatform>(preferredPlatform);
  const [selectedVer, setSelectedVer] = useState<string | undefined>(undefined);
  const [versionNotesHtml, setVersionNotesHtml] = useState<string | null>(null);
  const [stats, setStats] = useState<GameStatsSummary | null>(null);
  const [reviewSummary, setReviewSummary] = useState<GameReviewSummary | null>(null);
  const [ratingScore, setRatingScore] = useState(0);
  const [hoverScore, setHoverScore] = useState(0);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [remoteFav, setRemoteFav] = useState(false);
  const loadReqIdRef = useRef(0);

  const load = useCallback(
    async (force = false, ver?: string, versionId?: number) => {
      const reqId = ++loadReqIdRef.current;
      setLoading(true);
      setError(null);
      setNotice(null);
      setStats(null);
      setVersionNotesHtml(null);
      try {
        const detail = await window.desktop?.store.getGameDetail(slug, force, ver);
        if (reqId !== loadReqIdRef.current) return;
        if (!detail) throw new Error('The game page could not be parsed.');
        setGame(detail);
        const plats = [...new Set(detail.mirrors.filter((m) => m.tier !== 'dead').map((m) => m.platform))];
        if (plats.length > 0) {
          setTargetPlatform(plats.includes(preferredPlatform) ? preferredPlatform : plats[0]);
        }
        if (versionId) {
          void window.desktop?.store
            .getVersionNotes(slug, versionId)
            .then((html) => {
              if (reqId === loadReqIdRef.current) setVersionNotesHtml(html || null);
            })
            .catch(() => {
              if (reqId === loadReqIdRef.current) setVersionNotesHtml(null);
            });
        }
        void window.desktop?.store
          .getGameStats(slug)
          .then((nextStats) => {
            if (reqId === loadReqIdRef.current) setStats(nextStats);
          })
          .catch(() => {
            if (reqId === loadReqIdRef.current) setStats(null);
          });
      } catch (err: unknown) {
        if (reqId !== loadReqIdRef.current) return;
        setError(errorMessage(err));
      } finally {
        if (reqId === loadReqIdRef.current) setLoading(false);
      }
    },
    [slug, preferredPlatform]
  );

  useEffect(() => {
    setSelectedVer(version);
    void load(false, version);
  }, [slug, version, load]);

  // Reviews summary + remote favorite state (backup semantics).
  useEffect(() => {
    if (!game || game.postId <= 0) {
      setReviewSummary(null);
      setRatingScore(0);
      setReviewError(null);
      setRemoteFav(false);
      return;
    }
    let cancelled = false;
    window.desktop?.auth
      .getGameReviews(game.postId)
      .then((summary) => {
        if (cancelled) return;
        setReviewSummary(summary);
        setRatingScore(summary.userRating || 0);
        setReviewError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReviewSummary(null);
        setReviewError(errorMessage(err));
      });
    if (authState.isAuthenticated) {
      window.desktop?.auth
        .getGameStates([game.postId])
        .then((st) => {
          if (!cancelled) setRemoteFav(Boolean(st.favorites[game.postId]));
        })
        .catch(() => undefined);
    } else {
      setRemoteFav(false);
    }
    return () => {
      cancelled = true;
    };
  }, [game?.postId, authState.isAuthenticated]);

  const installed = library.find((g) => g.slug === slug);
  const isBookmarked = Boolean(installed && !installed.executablePath);
  const isInstalledExe = Boolean(installed?.executablePath);
  const isRunning = runningSlugs.has(slug);
  const activeDownload = downloads.find(
    (d) =>
      d.gameSlug === slug &&
      d.stage !== 'completed' &&
      d.stage !== 'failed' &&
      d.stage !== 'cancelled'
  );

  const report = (message: string) => setNotice(message);

  const launch = async () => {
    try {
      const res = await window.desktop?.library.launch(slug);
      if (res && !res.ok) report(res.error || 'Launch failed.');
    } catch (err: unknown) {
      report(errorMessage(err));
    }
  };

  const smartInstall = async () => {
    if (!game) return;
    try {
      await window.desktop?.downloads.smartInstall(game, targetPlatform);
      report('Smart Install queued — track it in Downloads.');
    } catch (err: unknown) {
      report(errorMessage(err));
    }
  };

  const installMirror = async (mirror: MirrorLink) => {
    if (!game) return;
    try {
      await window.desktop?.downloads.installMirror(game, mirror);
      report('Download queued — track it in Downloads.');
    } catch (err: unknown) {
      report(errorMessage(err));
    }
  };

  const installSplitGroup = async (mirrors: MirrorLink[]) => {
    if (!game) return;
    try {
      await window.desktop?.downloads.installSplitGroup(game, mirrors);
      report('Split archive install queued — parts download sequentially.');
    } catch (err: unknown) {
      report(errorMessage(err));
    }
  };

  // Favorite = local library heart + (when signed in) the LewdZone
  // remote favorite, kept in sync (backup semantics): next state is
  // the negation of either being set; each side is updated only when
  // it differs, and remote changes are verified against the response.
  const toggleFavorite = async () => {
    if (!game) return;
    try {
      if (!authState.isAuthenticated) {
        if (!installed) {
          report('Sign in with your LewdZone username and password to favorite this game.');
          navigate({ page: 'settings' });
          return;
        }
        await window.desktop?.library.toggleFavorite(slug);
        return;
      }
      const gameId = game.postId > 0 ? game.postId : installed?.postId;
      if (!gameId && installed) {
        await window.desktop?.library.toggleFavorite(slug);
        report('This local game is not linked to a LewdZone account, so its Favorite stays on this device.');
        return;
      }
      if (!gameId) {
        report('Could not find this game in your launcher or LewdZone account.');
        return;
      }
      const state = await window.desktop?.auth.getGameStates([gameId]);
      const remoteFavorite = Boolean(state?.favorites[gameId]);
      const localFavorite = Boolean(installed?.favorite);
      const nextFavorite = !(localFavorite || remoteFavorite);
      if (remoteFavorite !== nextFavorite) {
        const updated = await window.desktop?.auth.toggleFavorite(gameId);
        if (!updated || updated.isFavorited !== nextFavorite) {
          throw new Error('LewdZone did not confirm the requested Favorites change.');
        }
      }
      if (installed && localFavorite !== nextFavorite) {
        const updated = await window.desktop?.library.toggleFavorite(slug);
        if (!updated || updated.favorite !== nextFavorite) {
          throw new Error('Could not sync the launcher Favorite state.');
        }
      }
      setRemoteFav(nextFavorite);
      report(nextFavorite ? 'Added to Favorites' : 'Removed from Favorites');
    } catch (err: unknown) {
      report(errorMessage(err));
    }
  };

  // Favorite changes stay LOCAL (library only) until the user presses
  // the two-way Sync button in Settings — no remote calls happen here.
  // Entry may have just been created by the picker, so re-read first.
  const setFavoriteSynced = async (nextFavorite: boolean) => {
    const games = await window.desktop?.library.list().catch(() => []);
    const fresh = games?.find((g) => g.slug === slug);
    if (fresh && Boolean(fresh.favorite) !== nextFavorite) {
      const updated = await window.desktop?.library.toggleFavorite(slug);
      if (!updated || updated.favorite !== nextFavorite) {
        throw new Error('Could not update the launcher Favorite state.');
      }
    }
  };

  const submitReview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!game || reviewBusy || ratingScore < 1 || ratingScore > 5) return;
    if (!authState.isAuthenticated) {
      report('Sign in with your LewdZone username and password to rate or review this game.');
      navigate({ page: 'settings' });
      return;
    }

    setReviewBusy(true);
    try {
      const result = await window.desktop?.auth.submitGameReview(game.postId, ratingScore, undefined);
      if (!result) return;
      setRatingScore(result.userRating);
      setReviewSummary((current) =>
        current
          ? {
              ...current,
              userRating: result.userRating,
              totalCount: current.userRating === null ? current.totalCount + 1 : current.totalCount,
            }
          : current
      );
      report(result.message || 'Your rating was saved.');
      try {
        const refreshed = await window.desktop?.auth.getGameReviews(game.postId);
        if (refreshed) {
          setReviewSummary(refreshed);
          setRatingScore(refreshed.userRating || result.userRating);
        }
        setReviewError(null);
      } catch (err: unknown) {
        setReviewError(
          `Rating saved, but the updated summary could not be loaded: ${errorMessage(err)}`
        );
      }
    } catch (err: unknown) {
      report(errorMessage(err));
    } finally {
      setReviewBusy(false);
    }
  };

  if (loading) {
    return (
      <EmptyState
        icon={<RefreshCw size={20} />}
        title="Loading game page..."
        description="Fetching metadata, gallery screenshots, and mirror index from LewdZone."
      />
    );
  }

  if (error || !game) {
    return (
      <EmptyState
        icon={<RefreshCw size={20} />}
        title="Unable to load game"
        description={error || 'The game page could not be parsed.'}
        action={
          <Button variant="primary" onClick={() => void load(true)}>
            Retry
          </Button>
        }
      />
    );
  }

  const availablePlatforms = [...new Set(game.mirrors.filter((m) => m.tier !== 'dead').map((m) => m.platform))];
  const hasDownloadMirrors = availablePlatforms.length > 0;
  const versionOptions = [...(game.versions || [])].sort(
    (a, b) => Number(Boolean(b.latest)) - Number(Boolean(a.latest))
  );
  const activeVersion =
    versionOptions.find((v) =>
      selectedVer ? v.label.replace(/^v\.?\s*/i, '') === selectedVer : Boolean(v.latest)
    ) || versionOptions[0];
  const displayedTags = game.tags.slice(0, 12);

  return (
    <div className={styles.page}>
      <section className={styles.banner}>
        {game.coverUrl && (
          <SafeImage src={game.coverUrl} alt={game.title} thumb className={styles.bannerImg} />
        )}
        <div className={styles.bannerOverlay} />

        <div className={styles.bannerInner}>
          <div className={styles.titleBlock}>
            <div className={styles.badges}>
              {game.engine && (
                <Badge overlay tone="neutral">
                  {game.engine}
                </Badge>
              )}
              {game.state && (
                <Badge overlay tone={getGameStateTone(game.state)}>
                  {game.state}
                </Badge>
              )}
              {game.version && (
                <Badge overlay tone="accent">
                  v{game.version}
                </Badge>
              )}
              {game.rating.votes > 0 && (
                <Badge overlay tone="warning">
                  <Star size={11} /> {game.rating.average.toFixed(2)} ({game.rating.votes})
                </Badge>
              )}
              {installed?.hasUpdate && <Badge overlay tone="info">Update Available</Badge>}
            </div>

            <h1>{game.title}</h1>

            <div className={styles.devRow}>
              <span>by {game.developer}</span>
              {game.developerUrl && (
                <button
                  type="button"
                  className={styles.devLink}
                  onClick={() => void window.desktop?.app.openExternal(game.developerUrl as string)}
                >
                  Support Developer <ExternalLink size={12} />
                </button>
              )}
            </div>
          </div>

          <div className={styles.ctaGroup}>
            {isInstalledExe && installed && (
              <>
                {isRunning ? (
                  <Button
                    variant="danger"
                    size="lg"
                    onClick={() => {
                      void window.desktop?.library.stop(slug);
                    }}
                  >
                    <Square size={15} /> Stop Game
                  </Button>
                ) : (
                  <Button variant="success" size="lg" onClick={() => void launch()}>
                    <Play size={15} /> Play Now
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => void window.desktop?.window.openFolder(installed.installDir)}
                >
                  <FolderOpen size={15} /> Folder
                </Button>
              </>
            )}

            {activeDownload ? (
              <Button variant="primary" size="lg" onClick={() => navigate({ page: 'downloads' })}>
                <Download size={15} />
                {activeDownload.stage === 'extracting'
                  ? `Extracting ${activeDownload.progress}%`
                  : `Downloading ${activeDownload.progress}%`}
              </Button>
            ) : hasDownloadMirrors ? (
              <>
                {availablePlatforms.length > 1 && (
                  <select
                    className={styles.platformSelect}
                    value={targetPlatform}
                    onChange={(e) => setTargetPlatform(e.target.value as MirrorPlatform)}
                    aria-label="Target platform"
                  >
                    {availablePlatforms.map((p) => (
                      <option key={p} value={p}>
                        {getPlatformLabel(p)}
                      </option>
                    ))}
                  </select>
                )}
                <Button variant="primary" size="lg" onClick={() => void smartInstall()}>
                  <Download size={15} />{' '}
                  {installed ? 'Reinstall / Update' : `Install (${getPlatformLabel(targetPlatform)})`}
                </Button>
                <Button variant="secondary" size="lg" onClick={() => setMirrorOpen(true)}>
                  <Server size={15} /> Mirrors ({game.mirrors.length})
                </Button>
              </>
            ) : null}

            {!isInstalledExe && (
              <Button
                variant="secondary"
                size="lg"
                onClick={() => setLibraryModalOpen(true)}
                title="Add to Library — favorites & collections"
              >
                {isBookmarked ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                <span>{isBookmarked ? 'In Library' : 'Add to Library'}</span>
              </Button>
            )}

            {game.webPlayUrls.length > 0 && (
              <Button
                variant={hasDownloadMirrors ? 'secondary' : 'primary'}
                size="lg"
                onClick={() => void window.desktop?.window.openWebGame(game.title, game.webPlayUrls[0].url)}
              >
                <Globe size={15} /> Play Online (Ad-Blocked)
              </Button>
            )}
          </div>
        </div>
      </section>

      {notice && (
        <div className={styles.notice} role="status">
          {notice}
          <button type="button" className={styles.noticeClose} onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <div className={styles.layout}>
        <div className={styles.mainCol}>
          {!authState.isAuthenticated && Boolean(game.lockedMirrorsCount) && (
            <section className={`${styles.panel} ${styles.lockPanel}`}>
              <div className={styles.lockInfo}>
                <Lock size={16} className={styles.accentIcon} />
                <div>
                  <strong>{game.lockedMirrorsCount} community mirrors locked</strong>
                  {game.lockedMirrorsSummary && <div className={styles.lockSummary}>{game.lockedMirrorsSummary}</div>}
                </div>
              </div>
              <Button variant="primary" size="sm" onClick={() => navigate({ page: 'settings' })}>
                Sign In to Unlock
              </Button>
            </section>
          )}

          {game.screenshots.length > 0 && (
            <section className={styles.panel}>
              <h2>Screenshots ({game.screenshots.length})</h2>
              <div className={styles.gallery}>
                {game.screenshots.map((src) => (
                  <button key={src} type="button" className={styles.shotBtn} onClick={() => setLightboxImg(src)}>
                    <SafeImage src={src} alt={`${game.title} screenshot`} loading="lazy" thumb />
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className={styles.panel}>
            <h2>Overview</h2>
            <p className={styles.synopsis}>{game.synopsis}</p>
          </section>

          {(versionNotesHtml || game.changelogHtml) && (
            <section className={styles.panel}>
              <h2>What&apos;s New in v{selectedVer || game.version}</h2>
              <div
                className={styles.changelog}
                // Parser-sanitized upstream (sanitizeChangelogHtml strips scripts/handlers).
                dangerouslySetInnerHTML={{ __html: sanitizeHtmlFragment(versionNotesHtml || game.changelogHtml || '') }}
              />
            </section>
          )}

          {game.postId > 0 && (
            <section className={styles.panel}>
              <h2>
                <Star size={16} /> Rate &amp; Review
              </h2>
              {reviewError && <p className={styles.reviewError}>{reviewError}</p>}
              <div className={styles.reviewLayout}>
                <div className={styles.reviewScoreCard}>
                  {reviewSummary ? (
                    <>
                      <span className={styles.reviewScoreValue}>
                        {reviewSummary.totalCount > 0 ? reviewSummary.average.toFixed(2) : '—'}
                      </span>
                      <div
                        className={styles.avgStars}
                        aria-label={`Average rating ${reviewSummary.average.toFixed(2)} out of 5`}
                      >
                        <div className={styles.avgStarsRow}>
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Star key={s} size={15} />
                          ))}
                        </div>
                        <div
                          className={styles.avgStarsFill}
                          style={{
                            width: `${Math.min(100, Math.max(0, (reviewSummary.average / 5) * 100))}%`,
                          }}
                        >
                          <div className={styles.avgStarsRow}>
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star key={s} size={15} />
                            ))}
                          </div>
                        </div>
                      </div>
                      <span className={styles.reviewScoreCount}>
                        {reviewSummary.totalCount > 0
                          ? `${reviewSummary.totalCount.toLocaleString()} ratings`
                          : 'No ratings yet'}
                      </span>
                    </>
                  ) : !reviewError ? (
                    <span className={styles.reviewScoreCount}>Loading rating details...</span>
                  ) : null}
                </div>

                <div className={styles.reviewInteract}>
                  {authState.isAuthenticated ? (
                    <form className={styles.reviewForm} onSubmit={(e) => void submitReview(e)}>
                      <div className={styles.ratingHeader}>
                        <span className={styles.ratingLabel}>Your rating</span>
                        {reviewSummary?.userRating ? (
                          <span className={styles.userRatingPill}>Saved: {reviewSummary.userRating}/5</span>
                        ) : null}
                      </div>
                      <div
                        className={styles.ratingStars}
                        role="radiogroup"
                        aria-label="Your rating"
                        onMouseLeave={() => setHoverScore(0)}
                      >
                        {[1, 2, 3, 4, 5].map((score) => (
                          <button
                            key={score}
                            type="button"
                            role="radio"
                            aria-checked={ratingScore === score}
                            aria-label={`${score} star${score === 1 ? '' : 's'} — ${RATING_LABELS[score]}`}
                            className={`${styles.ratingStar} ${
                              (hoverScore || ratingScore) >= score ? styles.ratingStarActive : ''
                            }`}
                            onMouseEnter={() => setHoverScore(score)}
                            onFocus={() => setHoverScore(score)}
                            onBlur={() => setHoverScore(0)}
                            onClick={() => setRatingScore(score)}
                            disabled={reviewBusy}
                          >
                            <Star size={24} />
                          </button>
                        ))}
                        <span className={styles.ratingHint}>
                          {(hoverScore || ratingScore) > 0
                            ? `${hoverScore || ratingScore}/5 · ${RATING_LABELS[hoverScore || ratingScore]}`
                            : 'Select a star to rate'}
                        </span>
                      </div>
                      <div className={styles.reviewActions}>
                        <Button type="submit" variant="primary" size="sm" disabled={reviewBusy || ratingScore < 1}>
                          {reviewBusy ? 'Saving…' : reviewSummary?.userRating ? 'Update Rating' : 'Submit Rating'}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className={styles.commentSignIn}>
                      <span>Sign in to rate this game.</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          report('Sign in with your LewdZone username and password to rate.');
                          navigate({ page: 'settings' });
                        }}
                      >
                        Sign In
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {(game.installNotes || game.systemRequirements) && (
            <section className={styles.panel}>
              <h2>Install & System Notes</h2>
              {game.installNotes && <p className={styles.synopsis}>{game.installNotes}</p>}
              {game.systemRequirements && <p className={styles.synopsis}>{game.systemRequirements}</p>}
            </section>
          )}
        </div>

        <aside className={styles.sideCol}>
          <section className={styles.panel}>
            <h2>Game Info</h2>
            <div className={styles.metaList}>
              <div className={styles.metaRow}>
                <span>Version</span>
                {versionOptions.length > 1 && activeVersion ? (
                  <select
                    className={styles.versionSelect}
                    value={activeVersion.label}
                    aria-label="Game version"
                    onChange={(event) => {
                      const v = versionOptions.find((item) => item.label === event.target.value);
                      if (!v) return;
                      const nextVer = v.latest ? undefined : v.label.replace(/^v\.?\s*/i, '');
                      setSelectedVer(nextVer);
                      void load(false, nextVer, v.id);
                    }}
                  >
                    {versionOptions.map((v) => (
                      <option key={`${v.label}-${v.href}`} value={v.label}>
                        {v.label.replace(/^v\.?\s*/i, '')}
                        {v.latest ? ' (Latest)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{selectedVer || game.version || '—'}</span>
                )}
              </div>
              <div className={styles.metaRow}>
                <span>Status</span>
                <span>{game.state || '—'}</span>
              </div>
              <div className={styles.metaRow}>
                <span>Engine</span>
                <span>{game.engine || '—'}</span>
              </div>
              <div className={styles.metaRow}>
                <span>File Size</span>
                <span>{game.gameSize || '—'}</span>
              </div>
              <div className={styles.metaRow}>
                <span>Release Date</span>
                <span>{game.releaseDate || '—'}</span>
              </div>
              <div className={styles.metaRow}>
                <span>Censorship</span>
                <span>{game.censorship || '—'}</span>
              </div>
              <div className={styles.metaRow}>
                <span>Views</span>
                <span>{game.views || '—'}</span>
              </div>
              <div className={styles.metaRow}>
                <span>Mirrors</span>
                <span>{game.mirrors.length} available</span>
              </div>
              {stats && stats.downloadsLast30 > 0 && (
                <div className={styles.metaRow}>
                  <span>30d Downloads</span>
                  <span>{stats.downloadsLast30.toLocaleString()}</span>
                </div>
              )}
            </div>
          </section>

          {displayedTags.length > 0 && (
            <section className={styles.panel}>
              <h2>Genres & Tags</h2>
              <div className={styles.tagsWrap}>
                {displayedTags.map((t) => (
                  <button
                    key={t.slug}
                    type="button"
                    className={styles.tagChip}
                    onClick={() => navigate({ page: 'catalog', query: { tags: [t.slug], page: 1 } })}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </section>
          )}

          {game.extras.length > 0 && (
            <section className={styles.panel}>
              <h2>
                <BookOpen size={15} /> Walkthroughs & Extras
              </h2>
              <div className={styles.extraList}>
                {game.extras.slice(0, 8).map((ex) => (
                  <div key={ex.url} className={styles.extraRow}>
                    <div className={styles.extraInfo}>
                      <span className={styles.extraTitle} title={ex.label}>
                        {ex.label}
                      </span>
                      <span className={styles.extraSub}>
                        {ex.category} · {ex.host}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                      {installed && ex.category !== 'guide' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={installingExtraUrl === ex.url}
                          title="Auto-download & place into game folder"
                          aria-label={`Install ${ex.label} into game folder`}
                          onClick={async () => {
                            setInstallingExtraUrl(ex.url);
                            try {
                              const res = await window.desktop?.downloads.installExtra(game.slug, ex);
                              report(res?.message || 'Extra install failed.');
                            } catch (err: unknown) {
                              report(errorMessage(err));
                            } finally {
                              setInstallingExtraUrl(null);
                            }
                          }}
                        >
                          <Download size={12} />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        title={ex.category === 'guide' ? 'Open guide in browser' : 'Open external link'}
                        aria-label={`Open ${ex.label}`}
                        onClick={() => void window.desktop?.app.openExternal(ex.url)}
                      >
                        <ExternalLink size={12} />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className={styles.panel}>
            <div className={styles.externalLinks}>
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                onClick={() => void window.desktop?.app.openExternal(game.url)}
              >
                <ExternalLink size={13} /> Open on LewdZone
              </Button>
              <div className={styles.forumLinks}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void window.desktop?.app.openExternal(
                      `${LEWDZONE_BASE_URL}/forum/game/${encodeURIComponent(game.slug)}/discussions/`
                    )
                  }
                >
                  Discussions <ExternalLink size={12} />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void window.desktop?.app.openExternal(
                      `${LEWDZONE_BASE_URL}/forum/game/${encodeURIComponent(game.slug)}/help/`
                    )
                  }
                >
                  Help Forum <ExternalLink size={12} />
                </Button>
              </div>
              <Button variant="ghost" size="sm" fullWidth onClick={() => setReportOpen(true)}>
                <Flag size={13} /> Report Broken Link
              </Button>
            </div>
          </section>
        </aside>
      </div>

      {game.relatedGames.length > 0 && (
        <section>
          <h2 className={styles.relatedTitle}>Related Games</h2>
          <div className={styles.relatedGrid}>
            {game.relatedGames.map((g) => (
              <GameCard key={g.slug} game={g} compact installed={installedSlugs.has(g.slug)} bookmarked={bookmarkedSlugs.has(g.slug)} onOpen={openGame} />
            ))}
          </div>
        </section>
      )}

      <AddToLibraryModal
        open={libraryModalOpen}
        payload={{
          slug,
          title: game.title,
          developer: game.developer || '',
          engine: game.engine || '',
          coverUrl: game.coverUrl || '',
          version: game.version || '',
          tags: game.tags.map((t) => t.label),
          platform: targetPlatform,
        }}
        entry={installed ?? null}
        onFavoriteToggle={setFavoriteSynced}
        onClose={() => setLibraryModalOpen(false)}
      />

      <MirrorPickerModal
        open={mirrorOpen}
        game={game}
        preferredPlatform={targetPlatform}
        onClose={() => setMirrorOpen(false)}
        onSelectMirror={(m) => void installMirror(m)}
        onSelectSplitGroup={(ms) => void installSplitGroup(ms)}
      />

      <Modal open={reportOpen} title={`Report Broken Link — ${game.title}`} onClose={() => setReportOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13, opacity: 0.8 }}>
            Submit a broken-link report to LewdZone for <strong>{game.title}</strong> ({getPlatformLabel(targetPlatform)}).
          </p>
          <select
            className={styles.platformSelect}
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            aria-label="Report reason"
          >
            <option value="Link is dead / 404">Link is dead / 404</option>
            <option value="File deleted / DMCA">File deleted / DMCA</option>
            <option value="Wrong version or corrupted archive">Wrong version or corrupted archive</option>
            <option value="Other issue">Other issue</option>
          </select>
          <input
            type="text"
            placeholder="Host name (optional, e.g. Pixeldrain, FileKnot)"
            value={reportHost}
            onChange={(e) => setReportHost(e.target.value)}
            style={{
              height: 34,
              padding: '0 10px',
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.12)',
              background: '#121420',
              color: '#fff',
            }}
          />
          <textarea
            placeholder="Additional details (optional)..."
            rows={3}
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value)}
            style={{
              padding: 10,
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.12)',
              background: '#121420',
              color: '#fff',
              resize: 'vertical',
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {game.reportBrokenUrl && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void window.desktop?.app.openExternal(game.reportBrokenUrl!)}
              >
                Open Web Forum
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              disabled={reportBusy}
              onClick={async () => {
                if (!authState.isAuthenticated) {
                  report('Sign in with your LewdZone username and password to submit a report.');
                  navigate({ page: 'settings' });
                  return;
                }
                const activeVerId =
                  game.versions?.find((v) =>
                    selectedVer ? v.label.replace(/^v\.?\s*/i, '') === selectedVer : v.latest
                  )?.id || game.postId;
                setReportBusy(true);
                try {
                  const res = await window.desktop?.auth.reportBrokenLink({
                    versionId: activeVerId,
                    platform: targetPlatform,
                    reason: reportReason,
                    host: reportHost.trim() || undefined,
                    details: reportDetails.trim() || undefined,
                  });
                  if (!res) return;
                  report(res.message);
                  if (res.ok) {
                    setReportDetails('');
                    setReportOpen(false);
                  }
                } catch (err: unknown) {
                  report(errorMessage(err));
                } finally {
                  setReportBusy(false);
                }
              }}
            >
              {authState.isAuthenticated ? 'Submit Report' : 'Sign In to Report'}
            </Button>
          </div>
        </div>
      </Modal>

      {lightboxImg && (
        <div className={styles.lightbox} onClick={() => setLightboxImg(null)} role="presentation">
          <SafeImage src={lightboxImg} alt="Full resolution preview" />
        </div>
      )}
    </div>
  );
}
