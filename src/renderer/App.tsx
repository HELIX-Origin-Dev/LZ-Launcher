import { useEffect, useState } from 'react';
import type { AppInfo } from '../shared/types';
import styles from './App.module.scss';

/**
 * Foundation shell (Phase 1). The real storefront UI — dashboard,
 * catalog, game detail, library, downloads, settings — lands in
 * Phase 3 on this frame/window-controls/IPC skeleton.
 */
export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.desktop?.app.getInfo().then((value) => {
      if (!cancelled) setInfo(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const customControls = info?.windowControls === 'custom';

  return (
    <div className={styles.shell}>
      <header className={styles.titlebar}>
        <div className={styles.brand}>LZ Launcher</div>
        {customControls && (
          <div className={styles.captionControls}>
            <button type="button" className={styles.captionButton} aria-label="Minimize"
              onClick={() => void window.desktop?.window.minimize()}>─</button>
            <button type="button" className={styles.captionButton} aria-label="Maximize"
              onClick={() => void window.desktop?.window.maximize()}>☐</button>
            <button type="button" className={styles.captionButton} aria-label="Close"
              onClick={() => void window.desktop?.window.close()}>✕</button>
          </div>
        )}
      </header>
      <main className={styles.main}>
        <h1 className={styles.heading}>LZ Launcher</h1>
        <p className={styles.subtext}>
          Clean desktop game storefront, multi-host download manager, and
          game library launcher for LewdZone. Foundation build — catalog,
          downloads, and library arrive in the next phases.
        </p>
        {info && (
          <p className={styles.meta}>
            {info.name} v{info.version} · Electron {info.electron} · {info.platform}
            {info.isPackaged ? ' · packaged' : ' · dev'}
          </p>
        )}
      </main>
    </div>
  );
}
