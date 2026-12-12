/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const SERVER = process.env.SAHA_SERVER_URL ?? 'http://127.0.0.1:8000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'SAHA — accessible learning',
        short_name: 'SAHA',
        description: 'Offline-first accessible learning for Indian schools.',
        theme_color: '#0A7F6F',
        background_color: '#F8F6F1',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/ws\//, /^\/files\//],
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        // Chapter data lives in IndexedDB (see lib/offline); files keep a copy once downloaded.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/files/'),
            handler: 'CacheFirst',
            options: { cacheName: 'saha-files', expiration: { maxEntries: 50 } },
          },
        ],
      },
    }),
  ],
  server: {
    host: true,
    proxy: {
      '/api': SERVER,
      '/files': SERVER,
      '/ws': { target: SERVER.replace(/^http/, 'ws'), ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    server: {
      deps: {
        inline: ['@material/material-color-utilities'],
      },
    },
    // Route tests render the whole app and run axe; allow for a busy machine.
    testTimeout: 15_000,
  },
});
