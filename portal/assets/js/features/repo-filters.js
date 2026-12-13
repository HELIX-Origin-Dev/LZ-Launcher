import { renderRepoGrid } from '../render.js';

// Repository grid filtering: search query, category select, and
// sort select, plus the "/" keyboard shortcut that focuses search.
// Owns the filter state; the host supplies the current repo list
// and the release-modal opener used by grid buttons.

export function createRepoFilters({ getRepos, onOpenReleaseModal }) {
  const filterState = {
    query: '',
    category: 'all',
    sort: 'featured',
  };

  let lastCategorySignature = null;

  function populateCategories(repos) {
    const sel = document.getElementById('category-filter');
    if (!sel) return;
    const current = sel.value || 'all';
    const categories = Array.from(new Set(repos.map((r) => r.category).filter(Boolean))).sort();

    // Skip the rebuild when the category set is unchanged: rebuilding
    // <option>s collapses an open/focused select mid-interaction on
    // every live refresh (populateCategories runs on each renderAll).
    const signature = categories.join('|');
    if (signature === lastCategorySignature) return;
    lastCategorySignature = signature;

    sel.textContent = '';
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'All Categories';
    sel.appendChild(allOpt);

    for (const c of categories) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      sel.appendChild(opt);
    }
    sel.value = categories.includes(current) ? current : 'all';
    // Keep filter state in sync with the select: if the previously
    // selected category vanished, the grid must not stay filtered
    // to a non-existent category while the UI says "All Categories".
    filterState.category = sel.value;
  }

  function getFilteredRepos() {
    const q = filterState.query.trim().toLowerCase();
    let list = [...(getRepos() || [])];

    if (filterState.category !== 'all') {
      list = list.filter((r) => r.category === filterState.category);
    }

    if (q) {
      list = list.filter((r) => {
        const hay = [
          r.name,
          r.displayName,
          r.description,
          r.category,
          r.language,
          ...(r.topics || []),
          ...(r.platforms || []),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    if (filterState.sort === 'updated') {
      list.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
    } else if (filterState.sort === 'stars') {
      list.sort((a, b) => (b.stars || 0) - (a.stars || 0));
    } else if (filterState.sort === 'name') {
      list.sort((a, b) => (a.displayName || a.name || '').localeCompare(b.displayName || b.name || ''));
    } else {
      list.sort((a, b) => {
        if (a.featured !== b.featured) return a.featured ? -1 : 1;
        return (b.stars || 0) - (a.stars || 0);
      });
    }

    return list;
  }

  function renderFiltered() {
    const list = getFilteredRepos();
    renderRepoGrid(list, onOpenReleaseModal);
    // Screen-reader summary for the replaced grid (the grid itself
    // intentionally carries no aria-live — wholesale replacement of
    // dozens of cards would be announced on every keystroke).
    const count = document.getElementById('repo-result-count');
    if (count) {
      count.textContent = `${list.length} ${list.length === 1 ? 'repository' : 'repositories'} shown`;
    }
  }

  function init() {
    const searchInput = document.getElementById('repo-search');
    const categoryFilter = document.getElementById('category-filter');
    const sortSelect = document.getElementById('repo-sort');

    searchInput?.addEventListener('input', (e) => {
      filterState.query = e.target.value || '';
      renderFiltered();
    });

    categoryFilter?.addEventListener('change', (e) => {
      filterState.category = e.target.value || 'all';
      renderFiltered();
    });

    sortSelect?.addEventListener('change', (e) => {
      filterState.sort = e.target.value || 'featured';
      renderFiltered();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || !searchInput || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      // Never steal focus from behind the open release modal.
      if (document.getElementById('release-modal')?.classList.contains('is-open')) return;
      e.preventDefault();
      searchInput.focus();
    });
  }

  return { init, populateCategories, getFilteredRepos, renderFiltered };
}
