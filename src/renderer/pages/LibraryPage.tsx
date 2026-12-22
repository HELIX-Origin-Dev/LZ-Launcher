import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Clock,
  Download,
  FolderOpen,
  FolderPlus,
  Gamepad2,
  HardDrive,
  HardDriveDownload,
  Heart,
  LayoutGrid,
  List,
  RefreshCw,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  LibraryCollection,
  LibraryGame,
  RpgMakerRtpStatus,
  SaveBackupSnapshot,
} from '../../shared/types';
import { formatBytes, formatPlaytime, formatShortDate, getPlatformLabel } from '../../shared/format';
import { GameCover } from '../components/GameCover';
import { UpdateCenterModal } from '../components/UpdateCenterModal';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import type { Navigate, OpenGame } from '../routes';
import styles from './LibraryPage.module.scss';

interface LibraryPageProps {
  library: LibraryGame[];
  collections: LibraryCollection[];
  runningSlugs: Set<string>;
  settings: AppSettings | null;
  onSettingsPatch: (patch: Partial<AppSettings>) => Promise<void>;
  navigate: Navigate;
  openGame: OpenGame;
}

const COLLECTION_PALETTE = ['#f43f5e', '#22c55e', '#38bdf8', '#a855f7', '#f59e0b', '#ec4899'];
const DEFAULT_COLLECTIONS = ['playing', 'backlog', 'completed'];

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Installed library: collection pills (create/delete), text filter,
 * persisted grid/list, launch/stop, folder reveal, properties
 * (collections assignment, executable, custom save dir), import
 * local game, uninstall (list-only or with files), update checks,
 * and save-game backups (properties modal).
 */
