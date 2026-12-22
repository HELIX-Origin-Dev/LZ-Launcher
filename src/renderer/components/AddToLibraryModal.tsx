import { useEffect, useState } from 'react';
import { Bookmark, BookmarkCheck, Heart } from 'lucide-react';
import type { LibraryCollection, LibraryGame } from '../../shared/types';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import styles from './AddToLibraryModal.module.scss';

export interface AddToLibraryPayload {
  slug: string;
  title: string;
  developer: string;
  engine: string;
  coverUrl: string;
  version: string;
  tags: string[];
  platform?: string;
}

interface AddToLibraryModalProps {
  open: boolean;
  payload: AddToLibraryPayload;
  /** Current library entry for the slug, when known (installed or bookmarked). Omit to fetch on open. */
  entry?: LibraryGame | null;
  /** Custom favorite handling (detail page syncs LewdZone remote favorite here). */
  onFavoriteToggle?: (next: boolean) => Promise<void>;
  onClose: () => void;
}

/**
 * Add-to-Library picker (NH-reader-style bookmark flow, LZ collections):
 * one surface that creates/updates the library entry and its
 * organization — Favorite toggle plus collection memberships
 * (Playing / Backlog / Completed / custom). Replaces the standalone
 * Favorite button: favorite-ness lives here now. Saving with no
 * memberships and no favorite on a bookmark-only entry removes the
 * bookmark; installed entries are never removed from here.
 */
export function AddToLibraryModal({ open, payload, entry: entryProp, onFavoriteToggle, onClose }: AddToLibraryModalProps) {
  const [collections, setCollections] = useState<LibraryCollection[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [favorite, setFavorite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedEntry, setFetchedEntry] = useState<LibraryGame | null | undefined>(undefined);
  const entry = entryProp !== undefined ? entryProp : fetchedEntry;

  useEffect(() => {
    if (!open) return;
    setError(null);
    let cancelled = false;
    if (entryProp === undefined) {
      void window.desktop?.library
        .list()
        .then((games) => {
          if (cancelled) return;
          const found = games.find((g) => g.slug === payload.slug) || null;
          setFetchedEntry(found);
          setChecked(new Set(found?.collections || []));
          setFavorite(Boolean(found?.favorite));
        })
        .catch(() => {
          if (!cancelled) setFetchedEntry(null);
        });
    } else {
      setChecked(new Set(entryProp?.collections || []));
      setFavorite(Boolean(entryProp?.favorite));
    }
    void window.desktop?.library
      .listCollections()
      .then(setCollections)
      .catch(() => setCollections([]));
    return () => {
      cancelled = true;
    };
  }, [open, entryProp, payload.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const isBookmarked = Boolean(entry && !entry.executablePath);
  const isInstalled = Boolean(entry?.executablePath);

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      let current: LibraryGame | null = entry || null;
      if (!current) {
        current = (await window.desktop?.library.addToLibrary(payload, [...checked])) ?? null;
      } else if (isBookmarked && checked.size === 0 && !favorite) {
        await window.desktop?.library.removeFromLibrary(payload.slug);
        onClose();
        return;
      } else {
        await window.desktop?.library.setGameCollections(payload.slug, [...checked]);
      }
      if (current && Boolean(current.favorite) !== favorite) {
        if (onFavoriteToggle) {
          await onFavoriteToggle(favorite);
        } else {
          await window.desktop?.library.toggleFavorite(payload.slug);
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeBookmark = async () => {
    setBusy(true);
    setError(null);
    try {
      await window.desktop?.library.removeFromLibrary(payload.slug);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title={entry ? payload.title : `Add to Library — ${payload.title}`} onClose={onClose}>
      <div className={styles.body}>
        <p className={styles.hint}>
          {isInstalled
            ? 'This game is installed. Choose its collections and favorite state.'
            : isBookmarked
              ? 'Bookmarked in your library. Pick collections, or remove the bookmark.'
              : 'Bookmark this game in your library without downloading yet. Uncheck everything to remove the bookmark.'}
        </p>

        <label className={styles.row}>
          <input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />
          <Heart size={14} fill={favorite ? 'var(--color-accent)' : 'none'} />
          <span>Favorite</span>
        </label>

        {collections.map((col) => (
          <label key={col.id} className={styles.row}>
            <input type="checkbox" checked={checked.has(col.id)} onChange={() => toggle(col.id)} />
            <span className={styles.dot} style={{ background: col.color }} />
            <span>{col.name}</span>
          </label>
        ))}
        {collections.length === 0 && <p className={styles.hint}>No collections yet — create them in the Library.</p>}

        {error && (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}

        <div className={styles.footer}>
          {isBookmarked && (
            <Button variant="danger" size="sm" onClick={() => void removeBookmark()} disabled={busy}>
              <Bookmark size={13} /> Remove Bookmark
            </Button>
          )}
          <span className={styles.spacer} />
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={() => void save()} disabled={busy}>
            <BookmarkCheck size={13} /> {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
