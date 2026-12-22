import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Gauge,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { AppSettings, DownloadStage, DownloadTask } from '../../shared/types';
import { getHostMeta } from '../../shared/hosts';
import { formatBytes, formatEta, formatSpeed, type BadgeTone } from '../../shared/format';
import { SafeImage } from '../components/SafeImage';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import type { Navigate, OpenGame } from '../routes';
import styles from './DownloadsPage.module.scss';

function stageBadge(stage: DownloadStage): { label: string; tone: BadgeTone } {
  switch (stage) {
    case 'queued':
      return { label: 'Queued', tone: 'neutral' };
    case 'resolving_transfer':
    case 'waiting_transfer':
      return { label: 'Transfer API', tone: 'info' };
    case 'resolving_host':
      return { label: 'Resolving Host', tone: 'info' };
    case 'awaiting_user_verification':
      return { label: 'Safe View Action', tone: 'warning' };
    case 'downloading':
      return { label: 'Downloading', tone: 'accent' };
    case 'paused':
      return { label: 'Paused', tone: 'warning' };
    case 'verifying':
      return { label: 'Verifying Hash', tone: 'info' };
    case 'extracting':
      return { label: 'Extracting', tone: 'warning' };
    case 'completed':
      return { label: 'Installed', tone: 'success' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
  }
}

interface DownloadsPageProps {
  downloads: DownloadTask[];
  settings: AppSettings | null;
  navigate: Navigate;
  openGame: OpenGame;
}

/**
 * Download queue & install history: live stages, pause/resume with
 * Range continuation, mirror failover attempts log, queue reorder,
 * checksums, and speed/ETA readouts.
 */
export function DownloadsPage({ downloads, settings, navigate, openGame }: DownloadsPageProps) {
  const [openLogs, setOpenLogs] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<'all' | 'active' | 'paused' | 'finished'>('all');

  const isFinishedStage = (stage: DownloadStage) =>
    stage === 'completed' || stage === 'failed' || stage === 'cancelled';
  const isActiveStage = (stage: DownloadStage) => stage !== 'paused' && !isFinishedStage(stage);

  const activeCount = downloads.filter((d) => isActiveStage(d.stage)).length;
  const queuedCount = downloads.filter((d) => d.stage === 'queued').length;
  const pausedCount = downloads.filter((d) => d.stage === 'paused').length;
  const finishedCount = downloads.filter((d) => isFinishedStage(d.stage)).length;
  const failedCount = downloads.filter((d) => d.stage === 'failed').length;
  const totalSpeed = downloads
    .filter((d) => isActiveStage(d.stage))
    .reduce((sum, d) => sum + (d.speedBytesPerSec || 0), 0);

  const visibleDownloads = downloads.filter((d) => {
    if (filter === 'active') return isActiveStage(d.stage);
    if (filter === 'paused') return d.stage === 'paused';
    if (filter === 'finished') return isFinishedStage(d.stage);
    return true;
  });

  const limitKBps = settings?.speedLimitKBps || 0;
  const maxConc = settings?.maxConcurrentDownloads || 2;

  const launch = (slug: string) => {
    void window.desktop?.library.launch(slug);
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1>Downloads & Installs</h1>
          <p>
            Max {maxConc} concurrent ·{' '}
            {limitKBps > 0 ? (
              <span className={styles.limitNote}>
                <Gauge size={12} /> Speed limit:{' '}
                {limitKBps >= 1024 ? `${(limitKBps / 1024).toFixed(1)} MB/s` : `${limitKBps} KB/s`}
              </span>
            ) : (
              'Uncapped speed'
            )}{' '}
            · Auto-failover & SHA-256/MD5 verification.
          </p>
        </div>
        {finishedCount > 0 && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void window.desktop?.downloads.clearCompleted()}
          >
            <Trash2 size={13} /> Clear Finished ({finishedCount})
          </Button>
        )}
      </div>

      {downloads.length > 0 && (
        <>
          <div className={styles.summary}>
            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Active</span>
              <strong>{activeCount}</strong>
            </div>
            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Queued</span>
              <strong>{queuedCount}</strong>
            </div>
            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Total Speed</span>
              <strong>{totalSpeed > 0 ? formatSpeed(totalSpeed) : '—'}</strong>
            </div>
            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Paused / Failed</span>
              <strong>
                {pausedCount} / {failedCount}
              </strong>
            </div>
            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Finished</span>
              <strong>{finishedCount}</strong>
            </div>
          </div>

          <div className={styles.filters}>
            {(
              [
                ['all', `All (${downloads.length})`],
                ['active', `Active (${activeCount})`],
                ['paused', `Paused (${pausedCount})`],
                ['finished', `Finished (${finishedCount})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`${styles.filterBtn} ${filter === id ? styles.filterActive : ''}`}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}

      {downloads.length === 0 ? (
        <EmptyState
          icon={<Download size={24} />}
          title="No active or recent downloads"
          description="Pick any game in the storefront and click Smart Install or choose a specific mirror."
          action={
            <Button variant="primary" onClick={() => navigate({ page: 'catalog' })}>
              Browse Catalog
            </Button>
          }
        />
      ) : visibleDownloads.length === 0 ? (
        <EmptyState
          icon={<Download size={22} />}
          title={`No ${filter} downloads`}
          description="Switch filters to see the rest of your download queue and history."
          action={
            <Button variant="secondary" onClick={() => setFilter('all')}>
              Show All
            </Button>
          }
        />
      ) : (
        <div className={styles.list}>
          {visibleDownloads.map((task) => {
            const badge = stageBadge(task.stage);
            const isActive =
              task.stage !== 'completed' &&
              task.stage !== 'failed' &&
              task.stage !== 'cancelled' &&
              task.stage !== 'paused';
            const canPause =
              task.stage === 'downloading' ||
              task.stage === 'waiting_transfer' ||
              task.stage === 'resolving_transfer' ||
              task.stage === 'resolving_host';
            const canResume = (task.stage === 'paused' || task.stage === 'failed') && task.canResume;
            const logsExpanded = Boolean(openLogs[task.id]);

            return (
              <div key={task.id} className={styles.card}>
                <div className={styles.top}>
                  <div className={styles.left}>
                    {task.gameCover && (
                      <SafeImage src={task.gameCover} alt={task.gameTitle} thumb className={styles.thumb} />
                    )}
                    <div className={styles.titleGroup}>
                      <h3 onClick={() => openGame(task.gameSlug)}>{task.gameTitle}</h3>
                      <div className={styles.sub}>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                        {task.host && <span>· {getHostMeta(task.host)?.label || task.host}</span>}
                        {task.variant && task.variant !== 'Main Download' && <span>· {task.variant}</span>}
                        {task.partTotal && (
                          <span>
                            · Part {task.partIndex}/{task.partTotal}
                          </span>
                        )}
                        {task.checksumVerified && task.checksumVerified !== 'none' && (
                          <Badge tone="success">
                            <ShieldCheck size={10} /> {task.checksumVerified.toUpperCase()} Verified
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className={styles.controls}>
                    {task.stage === 'completed' && (
                      <Button variant="success" size="sm" onClick={() => launch(task.gameSlug)}>
                        <Play size={13} /> Play
                      </Button>
                    )}
                    {task.stage === 'queued' && (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void window.desktop?.downloads.reorder(task.id, 'up')}
                          title="Move up in queue"
                          aria-label="Move up in queue"
                        >
                          <ArrowUp size={13} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void window.desktop?.downloads.reorder(task.id, 'down')}
                          title="Move down in queue"
                          aria-label="Move down in queue"
                        >
                          <ArrowDown size={13} />
                        </Button>
                      </>
                    )}
                    {canPause && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void window.desktop?.downloads.pause(task.id)}
                      >
                        <Pause size={13} /> Pause
                      </Button>
                    )}
                    {canResume && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void window.desktop?.downloads.resume(task.id)}
                      >
                        {task.stage === 'paused' ? <Play size={13} /> : <RotateCcw size={13} />}
                        {task.stage === 'paused' ? 'Resume' : 'Retry'}
                      </Button>
                    )}
                    {task.attemptsLog.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setOpenLogs((prev) => ({ ...prev, [task.id]: !prev[task.id] }))}
                      >
                        Log ({task.attemptsLog.length})
                        {logsExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </Button>
                    )}
                    {isActive ? (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void window.desktop?.downloads.cancel(task.id)}
                      >
                        <X size={13} /> Cancel
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void window.desktop?.downloads.remove(task.id)}
                        title="Remove from list"
                        aria-label="Remove from list"
                      >
                        <Trash2 size={13} />
                      </Button>
                    )}
                  </div>
                </div>

                <div className={styles.progressTrack}>
                  <div
                    className={`${styles.progressFill} ${
                      task.stage === 'completed'
                        ? styles.progressDone
                        : task.stage === 'failed'
                          ? styles.progressError
                          : ''
                    }`}
                    style={{ width: `${task.stage === 'completed' ? 100 : task.progress}%` }}
                  />
                </div>

                <div className={styles.statsRow}>
                  <span>
                    {task.stage === 'completed' ? (
                      <span className={styles.doneMessage}>
                        <CheckCircle2 size={13} /> {task.stageMessage}
                      </span>
                    ) : (
                      task.stageMessage
                    )}
                  </span>

                  <span>
                    {task.totalBytes > 0
                      ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
                      : task.downloadedBytes > 0
                        ? formatBytes(task.downloadedBytes)
                        : ''}
                    {task.speedBytesPerSec > 0 ? ` · ${formatSpeed(task.speedBytesPerSec)}` : ''}
                    {task.etaSeconds !== undefined ? ` · ETA ${formatEta(task.etaSeconds)}` : ''}
                  </span>
                </div>

                {logsExpanded && (
                  <div className={styles.logs}>
                    {task.attemptsLog.map((line, idx) => (
                      <div key={idx}>{line}</div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
