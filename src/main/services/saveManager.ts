/**
 * Save management is a deferred rebuild section (approved scope).
 * These two entry points are the seams the download manager's
 * in-place update path calls today; until the save manager section
 * lands they are honest no-ops: no backup is claimed, and no save
 * directories are stashed (extraction simply overwrites in place,
 * exactly as a fresh install would).
 */
import type { SaveBackupSnapshot } from '../../shared/types';

export async function backupGameSaves(
  _slug: string,
  _label = 'Manual Backup'
): Promise<{ ok: boolean; snapshot?: SaveBackupSnapshot; error?: string }> {
  return { ok: false, error: 'Save backups are not available yet in this build.' };
}

export async function stashLocalSavesForInPlaceUpdate(
  _installDir: string
): Promise<() => Promise<void>> {
  return async () => undefined;
}
