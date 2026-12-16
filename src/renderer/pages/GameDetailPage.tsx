import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  Flag,
  FolderOpen,
  Globe,
  Heart,
  Lock,
  MessageSquare,
  Play,
  RefreshCw,
  Server,
  Square,
  Star,
} from 'lucide-react';
import type {
  DownloadTask,
  GameCommentItem,
  GameDetail,
  GameStatsSummary,
  LewdZoneAuthState,
  LibraryGame,
  MirrorLink,
  MirrorPlatform,
} from '../../shared/types';
import { getGameStateTone, getPlatformLabel } from '../../shared/format';
import { LEWDZONE_BASE_URL } from '../../shared/lewdzoneParser';
import { GameCard } from '../components/GameCard';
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
 * lightbox, synopsis, version notes/changelog, read-only community
 * comments, info rail with version switching, tags, extras,
 * external links, and related games.
 *
 * Remote favorites/reviews/comment posting/reporting land with the
 * deferred profile-auth section; favorite here toggles the local
 * library entry.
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
  navigate,
  openGame,
}: GameDetailPageProps) {
  const [game, setGame] = useState<GameDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mirrorOpen, setMirrorOpen] = useState(false);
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
  const [comments, setComments] = useState<GameCommentItem[]>([]);
  const [commentsTotal, setCommentsTotal] = useState(0);

  const load = useCallback(
    async (force = false, ver?: string, versionId?: number) => {
      setLoading(true);
      setError(null);
      try {
        const detail = await window.desktop?.store.getGameDetail(slug, force, ver);
        if (!detail) throw new Error('The game page could not be parsed.');
        setGame(detail);
        const plats = [...new Set(detail.mirrors.filter((m) => m.tier !== 'dead').map((m) => m.platform))];
        if (plats.length > 0) {
          setTargetPlatform(plats.includes(preferredPlatform) ? preferredPlatform : plats[0]);
        }
        if (versionId) {
          void window.desktop?.store
            .getVersionNotes(slug, versionId)
            .then((html) => setVersionNotesHtml(html || null))
            .catch(() => setVersionNotesHtml(null));
        } else {
          setVersionNotesHtml(null);
        }
        void window.desktop?.store
          .getGameStats(slug)
          .then(setStats)
          .catch(() => setStats(null));
        if (detail.postId > 0) {
          void window.desktop?.store
            .getGameComments(detail.postId)
            .then((res) => {
              setComments(res.comments);
              setCommentsTotal(res.totalCount);
            })
            .catch(() => {
              setComments([]);
              setCommentsTotal(0);
            });
        }
      } catch (err: unknown) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [slug, preferredPlatform]
  );

  useEffect(() => {
    setSelectedVer(version);
    void load(false, version);
  }, [slug, version, load]);

  const installed = library.find((g) => g.slug === slug);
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

  const toggleFavorite = async () => {
    if (!installed) {
      report('Install this game first — favorites track your library.');
      return;
    }
    try {
      await window.desktop?.library.toggleFavorite(slug);
    } catch (err: unknown) {
      report(errorMessage(err));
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
        {game.coverUrl && <img src={game.coverUrl} alt={game.title} data-thumb="" className={styles.bannerImg} />}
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
            {installed && (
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

            {installed && (
              <Button
                variant="secondary"
                size="lg"
                onClick={() => void toggleFavorite()}
                title={installed.favorite ? 'Remove from Favorites' : 'Add to Favorites'}
              >
                <Heart size={15} fill={installed.favorite ? 'var(--color-accent)' : 'none'} />
                <span>{installed.favorite ? 'Favorited' : 'Favorite'}</span>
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
              <Button variant="primary" size="sm" onClick={() => navigate({ page: 'profile' })}>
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
                    <img src={src} alt={`${game.title} screenshot`} loading="lazy" data-thumb="" />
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
                dangerouslySetInnerHTML={{ __html: versionNotesHtml || game.changelogHtml || '' }}
              />
            </section>
          )}

          {game.postId > 0 && (
            <section className={styles.panel}>
              <h2>
                <MessageSquare size={16} /> Community Comments ({commentsTotal})
              </h2>
              {comments.length > 0 ? (
                <div className={styles.commentList}>
                  {comments.slice(0, 12).map((c) => (
                    <div key={c.id} className={styles.commentItem}>
                      <div className={styles.commentMeta}>
                        <strong>{c.username}</strong>
                        <span>
                          {c.score !== 0 ? `${c.score > 0 ? '+' : ''}${c.score} · ` : ''}
                          {c.createdAt ? new Date(c.createdAt).toLocaleDateString() : ''}
                        </span>
                      </div>
                      <p className={styles.commentBody}>{c.body}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.commentEmpty}>No comments yet.</p>
              )}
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
              <GameCard key={g.slug} game={g} compact installed={installedSlugs.has(g.slug)} onOpen={openGame} />
            ))}
          </div>
        </section>
      )}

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
                  navigate({ page: 'profile' });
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
          <img src={lightboxImg} alt="Full resolution preview" />
        </div>
      )}
    </div>
  );
}
