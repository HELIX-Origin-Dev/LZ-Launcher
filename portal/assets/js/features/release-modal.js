import { closeReleaseModal } from '../render.js';

// Release-notes modal wiring: close button, backdrop click, Escape,
// and a Tab trap while open. Opening (with focus move + background
// inerting + trigger tracking) lives in render.js openReleaseModal.
// Escape layering: this dialog is above the nav menu — Escape when
// only the nav is open is handled (and skipped here) by nav-menu.js.
export function initReleaseModal() {
  const modalClose = document.getElementById('release-modal-close');
  const modalBackdrop = document.getElementById('release-modal');
  if (!modalBackdrop) return;

  modalClose?.addEventListener('click', closeReleaseModal);
  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeReleaseModal();
  });

  document.addEventListener('keydown', (e) => {
    if (!modalBackdrop.classList.contains('is-open')) return;
    if (e.key === 'Escape') {
      closeReleaseModal();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusable = [...modalBackdrop.querySelectorAll('a[href], button:not([disabled])')].filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}
