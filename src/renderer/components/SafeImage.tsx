import { useState, type ReactNode } from 'react';

/** 1×1 transparent GIF: final-failure swap so no surface ever renders the
 *  browser's broken-image glyph (container backgrounds carry the visual). */
export const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

interface SafeImageProps {
  src?: string | null;
  alt?: string;
  className?: string;
  /** Rendered when `src` is empty or fails to load. When omitted, a
   *  transparent pixel keeps the layout box without a broken glyph. */
  fallback?: ReactNode;
  loading?: 'lazy' | 'eager';
  /** Opt into the global SFW blur rule (`[data-sfw='true'] img[data-thumb]`). */
  thumb?: boolean;
}

/**
 * Shared image handler (org pattern): every remote thumbnail/art surface
 * renders through this so load failures degrade to the caller's fallback
 * (or a transparent pixel) instead of a broken-image glyph. Failure state
 * resets when `src` changes — hover-cycling covers must not stay stuck on
 * the fallback after one failed frame.
 */
function sanitizeImageSrc(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('data:image/') ||
    lower.startsWith('blob:') ||
    lower.startsWith('asset:') ||
    lower.startsWith('tauri:') ||
    lower.startsWith('/') ||
    lower.startsWith('./') ||
    lower.startsWith('../')
  ) {
    return trimmed;
  }
  return null;
}

export function SafeImage({ src, alt = '', className, fallback, loading, thumb = false }: SafeImageProps) {
  const safeSrc = sanitizeImageSrc(src);
  const [failed, setFailed] = useState(false);
  const [seenSrc, setSeenSrc] = useState(safeSrc);
  if (safeSrc !== seenSrc) {
    setSeenSrc(safeSrc);
    setFailed(false);
  }

  if (!safeSrc || failed) {
    if (fallback !== undefined && fallback !== null) return <>{fallback}</>;
    return (
      <img
        src={TRANSPARENT_PIXEL}
        alt=""
        aria-hidden="true"
        className={className}
        loading={loading}
        {...(thumb ? { 'data-thumb': '' } : {})}
      />
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      className={className}
      loading={loading}
      onError={() => setFailed(true)}
      {...(thumb ? { 'data-thumb': '' } : {})}
    />
  );
}