export function LibraryPage({
  library,
  collections,
  runningSlugs,
  settings,
  onSettingsPatch,
  navigate,
  openGame,
}: LibraryPageProps) {
  const [filterText, setFilterText] = useState('');
  const [selectedCollection, setSelectedCollection] = useState<string>('all');
  const [updatingAll, setUpdatingAll] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [propsSlug, setPropsSlug] = useState<string | null>(null);
  const [savePaths, setSavePaths] = useState<string[]>([]);
  const [backups, setBackups] = useState<SaveBackupSnapshot[]>([]);
  const [backupLabel, setBackupLabel] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreConfirmId, setRestoreConfirmId] = useState<string | null>(null);
  const [rtpStatus, setRtpStatus] = useState<RpgMakerRtpStatus | null>(null);
  const [updateCenterOpen, setUpdateCenterOpen] = useState(false);
  const [uninstallSlug, setUninstallSlug] = useState<string | null>(null);
  const [addingCol, setAddingCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const [impTitle, setImpTitle] = useState('');
  const [impDir, setImpDir] = useState('');
  const [impExe, setImpExe] = useState('');
  const [impEngine, setImpEngine] = useState("Ren'Py");

  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return library.filter((g) => {
      if (selectedCollection !== 'all' && !(g.collections || []).includes(selectedCollection)) {
        return false;
      }
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.developer.toLowerCase().includes(q) ||
        g.engine.toLowerCase().includes(q)
      );
    });
  }, [library, filterText, selectedCollection]);

  const propsGame = useMemo(
    () => (propsSlug ? library.find((g) => g.slug === propsSlug) || null : null),
    [library, propsSlug]
  );
  const uninstallGame = useMemo(
    () => (uninstallSlug ? library.find((g) => g.slug === uninstallSlug) || null : null),
    [library, uninstallSlug]
  );

  const loadSaveData = async (slug: string) => {
    try {
      const [paths, bks, rtp] = await Promise.all([
        window.desktop?.library.detectSavePaths(slug),
        window.desktop?.library.listSaveBackups(slug),
        window.desktop?.library.checkRpgMakerRtp(slug),
      ]);
      setSavePaths(paths || []);
      setBackups(bks || []);
      setRtpStatus(rtp || null);
    } catch {
      setSavePaths([]);
      setBackups([]);
      setRtpStatus(null);
    }
  };

  useEffect(() => {
    setRestoreConfirmId(null);
    if (propsSlug) void loadSaveData(propsSlug);
  }, [propsSlug]);

  const onBackupNow = async () => {
    if (!propsGame) return;
    setBackupBusy(true);
    try {
      const res = await window.desktop?.library.backupSaves(
        propsGame.slug,
        backupLabel.trim() || `Manual Backup (v${propsGame.installedVersion})`
      );
      if (res?.ok) {
        setNotice(`Saved backup (${res.snapshot?.fileCount || 0} files).`);
        setBackupLabel('');
        await loadSaveData(propsGame.slug);
      } else {
        setNotice(res?.error || 'Backup failed.');
      }
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const onRestoreBackup = async (bk: SaveBackupSnapshot) => {
    if (!propsGame) return;
    setBackupBusy(true);
    try {
      const res = await window.desktop?.library.restoreSaveBackup(propsGame.slug, bk.id);
      setNotice(res?.ok ? 'Save snapshot restored successfully.' : res?.error || 'Restore failed.');
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    } finally {
      setBackupBusy(false);
      setRestoreConfirmId(null);
    }
  };

  const onDeleteBackup = async (backupId: string) => {
    if (!propsGame) return;
    await window.desktop?.library.deleteSaveBackup(propsGame.slug, backupId);
    await loadSaveData(propsGame.slug);
    setNotice('Backup snapshot deleted.');
  };

  const totalDisk = useMemo(() => library.reduce((sum, g) => sum + (g.diskSizeBytes || 0), 0), [library]);
  // Bulk targets: flagged managed updates + every site-matched local
  // copy (convertible whether or not Check Updates flagged it).
  const bulkTargets = useMemo(
    () =>
      library.filter((g) => {
        const local =
          g.managedByLauncher === false ||
          (g.managedByLauncher === undefined && g.installedVersion === 'Local');
        return g.hasUpdate || (local && Boolean(g.postId));
      }).length,
    [library]
  );

  const onCreateCollection = async (e: FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    const color = COLLECTION_PALETTE[collections.length % COLLECTION_PALETTE.length];
    try {
      const col = await window.desktop?.library.createCollection(newColName.trim(), color);
      setNewColName('');
      setAddingCol(false);
      if (col) {
        setSelectedCollection(col.id);
        setNotice(`Created collection "${col.name}".`);
      }
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    }
  };

  // Update All is the single update entry point: main first refreshes
  // versions (the old Check Updates pass), then queues flagged managed
  // games plus every site-matched local copy for conversion.
  const onUpdateAll = async () => {
    setUpdatingAll(true);
    try {
      const res = await window.desktop?.library.updateAll();
      if (res) {
        const parts: string[] = [`checked ${res.checked} game${res.checked === 1 ? '' : 's'}`];
        if (res.updatesFound > 0) parts.push(`${res.updatesFound} update(s)`);
        if (res.convertibleFound > 0) {
          parts.push(
            `${res.convertibleFound} local cop${res.convertibleFound === 1 ? 'y' : 'ies'} converting`
          );
        }
        if (res.queued > 0) {
          parts.push(`queued ${res.queued} install${res.queued === 1 ? '' : 's'}`);
        }
        if (res.skipped > 0) parts.push(`${res.skipped} skipped`);
        setNotice(
          res.queued > 0
            ? `${parts.join(' · ')} — see Downloads. Saves are preserved.`
            : parts.join(' · ')
        );
        if (res.queued > 0) navigate({ page: 'downloads' });
      }
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    } finally {
      setUpdatingAll(false);
    }
  };

  const onImportSubmit = async () => {
    if (!impTitle.trim() || !impDir.trim() || !impExe.trim()) {
      setNotice('Please provide title, folder, and executable.');
      return;
    }
    try {
      await window.desktop?.library.importLocal({
        title: impTitle.trim(),
        installDir: impDir.trim(),
        executablePath: impExe.trim(),
        engine: impEngine,
      });
      setNotice(`Imported ${impTitle.trim()} into Library.`);
      setImportOpen(false);
      setImpTitle('');
      setImpDir('');
      setImpExe('');
    } catch (err: unknown) {
      setNotice(errorMessage(err));
    }
  };

  const launch = (slug: string) => {
    void (async () => {
      try {
        const res = await window.desktop?.library.launch(slug);
        if (res && !res.ok) setNotice(res.error || 'Launch failed.');
      } catch (err: unknown) {
        setNotice(errorMessage(err));
      }
    })();
  };

  const isList = settings?.viewMode === 'list';

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1>My Library</h1>
          <p>
            {library.length} installed title{library.length === 1 ? '' : 's'} · {formatBytes(totalDisk)} on disk
          </p>
        </div>

        <div className={styles.headerActions}>
          <Button
            variant={isList ? 'secondary' : 'primary'}
            size="sm"
            onClick={() => void onSettingsPatch({ viewMode: 'grid' })}
            title="Grid View"
            aria-label="Grid view"
          >
            <LayoutGrid size={14} />
          </Button>
          <Button
            variant={isList ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => void onSettingsPatch({ viewMode: 'list' })}
            title="Compact List View"
            aria-label="List view"
          >
            <List size={14} />
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void onUpdateAll()}
            disabled={library.length === 0 || updatingAll}
            title="Check every game against the site, then queue latest-version installs over games with updates and over site-matched local copies (converting them to launcher-managed; saves preserved)"
          >
            <Download size={14} /> {updatingAll ? 'Checking & queueing...' : `Update All (${bulkTargets})`}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setUpdateCenterOpen(true)}
            title="Review flagged updates, install individually, or schedule updates for later"
          >
            <RefreshCw size={14} /> Updates ({library.filter((g) => g.hasUpdate).length})
          </Button>
          <Button variant="primary" size="sm" onClick={() => setImportOpen(true)}>
            <FolderPlus size={14} /> Import Local Game
          </Button>
        </div>
      </div>

      {notice && (
        <div className={styles.notice} role="status">
          {notice}
          <button type="button" className={styles.noticeClose} onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      {library.length > 0 && (
        <>
          <div className={styles.collectionsBar}>
            <button
              type="button"
              className={`${styles.colPill} ${selectedCollection === 'all' ? styles.colPillActive : ''}`}
              onClick={() => setSelectedCollection('all')}
            >
              All ({library.length})
            </button>
            {collections.map((col) => {
              const count = library.filter((g) => (g.collections || []).includes(col.id)).length;
              return (
                <button
                  key={col.id}
                  type="button"
                  className={`${styles.colPill} ${selectedCollection === col.id ? styles.colPillActive : ''}`}
                  onClick={() => setSelectedCollection(col.id)}
                >
                  <span className={styles.colDot} style={{ background: col.color }} />
                  {col.name} ({count})
                  {!DEFAULT_COLLECTIONS.includes(col.id) && (
                    <span
                      className={styles.colDelete}
                      title="Delete collection"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        if (selectedCollection === col.id) setSelectedCollection('all');
                        void window.desktop?.library.deleteCollection(col.id);
                      }}
                    >
                      <X size={11} />
                    </span>
                  )}
                </button>
              );
            })}

            {addingCol ? (
              <form className={styles.newColForm} onSubmit={(e) => void onCreateCollection(e)}>
                <input
                  autoFocus
                  placeholder="Collection name..."
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  aria-label="Collection name"
                />
                <Button type="submit" variant="primary" size="sm">
                  Add
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setAddingCol(false)}>
                  <X size={12} />
                </Button>
              </form>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setAddingCol(true)}>
                <Plus size={13} /> New Collection
              </Button>
            )}
          </div>

          <div className={styles.toolbar}>
            <input
              className={styles.searchInput}
              placeholder="Filter games..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              aria-label="Filter games"
            />
          </div>
        </>
      )}

      {library.length === 0 ? (
        <EmptyState
          icon={<Gamepad2 size={24} />}
          title="Your Library is empty"
          description="Install any game from the LewdZone catalog with 1-click Smart Install, or import existing games already on your PC."
          action={
            <div className={styles.emptyActions}>
              <Button variant="primary" onClick={() => navigate({ page: 'catalog' })}>
                Browse Storefront
              </Button>
              <Button variant="secondary" onClick={() => setImportOpen(true)}>
                Import Local Game
              </Button>
            </div>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Gamepad2 size={22} />}
          title="No games match"
          description="Try a different filter text or collection."
        />
      ) : (
        <div className={isList ? styles.listLayout : styles.grid}>
          {filtered.map((game) => {
            const isRunning = runningSlugs.has(game.slug);
            const isLocalCopy =
              game.managedByLauncher === false ||
              (game.managedByLauncher === undefined && game.installedVersion === 'Local');
            return (
              <article key={game.slug} className={styles.card}>
                <button type="button" className={styles.coverButton} onClick={() => openGame(game.slug)}>
                  <GameCover
                    src={game.coverUrl}
                    alt={game.title}
                    listMode={isList}
                    left={
                      <>
                        <Badge overlay tone="neutral">
                          {game.engine || 'Game'}
                        </Badge>
                        {game.platform && (
                          <Badge overlay tone={game.platform === 'android' ? 'info' : 'neutral'}>
                            {getPlatformLabel(game.platform)}
                          </Badge>
                        )}
                        <Badge overlay tone="neutral">
                          v{game.installedVersion}
                        </Badge>
                        {isLocalCopy && (
                          <Badge overlay tone="info">
                            Local copy
                          </Badge>
                        )}
                      </>
                    }
                    right={
                      isRunning ? (
                        <Badge overlay tone="success">
                          Running
                        </Badge>
                      ) : !game.executablePath ? (
                        <Badge overlay tone="info">
                          Bookmarked
                        </Badge>
                      ) : game.hasUpdate ? (
                        <Badge overlay tone="accent">
                          Update: v{game.latestKnownVersion}
                        </Badge>
                      ) : undefined
                    }
                  />
                </button>

                <div className={styles.body}>
                  <div className={styles.titleRow}>
                    <h3 onClick={() => openGame(game.slug)} title={game.title}>
                      {game.title}
                    </h3>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void window.desktop?.library.toggleFavorite(game.slug)}
                      title="Toggle Favorite"
                      aria-label={`Toggle favorite for ${game.title}`}
                    >
                      <Heart size={14} fill={game.favorite ? 'var(--color-accent)' : 'none'} />
                    </Button>
                  </div>

                  <div className={styles.meta}>
                    <span>
                      <Clock size={12} /> {formatPlaytime(game.playtimeSeconds)}
                    </span>
                    <span>
                      <HardDrive size={12} /> {formatBytes(game.diskSizeBytes)}
                    </span>
                    <span>Played: {formatShortDate(game.lastPlayedAt)}</span>
                  </div>

                  <div className={styles.actions}>
                    {!game.executablePath ? (
                      <Button variant="primary" size="sm" fullWidth onClick={() => openGame(game.slug)}>
                        <Download size={13} /> Download
                      </Button>
                    ) : isRunning ? (
                      <Button
                        variant="danger"
                        size="sm"
                        fullWidth
                        onClick={() => void window.desktop?.library.stop(game.slug)}
                      >
                        <Square size={13} /> Stop
                      </Button>
                    ) : game.executableType === 'cg' ? (
                      <Button variant="secondary" size="sm" fullWidth onClick={() => launch(game.slug)}>
                        <FolderOpen size={13} /> Open Folder Pack
                      </Button>
                    ) : (
                      <Button variant="success" size="sm" fullWidth onClick={() => launch(game.slug)}>
                        <Play size={13} /> Play
                      </Button>
                    )}

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void window.desktop?.window.openFolder(game.installDir)}
                      title="Open install folder"
                      aria-label={`Open install folder for ${game.title}`}
                    >
                      <FolderOpen size={13} />
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setPropsSlug(game.slug)}
                      title="Properties & Collections"
                      aria-label={`Properties for ${game.title}`}
                    >
                      <Save size={13} />
                    </Button>
                    {isLocalCopy && game.postId ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openGame(game.slug)}
                        title="Download latest version over this copy — converts it to launcher-managed (saves are preserved) and enables update checks"
                        aria-label={`Download latest version of ${game.title} over this local copy`}
                      >
                        <Download size={13} />
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setUninstallSlug(game.slug)}
                      title="Uninstall"
                      aria-label={`Uninstall ${game.title}`}
                    >
                      <Trash2 size={13} />
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal open={importOpen} title="Import Local Game" onClose={() => setImportOpen(false)}>
        <p className={styles.modalHint}>
          Add an existing downloaded game folder on your PC to your LewdZone Library.
        </p>
        <div className={styles.formGrid}>
          <label>
            Game Title
            <input
              placeholder="e.g. Being A DIK"
              value={impTitle}
              onChange={(e) => setImpTitle(e.target.value)}
            />
          </label>
          <label>
            Engine
            <input
              placeholder="Ren'Py, Unity, RPGM, HTML..."
              value={impEngine}
              onChange={(e) => setImpEngine(e.target.value)}
            />
          </label>
          <label>
            Game Install Folder
            <div className={styles.pathRow}>
              <input value={impDir} onChange={(e) => setImpDir(e.target.value)} placeholder="Select folder..." />
              <Button
                variant="secondary"
                onClick={() =>
                  void window.desktop?.window.pickDirectory().then((d) => {
                    if (d) setImpDir(d);
                  })
                }
              >
                Browse
              </Button>
            </div>
          </label>
          <label>
            Executable
            <div className={styles.pathRow}>
              <input
                value={impExe}
                onChange={(e) => setImpExe(e.target.value)}
                placeholder="Select executable..."
              />
              <Button
                variant="secondary"
                onClick={() =>
                  void window.desktop?.window.pickExecutable(impDir || undefined).then((d) => {
                    if (d) setImpExe(d);
                  })
                }
              >
                Browse
              </Button>
            </div>
          </label>
        </div>
        <div className={styles.modalFooter}>
          <Button variant="ghost" onClick={() => setImportOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void onImportSubmit()}>
            Add to Library
          </Button>
        </div>
      </Modal>

      <Modal
        open={Boolean(propsGame)}
        title={propsGame ? `Properties — ${propsGame.title}` : 'Properties'}
        onClose={() => setPropsSlug(null)}
      >
        {propsGame && (
          <div className={styles.propsBody}>
            <div className={styles.propRow}>
              <span>Install folder</span>
              <code>{propsGame.installDir}</code>
            </div>
            <div className={styles.propRow}>
              <span>Executable</span>
              <code>{propsGame.executablePath || 'Not set'}</code>
            </div>

            <h4>Collections</h4>
            <div className={styles.colChecks}>
              {collections.map((col) => {
                const checked = (propsGame.collections || []).includes(col.id);
                return (
                  <label key={col.id} className={styles.colCheck}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = checked
                          ? (propsGame.collections || []).filter((c) => c !== col.id)
                          : [...(propsGame.collections || []), col.id];
                        void window.desktop?.library.setGameCollections(propsGame.slug, next);
                      }}
                    />
                    <span className={styles.colDot} style={{ background: col.color }} />
                    {col.name}
                  </label>
                );
              })}
            </div>

            <h4>Custom Save Folder</h4>
            <div className={styles.pathRow}>
              <input
                value={propsGame.customSaveDir || ''}
                placeholder="Uses auto-detected save paths"
                onChange={(e) =>
                  void window.desktop?.library.setCustomSaveDir(propsGame.slug, e.target.value)
                }
                aria-label="Custom save folder"
              />
              <Button
                variant="secondary"
                onClick={() =>
                  void window.desktop?.window.pickDirectory().then((d) => {
                    if (d) void window.desktop?.library.setCustomSaveDir(propsGame.slug, d);
                  })
                }
              >
                Browse
              </Button>
            </div>

            {rtpStatus?.isRpgMaker && rtpStatus.note && (
              <p className={styles.modalHint}>
                RPG Maker check: {rtpStatus.note}
              </p>
            )}

            <h4>Save-Game Backups</h4>
            <div className={styles.pathRow}>
              <code>{savePaths[0] || propsGame.customSaveDir || 'No save folder detected yet'}</code>
              {savePaths[0] && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void window.desktop?.window.openFolder(savePaths[0])}
                  aria-label="Open save folder"
                >
                  <FolderOpen size={13} />
                </Button>
              )}
            </div>
            <div className={styles.pathRow}>
              <input
                value={backupLabel}
                onChange={(e) => setBackupLabel(e.target.value)}
                placeholder="Optional snapshot note (e.g. Before Episode 8)..."
                aria-label="Backup label"
              />
              <Button variant="primary" size="sm" disabled={backupBusy} onClick={() => void onBackupNow()}>
                <HardDriveDownload size={13} /> Backup Now
              </Button>
            </div>
            {backups.length === 0 ? (
              <p className={styles.modalHint}>
                No save snapshots yet. Snapshots are also created automatically before in-place game updates.
              </p>
            ) : (
              backups.map((bk) => (
                <div key={bk.id} className={styles.pathRow}>
                  <code>
                    {bk.label} · v{bk.gameVersion} · {formatShortDate(bk.createdAt)} · {bk.fileCount} files (
                    {formatBytes(bk.totalBytes)})
                  </code>
                  {restoreConfirmId === bk.id ? (
                    <>
                      <Button variant="danger" size="sm" disabled={backupBusy} onClick={() => void onRestoreBackup(bk)}>
                        Confirm Restore
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setRestoreConfirmId(null)}>
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button variant="secondary" size="sm" onClick={() => setRestoreConfirmId(bk.id)}>
                        <RotateCcw size={12} /> Restore
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void onDeleteBackup(bk.id)}
                        aria-label={`Delete backup ${bk.label}`}
                      >
                        <Trash2 size={12} />
                      </Button>
                    </>
                  )}
                </div>
              ))
            )}

            <h4>Executable</h4>
            <div className={styles.pathRow}>
              <Button
                variant="secondary"
                onClick={() =>
                  void window.desktop?.window.pickExecutable(propsGame.installDir).then((d) => {
                    if (d) void window.desktop?.library.setExecutable(propsGame.slug, d);
                  })
                }
              >
                Pick Executable…
              </Button>
              <Button variant="ghost" onClick={() => setPropsSlug(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {settings && (
        <UpdateCenterModal
          open={updateCenterOpen}
          onClose={() => setUpdateCenterOpen(false)}
          library={library}
          settings={settings}
          runningSlugs={runningSlugs}
          onSettingsPatch={onSettingsPatch}
          notify={(message) => setNotice(message)}
          onCheckUpdates={async () =>
            (await window.desktop?.library.checkUpdates()) ||
            { checked: 0, updatesFound: 0, convertibleFound: 0 }
          }
        />
      )}

      <Modal
        open={Boolean(uninstallGame)}
        title={`Uninstall — ${uninstallGame?.title || ''}`}
        onClose={() => setUninstallSlug(null)}
      >
        <p className={styles.modalHint}>
          Remove this game from your library. You can also permanently delete its installed files from disk.
        </p>
        <div className={styles.modalFooter}>
          <Button variant="ghost" onClick={() => setUninstallSlug(null)}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (uninstallGame) void window.desktop?.library.uninstall(uninstallGame.slug, false);
              setUninstallSlug(null);
            }}
          >
            Remove from Library Only
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (uninstallGame) void window.desktop?.library.uninstall(uninstallGame.slug, true);
              setUninstallSlug(null);
            }}
          >
            <Trash2 size={13} /> Delete Files & Uninstall
          </Button>
        </div>
      </Modal>
    </div>
  );
}
