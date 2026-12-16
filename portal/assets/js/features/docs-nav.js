// Docs sidebar drawer (narrower layouts): the docs layout keeps a
// proper sticky sidebar at desktop widths; at <=980px the sidebar
// becomes a slide-in drawer opened by the left-edge tab hamburger
// button in docs.html. Backdrop clicks, sidebar links, and Escape close it;
// widening past the drawer breakpoint (rotation/resize) also closes.
export function initDocsNav() {
  const toggle = document.querySelector('.docs-sidebar-toggle');
  const sidebar = document.getElementById('docs-sidebar');
  if (!toggle || !sidebar) return;

  const backdrop = document.querySelector('.docs-sidebar-backdrop');

  function setOpen(open) {
    document.body.classList.toggle('docs-nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close documentation menu' : 'Open documentation menu');
    if (open) {
      sidebar.querySelector('.docs-nav-link')?.focus({ preventScroll: true });
    }
  }

  const isOpen = () => document.body.classList.contains('docs-nav-open');

  toggle.addEventListener('click', () => setOpen(!isOpen()));
  backdrop?.addEventListener('click', () => setOpen(false));
  sidebar.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setOpen(false)));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) {
      setOpen(false);
      toggle.focus();
    }
  });

  const desktop = window.matchMedia('(min-width: 981px)');
  const onDesktop = (e) => {
    if (e.matches) setOpen(false);
  };
  if (desktop.addEventListener) desktop.addEventListener('change', onDesktop);
  else desktop.addListener?.(onDesktop);
}
