// Floating navigation menu: the single navigation path at every
// viewport width. The toggle in the sticky header opens a compact
// popover panel below it; links, outside clicks, and Escape close
// it. Returns a handle so other features (e.g. viewport rotation
// recovery) can close the menu programmatically.

export function initNavMenu() {
  const navToggle = document.getElementById('nav-toggle');
  const navMenu = document.getElementById('nav-menu');
  if (!navToggle || !navMenu) {
    return { close: () => {}, isOpen: () => false };
  }

  const setOpen = (open) => {
    navMenu.hidden = !open;
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
  };

  navToggle.addEventListener('click', () => setOpen(navMenu.hidden));
  navMenu
    .querySelectorAll('a')
    .forEach((a) => a.addEventListener('click', () => setOpen(false)));

  document.addEventListener('click', (e) => {
    if (
      !navMenu.hidden &&
      !navMenu.contains(e.target) &&
      !navToggle.contains(e.target)
    ) {
      setOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    // The release modal sits above the nav: when it is open, Escape
    // belongs to it (features/release-modal.js), not to this menu.
    const modalOpen = document.getElementById('release-modal')?.classList.contains('is-open');
    if (e.key === 'Escape' && !navMenu.hidden && !modalOpen) {
      setOpen(false);
      navToggle.focus();
    }
  });

  return {
    close: () => setOpen(false),
    isOpen: () => !navMenu.hidden,
  };
}
