import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  // GitHub Pages serves project sites from https://<user>.github.io/<repo>/
  base: '/Dinkr/',
  plugins: [
    react(),
    VitePWA({
      // "prompt": a new version waits until the user approves it.
      // Nothing reloads or replaces itself automatically.
      registerType: 'prompt',
      injectRegister: null,
      manifest: {
        name: 'Dinkr',
        short_name: 'Dinkr',
        description: 'Pickleball dashboard and live session scoring',
        theme_color: '#101613',
        background_color: '#f4f3ec',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '.',
        scope: '.',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,jpeg,webp,woff2}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
})
