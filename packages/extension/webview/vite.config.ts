import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  root: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    cssCodeSplit: true,
    manifest: 'manifest.json',
    rollupOptions: {
      input: {
        chat: path.resolve(__dirname, 'index-chat.html'),
        marketplace: path.resolve(__dirname, 'index-marketplace.html'),
        dashboard: path.resolve(__dirname, 'index-dashboard.html'),
      },
      output: {
        // Tek bir entry icine react/dom dahil her seyi bundle et,
        // boylece chat.js / marketplace.js ayri ayri eksiksiz olur.
        manualChunks: undefined,
        inlineDynamicImports: false,
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: (info) => {
          // CSS asset'leri entry name'e gore yeniden adlandir
          if (info.name?.endsWith('.css')) {
            return 'assets/[name].[ext]';
          }
          return 'assets/[name].[ext]';
        },
      },
    },
  },
  server: {
    port: 5173,
  },
});
