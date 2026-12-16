import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RENDERER_ROOT = path.resolve(__dirname, 'src/renderer');

export default defineConfig({
  // The renderer is its own sub-project; Vite is rooted there so index.html,
  // main.tsx and public/ all sit together and only renderer code is bundled.
  root: RENDERER_ROOT,

  // Relative base so the built index.html loads over file:// in the packaged app.
  base: './',

  plugins: [react()],

  resolve: {
    alias: {
      '@': RENDERER_ROOT,
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },

  css: {
    preprocessorOptions: {
      scss: {
        // Token/mixin partials are importable as `_tokens` / `_mixins` from
        // any stylesheet without a relative path.
        loadPaths: [path.resolve(RENDERER_ROOT, 'styles')],
        api: 'modern-compiler',
      },
    },
  },

  server: {
    port: 5174,
    strictPort: true,
  },

  build: {
    // Emitted to the repo root, not inside src/renderer.
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        // Keep vendor code in its own chunk so app updates stay small.
        // Rolldown requires the function form of manualChunks.
        manualChunks(id) {
          if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
            return 'react';
          }
          return undefined;
        },
      },
    },
  },
});
