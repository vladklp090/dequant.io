import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv, type Plugin } from "vite"
import { VitePWA } from 'vite-plugin-pwa'
import { inspectAttr } from 'kimi-plugin-inspect-react'

function linkPreviewPlugin(siteUrl: string): Plugin {
  return {
    name: 'dequant-link-preview',
    transformIndexHtml(html) {
      return html.replace(/__SITE_URL__/g, siteUrl)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const siteUrl = (env.VITE_SITE_URL || env.SITE_URL || process.env.VITE_SITE_URL || 'https://dequant.io').replace(/\/+$/, '')

  return {
  base: './',
  plugins: [
    linkPreviewPlugin(siteUrl),
    inspectAttr(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'dequant.io — подбор и сравнение нейросетей',
        short_name: 'dequant.io',
        description: 'Подберите нейросеть под свою задачу, сравните модели и узнайте, какие из них можно запустить на вашем компьютере.',
        lang: 'ru',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#0c241f',
        theme_color: '#0c241f',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,jpg,svg,ttf,json,webmanifest}'],
        globIgnores: ['data/online-models.json'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: null,
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [{
          urlPattern: ({ request }) => request.mode === 'navigate',
          handler: 'NetworkFirst',
          options: { cacheName: 'aitbc-pages', networkTimeoutSeconds: 4 },
        }],
      },
    }),
  ],
  // В режиме разработки API обслуживает локальный сервер (npm run server, порт 3030).
  server: { port: 3000, proxy: { '/api': { target: 'http://127.0.0.1:3030', changeOrigin: false } } },
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  }
})
