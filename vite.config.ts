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
  const siteUrl = (env.VITE_SITE_URL || env.SITE_URL || process.env.VITE_SITE_URL || 'https://dequantlabs.ru').replace(/\/+$/, '')

  return {
  base: './',
  plugins: [
    linkPreviewPlugin(siteUrl),
    inspectAttr(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // В precache попадают только код/разметка/манифест, иконки и каталог
      // редакционных моделей. Тяжёлые картинки статей, логотипы и шрифты
      // (≈4 МиБ) не precache'ятся — они кэшируются в runtimeCache по мере
      // использования, чтобы первый заход не скачивал их все сразу.
      includeAssets: ['favicon.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'data/models.json'],
      manifest: {
        name: 'dequantLabs — подбор и сравнение нейросетей',
        short_name: 'dequantLabs',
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
        globPatterns: ['**/*.{js,css,html}'],
        globIgnores: ['data/online-models.json'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: null,
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: { cacheName: 'aitbc-pages', networkTimeoutSeconds: 4 },
          },
          {
            // Шрифты (ttf/woff/woff2): скачали один раз — дальше из кэша.
            urlPattern: /\/fonts\/[^/]+\.(?:ttf|woff2?)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'aitbc-fonts',
              expiration: { maxEntries: 12, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Изображения статей, логотипы и обложка: отдаём из кэша и
            // обновляем в фоне; в precache не входят.
            urlPattern: /\.(?:png|jpe?g|webp|avif|gif|svg|ico)$/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'aitbc-images',
              expiration: { maxEntries: 80, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  // В режиме разработки API обслуживает локальный сервер (npm run server, порт 3030).
  server: {
    port: 3000,
    proxy: { '/api': { target: 'http://127.0.0.1:3030', changeOrigin: false } },
    // Тесты Node создают временные каталоги в server/tests и .tmp; их EBUSY
    // ронял dev-watcher. Наблюдаем только за исходниками/ассетами.
    watch: { ignored: ['**/server/tests/**', '**/.tmp/**', '**/dist/**', '**/scripts/e2e/artifacts/**', '**/*.tmpdir/**', '**/*.tmp'] },
  },
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  }
})
