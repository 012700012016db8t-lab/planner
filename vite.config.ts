import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Planner is a static SPA: it will be deployed to Firebase Hosting and talks to
// Firebase directly from the browser, so there is no application server here.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'es2020',
    minify: false,
    cssMinify: false,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // 単一 HTML 配布用。React / Firebase / アプリ本体を1本の JS に統合します。
        inlineDynamicImports: true,
      },
    },
  },
});
