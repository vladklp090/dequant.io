#!/usr/bin/env node
/**
 * Собирает каталог для выкладки на хостинг reg.ru (dequantlabs.ru):
 *   dist/ (статика + 510 preview + sitemap + OG)
 *   + api-proxy.php (PHP-прокси /api/* на Tailscale Funnel)
 *   + .htaccess (rewrite: /api → proxy, SPA-fallback, preview)
 *   + proxy-config.php (upstream/origin/secret/timeout; секрет берётся из .env)
 *
 * Запуск: node --disable-warning=ExperimentalWarning scripts/build-regru-bundle.mjs
 * Результат: .tmp/regru-upload/ (и zip рядом, если доступен tar).
 *
 * Секрет API_PROXY_SECRET должен быть в .env; он же должен совпадать с
 * API_PROXY_SECRET на ПК, где запущен сервер (start-local.cmd).
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(appRoot, 'dist')
const outDir = join(appRoot, '.tmp', 'regru-upload')
const proxyDir = join(appRoot, 'deploy', 'regru')

function readEnv(name, fallback = '') {
  const file = join(appRoot, '.env')
  if (!existsSync(file)) return fallback
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (match && match[1] === name) return match[2].trim().replace(/^['"]|['"]$/g, '')
  }
  return fallback
}

if (!existsSync(join(distDir, 'index.html'))) {
  console.error('dist/index.html не найден: сначала выполните npm run build')
  process.exit(1)
}
const secret = readEnv('API_PROXY_SECRET')
if (!secret) {
  console.error('API_PROXY_SECRET не задан в .env: PHP-прокси не будет доверять X-Forwarded-For')
  process.exit(1)
}
const upstream = readEnv('PROXY_UPSTREAM', 'https://vladi.tail2e855a.ts.net').replace(/\/+$/, '')
const origin = readEnv('VITE_SITE_URL', 'https://dequantlabs.ru').replace(/\/+$/, '')

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })
cpSync(distDir, outDir, { recursive: true })
for (const file of ['api-proxy.php', '.htaccess', 'cacert.pem']) {
  cpSync(join(proxyDir, file), join(outDir, file))
}
// proxy-config.php — без BOM: любой вывод до header() ломает ответы PHP.
const config = `<?php
// Сгенерировано scripts/build-regru-bundle.mjs. Не коммитится.
return [
    'upstream' => ${JSON.stringify(upstream)},
    'origin' => ${JSON.stringify(origin)},
    'secret' => ${JSON.stringify(secret)},
    'timeout' => 120,
    'cafile' => __DIR__ . '/cacert.pem',
];
`
writeFileSync(join(outDir, 'proxy-config.php'), config, 'utf8')

let files = 0
let bytes = 0
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else {
      files += 1
      bytes += statSync(full).size
    }
  }
}
walk(outDir)
console.log(`[regru] bundle: ${outDir}`)
console.log(`[regru] files: ${files}, ${(bytes / 1024 / 1024).toFixed(2)} МиБ`)
console.log(`[regru] upstream: ${upstream}; origin: ${origin}; secret: ${secret.length} символов`)
console.log('[regru] далее: загрузить содержимое .tmp/regru-upload/ в корень сайта на хостинге')
