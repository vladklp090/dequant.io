/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Базовый URL API для кросс-доменной сборки (GitHub Pages → ПК через Funnel). */
  readonly VITE_API_BASE?: string
  readonly VITE_SITE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
