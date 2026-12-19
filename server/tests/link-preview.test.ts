import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const TITLE = 'dequantLabs — подбор и сравнение нейросетей'
const DESCRIPTION = 'Подберите нейросеть под свою задачу, сравните модели и узнайте, какие из них можно запустить на вашем компьютере'

function attr(html: string, pattern: RegExp): string | null {
  const match = html.match(pattern)
  return match ? match[1] : null
}

test('index.html: title, description, canonical, Open Graph и Twitter Card без JavaScript', () => {
  const html = readFileSync('index.html', 'utf8')
  assert.equal(attr(html, /<title>([^<]+)<\/title>/), TITLE)
  assert.equal(attr(html, /<meta name="description" content="([^"]+)"/), DESCRIPTION)

  assert.equal(attr(html, /<link rel="canonical" href="([^"]+)"/), '__SITE_URL__/')
  assert.equal(attr(html, /<meta property="og:type" content="([^"]+)"/), 'website')
  assert.equal(attr(html, /<meta property="og:locale" content="([^"]+)"/), 'ru_RU')
  assert.equal(attr(html, /<meta property="og:site_name" content="([^"]+)"/), 'dequantLabs')
  assert.equal(attr(html, /<meta property="og:title" content="([^"]+)"/), TITLE)
  assert.equal(attr(html, /<meta property="og:description" content="([^"]+)"/), DESCRIPTION)
  assert.equal(attr(html, /<meta property="og:url" content="([^"]+)"/), '__SITE_URL__/')
  assert.equal(attr(html, /<meta property="og:image" content="([^"]+)"/), '__SITE_URL__/og-cover.png')
  assert.equal(attr(html, /<meta property="og:image:width" content="([^"]+)"/), '1200')
  assert.equal(attr(html, /<meta property="og:image:height" content="([^"]+)"/), '630')
  assert.ok(attr(html, /<meta property="og:image:alt" content="([^"]+)"/)?.includes('dequantLabs'))

  assert.equal(attr(html, /<meta name="twitter:card" content="([^"]+)"/), 'summary_large_image')
  assert.equal(attr(html, /<meta name="twitter:title" content="([^"]+)"/), TITLE)
  assert.equal(attr(html, /<meta name="twitter:description" content="([^"]+)"/), DESCRIPTION)
  assert.equal(attr(html, /<meta name="twitter:image" content="([^"]+)"/), '__SITE_URL__/og-cover.png')
  assert.ok(attr(html, /<meta name="twitter:image:alt" content="([^"]+)"/))
})

test('превью: абсолютные URL подставляются из VITE_SITE_URL, туннели не зашиты', () => {
  const html = readFileSync('index.html', 'utf8')
  assert.ok(html.includes('__SITE_URL__'), 'в исходнике используется плейсхолдер, который заменяет плагин сборки')
  assert.doesNotMatch(html, /https?:\/\/(?:localhost|127\.0\.0\.1|.*trycloudflare|.*ngrok|.*loca\.lt)/i)
  assert.equal(html.match(/__SITE_URL__/g)?.length, 4, 'canonical, og:url, og:image, twitter:image')
  const envExample = readFileSync('.env.example', 'utf8')
  assert.match(envExample, /^VITE_SITE_URL=https:\/\/dequantlabs\.ru$/m)
  const config = readFileSync('vite.config.ts', 'utf8')
  assert.ok(config.includes('dequant-link-preview'), 'плагин подстановки базового URL')
  assert.ok(config.includes('https://dequantlabs.ru'), 'значение по умолчанию — постоянный домен')
  assert.ok(config.includes("env.VITE_SITE_URL"), 'домен берётся из конфигурации')
})

test('og-cover.png: фирменное изображение 1200 × 630', () => {
  const file = 'public/og-cover.png'
  assert.ok(existsSync(file), 'файл public/og-cover.png существует')
  const buffer = readFileSync(file)
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG-подпись')
  // IHDR: ширина и высота — big-endian uint32 по смещениям 16 и 20.
  assert.equal(buffer.readUInt32BE(16), 1200)
  assert.equal(buffer.readUInt32BE(20), 630)
})

test('собранный dist/index.html (если есть) не содержит плейсхолдеров', () => {
  if (!existsSync('dist/index.html')) return
  const html = readFileSync('dist/index.html', 'utf8')
  assert.equal(html.includes('__SITE_URL__'), false, 'после сборки __SITE_URL__ заменён')
  assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+\/og-cover\.png"/)
})
