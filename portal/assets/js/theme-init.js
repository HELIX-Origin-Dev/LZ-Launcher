// Blocking theme init (loaded in <head> before the stylesheets):
// applies the saved theme to <html data-theme> before first paint
// so light-theme users never flash dark. Modes: 'dark' | 'light' |
// 'auto' (auto = follow OS prefers-color-scheme, resolved here to
// the concrete dark/light the CSS needs; the default when nothing
// is saved). Classic script on purpose (no module/defer), and
// external so the CSP script-src 'self' allows it without
// 'unsafe-inline'. Keep the storage key in sync with theme.js.
(function () {
  try {
    var saved = localStorage.getItem('helix_portal_theme_v1');
    var system = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    var resolved = saved === 'dark' || saved === 'light' ? saved : system;
    document.documentElement.setAttribute('data-theme', resolved);
  } catch (e) {
    // Storage blocked (private mode/WebView): keep the dark default.
  }
})();
