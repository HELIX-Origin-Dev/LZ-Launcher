// Mermaid diagrams: fenced ```mermaid blocks render as
// <pre><code class="language-mermaid"> at build time; this feature
// lazily loads the vendored UMD bundle (2.7MB — only fetched when a
// page actually contains a diagram) and renders them to SVG.
// Re-renders on theme change (theme.js dispatches
// 'helix-theme-changed') by rebuilding each diagram from its source.

let initPromise = null;

export function initMermaid() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const blocks = [...document.querySelectorAll('code.language-mermaid')];
    if (!blocks.length) return;

    // Wrap each diagram in a slot that remembers its source so a
    // theme switch can rebuild the <pre><code> node from scratch.
    const slots = blocks.map((code) => {
      const pre = code.closest('pre') || code;
      const slot = document.createElement('div');
      slot.className = 'mermaid-slot';
      slot._mermaidSource = code.textContent;
      pre.replaceWith(slot);
      slot.appendChild(pre);
      return slot;
    });

    // The vendored build is UMD: it crashes when imported as an ES
    // module (top-level `this` is undefined), so load it as a classic
    // script and read the global. Cache-bust with this module's own
    // ?v= (added by the build's import versioning) when present.
    const scriptUrl = new URL('../vendor/mermaid.min.js', import.meta.url);
    const moduleVersion = new URL(import.meta.url).searchParams.get('v');
    if (moduleVersion) scriptUrl.searchParams.set('v', moduleVersion);
    let mermaid;
    try {
      mermaid = await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = scriptUrl.href;
        script.onload = () => resolve(window.mermaid);
        script.onerror = () => reject(new Error('mermaid script failed to load'));
        document.head.appendChild(script);
      });
    } catch {
      return; // offline/blocked: diagrams stay as highlighted code
    }
    if (!mermaid?.initialize || !mermaid?.run) return;

    const renderAll = async () => {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: dark ? 'dark' : 'default',
      });
      for (const slot of slots) {
        const code = document.createElement('code');
        code.className = 'language-mermaid';
        code.textContent = slot._mermaidSource;
        const pre = document.createElement('pre');
        pre.appendChild(code);
        slot.replaceChildren(pre);
      }
      await mermaid.run({ querySelector: '.mermaid-slot code.language-mermaid' });
    };

    await renderAll().catch(() => undefined);
    window.addEventListener('helix-theme-changed', () => {
      void renderAll().catch(() => undefined);
    });
  })();
  return initPromise;
}
