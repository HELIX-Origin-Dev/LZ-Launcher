import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

// Tauri expects a fixed dev port and serves the production build from dist/.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  css: {
    preprocessorOptions: {
      scss: {
        loadPaths: [path.resolve(process.cwd(), 'src/renderer/styles')],
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
});
