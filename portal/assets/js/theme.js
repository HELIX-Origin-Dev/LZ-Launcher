const THEME_KEY = 'helix_portal_theme_v1';

// Modes: 'dark' | 'light' | 'auto'. Auto follows the OS
// prefers-color-scheme (device mode) and is the default when
// nothing is saved; the header toggle cycles dark → light → auto.
const THEME_MODES = ['dark', 'light', 'auto'];
let currentMode = 'auto';

function systemTheme() {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function resolveTheme(mode) {
  return mode === 'auto' ? systemTheme() : mode === 'light' ? 'light' : 'dark';
}

/** The saved/current MODE ('dark' | 'light' | 'auto'), not the resolved theme. */
export function getActiveTheme() {
  // Guarded like the setter in applyTheme: blocked storage (private
  // mode, embedded WebViews) must never throw and abort bootstrap.
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (THEME_MODES.includes(saved)) return saved;
  } catch {
    // fall through to the auto default
  }
  return 'auto';
}

export function giscusThemeFor(theme) {
  // Custom HELIX themes (giscus base 'light' / 'dark_dimmed' + badge pill
  // and comment-badge overrides) hosted on this origin; giscus loads the
  // CSS URL inside its iframe and swaps it on setConfig theme changes.
  const resolved = resolveTheme(theme);
  const cssBase = new URL('/assets/css/', window.location.origin).href;
  return resolved === 'light'
    ? `${cssBase}giscus-light.css?v=20261214m`
    : `${cssBase}giscus-dark_dimmed.css?v=20261214m`;
}

export function syncGiscusTheme(theme) {
  const iframe = document.querySelector('iframe.giscus-frame');
  if (!iframe || !iframe.contentWindow) return;
  iframe.contentWindow.postMessage(
    {
      giscus: {
        setConfig: {
          theme: giscusThemeFor(theme),
        },
      },
    },
    'https://giscus.app'
  );
}

function modeLabel(mode) {
  return mode === 'dark' ? 'Dark' : mode === 'light' ? 'Light' : 'Auto (device)';
}

function nextMode(mode) {
  return mode === 'dark' ? 'light' : mode === 'light' ? 'auto' : 'dark';
}

export function applyTheme(mode) {
  currentMode = THEME_MODES.includes(mode) ? mode : 'auto';
  const resolved = resolveTheme(currentMode);
  document.documentElement.setAttribute('data-theme', resolved);
  try {
    localStorage.setItem(THEME_KEY, currentMode);
  } catch {
    // ignore
  }
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.setAttribute('aria-label', `Theme: ${modeLabel(currentMode)} — switch to ${modeLabel(nextMode(currentMode))}`);
    btn.title = `Theme: ${modeLabel(currentMode)} — switch to ${modeLabel(nextMode(currentMode))}`;
    btn.textContent = currentMode === 'dark' ? '☀' : currentMode === 'light' ? '☾' : '◐';
  }
  syncGiscusTheme(resolved);
  // Let theme-sensitive renderers (e.g. Mermaid diagrams) re-render.
  window.dispatchEvent(new CustomEvent('helix-theme-changed', { detail: { theme: resolved, mode: currentMode } }));
}

export function initThemeToggle() {
  const initial = getActiveTheme();
  applyTheme(initial);

  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => applyTheme(nextMode(currentMode)));
  }

  // In auto mode, follow OS light/dark changes live.
  const media = window.matchMedia?.('(prefers-color-scheme: light)');
  const onSystemChange = () => {
    if (currentMode === 'auto') applyTheme('auto');
  };
  if (media?.addEventListener) media.addEventListener('change', onSystemChange);
  else media?.addListener?.(onSystemChange);

  return initial;
}
