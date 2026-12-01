import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['rede-icon.svg', 'apple-touch-icon.png', 'push-handler.js'],
      manifest: {
        name: 'Rede — combinados claros',
        short_name: 'Rede',
        description: 'Saiba o que vocês combinaram, quem confirmou e o que mudou.',
        theme_color: '#f6f2ec',
        background_color: '#f6f2ec',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/rede-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/rede-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/rede-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['/push-handler.js'],
        navigateFallback: 'index.html',
        runtimeCaching: [],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    css: true,
  },
})
