import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  root: 'public',
  publicDir: false,
  build: {
    outDir: '../dist',
    emptyOutDir: true
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      strategies: 'injectManifest',
      srcDir: '../src',
      filename: 'sw.ts',
      injectManifest: {
        injectionPoint: undefined
      },
      manifest: {
        name: 'Comedy Cellar Lineup',
        short_name: 'Comedy Cellar',
        description: 'Real-time Comedy Cellar lineup information and show schedules',
        start_url: '/',
        display: 'standalone',
        background_color: '#1a1a1a',
        theme_color: '#ff6b35',
        orientation: 'portrait-primary',
        scope: '/',
        lang: 'en-US',
        categories: ['entertainment', 'lifestyle'],
        icons: [
          { src: '/icon-72x72.png', sizes: '72x72', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-96x96.png', sizes: '96x96', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-128x128.png', sizes: '128x128', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-144x144.png', sizes: '144x144', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-152x152.png', sizes: '152x152', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-384x384.png', sizes: '384x384', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ],
        screenshots: [
          { src: '/screenshot-mobile.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow' },
          { src: '/screenshot-desktop.png', sizes: '1280x720', type: 'image/png', form_factor: 'wide' }
        ],
        shortcuts: [
          {
            name: "Tonight's Shows",
            short_name: 'Tonight',
            description: "View tonight's comedy shows",
            url: '/?filter=tonight',
            icons: [{ src: '/icon-96x96.png', sizes: '96x96' }]
          },
          {
            name: 'This Weekend',
            short_name: 'Weekend',
            description: 'View weekend shows',
            url: '/?filter=weekend',
            icons: [{ src: '/icon-96x96.png', sizes: '96x96' }]
          }
        ],
        related_applications: [],
        prefer_related_applications: false,
        edge_side_panel: {
          preferred_width: 400
        },
        launch_handler: {
          client_mode: 'navigate-existing'
        }
      }
    })
  ]
});
