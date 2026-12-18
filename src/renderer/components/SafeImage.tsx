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
export function SafeImage({ src, alt = '', className, fallback, loading, thumb = false }: SafeImageProps) {
  const [failed, setFailed] = useState(false);
  const [seenSrc, setSeenSrc] = useState(src);
  if (src !== seenSrc) {
    setSeenSrc(src);
    setFailed(false);
  }

  if (!src || failed) {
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
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      onError={() => setFailed(true)}
      {...(thumb ? { 'data-thumb': '' } : {})}
    />
  );
}
