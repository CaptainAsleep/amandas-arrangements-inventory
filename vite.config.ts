import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/',
  plugins: [
    react(),
    VitePWA({
      // Prompt, not autoUpdate: a deploy shows a Refresh button (src/components/UpdateToast.tsx)
      // instead of reloading the page under Amanda mid-receipt.
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'favicon-32.png', 'apple-touch-icon.png'],
      manifest: {
        name: "Amanda's Arrangements · Inventory",
        short_name: 'Inventory',
        description: 'Collection inventory for Amanda’s Arrangements',
        start_url: '/',
        display: 'standalone',
        background_color: '#FCF9F1',
        theme_color: '#F8F3E6',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,png,webp,ico,svg,woff2}'],
        globIgnores: ['**/404.html'],
      },
    }),
  ],
});
