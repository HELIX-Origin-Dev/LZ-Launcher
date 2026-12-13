// Viewport / rotation recovery.
//
// Some mobile engines fire orientationchange before the layout
// viewport catches up, leaving the wider landscape layout (and its
// card sizes) stuck after rotating back to portrait. On rotation
// (or a genuine width change) we invoke any registered handlers
// (e.g. closing the floating nav menu, whose anchor changed size)
// and then force a reflow once the rotation settles so media
// queries re-evaluate at the correct width. Height-only resizes
// (mobile URL-bar show/hide while scrolling) are ignored so an
// open menu doesn't collapse mid-use. The CSS side of the fix
// (overflow clipping, min-width:0 grid/flex items, wrapping long
// tokens) lives in _sass/base.css and _sass/components.css and
// keeps the layout viewport itself from staying wide.

export function initViewportRecovery(onViewportChange) {
  let settleTimer = null;
  let lastWidth = window.innerWidth;

  const handle = () => {
    onViewportChange?.();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      void document.documentElement.offsetWidth;
    }, 120);
  };

  window.addEventListener('orientationchange', handle);
  window.addEventListener('resize', () => {
    // Debounce burst resizes (drag-resizing a desktop window) and
    // ignore height-only changes (mobile URL bar).
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (window.innerWidth !== lastWidth) {
        lastWidth = window.innerWidth;
        handle();
      }
    }, 150);
  });
}
