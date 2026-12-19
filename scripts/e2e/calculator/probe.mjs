#!/usr/bin/env node
// Браузерная проверка страницы /calculator (dequantLabs, §5):
//  - статическая раздача без API → fallback на локальный расчёт;
//  - реальный server/index.ts → расчёт через API;
//  - состояния: успех, «Недостаточно данных», нехватка памяти, выгрузка в RAM;
//  - 360 / 768 / 1440 px, обе темы, горизонтальный overflow, фокус-состояния.
//
// Запуск из app/:  node scripts/e2e/calculator/probe.mjs
// Требует собранный dist в .tmp/calc-dist (npx vite build --outDir .tmp/calc-dist --emptyOutDir)
// или CALC_DIST=<path>. Chrome ищется в CHROME_PATH / стандартном пути.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startStaticServer } from '../lib/server.mjs'
import { Cdp, getFreePort, killChrome, launchChrome, sleep } from '../lib/cdp.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appRoot = resolve(here, '../../..')
const artifactsDir = join(here, 'artifacts')
const distDir = process.env.CALC_DIST ? resolve(process.env.CALC_DIST) : join(appRoot, '.tmp', 'calc-dist')
mkdirSync(artifactsDir, { recursive: true })

const failures = []
function check(condition, message) {
  if (condition) console.log(`  ok   ${message}`)
  else {
    failures.push(message)
    console.log(`  FAIL ${message}`)
  }
}

async function withChrome(label, baseUrl, run) {
  const port = await getFreePort()
  const profileDir = join(appRoot, '.tmp', `calc-probe-${label}-${Date.now()}`)
  const chrome = await launchChrome({ port, profileDir })
  let page
  try {
    page = await Cdp.connect({ port, artifactsDir, baseUrl, label: `calc-${label}` })
    await page.init()
    await run(page)
  } finally {
    try { await page?.close() } catch { /* ignore */ }
    killChrome(chrome)
  }
}

async function overflow(page) {
  return await page.evaluate(`(() => {
    const doc = document.documentElement
    const offenders = []
    for (const el of document.querySelectorAll('.calculator-page *')) {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.right > window.innerWidth + 1) offenders.push((el.className || el.tagName).toString().slice(0, 60) + ':' + Math.round(rect.right))
    }
    return { innerWidth: window.innerWidth, scrollWidth: doc.scrollWidth, bodyScrollWidth: document.body.scrollWidth, offenders: offenders.slice(0, 8) }
  })()`)
}

async function shot(page, name) {
  await page.evaluate('window.scrollTo(0, 0)')
  await sleep(150)
  return page.screenshot(name, { fullPage: true })
}

async function checkLayout(page, label) {
  const info = await overflow(page)
  check(info.scrollWidth <= info.innerWidth + 1, `${label}: нет горизонтального overflow (scrollWidth ${info.scrollWidth} <= ${info.innerWidth})`)
  if (info.offenders.length > 0) console.log('       offenders:', info.offenders.join(' | '))
  return info
}

async function submitAndWait(page, verdictClass) {
  await page.click('.calc-submit')
  await page.waitFor(`document.querySelector('.calc-result${verdictClass ? `.calc-verdict--${verdictClass}` : ''}')`, { label: `результат ${verdictClass ?? ''}` })
  await sleep(120)
}

const DIST_OK = existsSync(join(distDir, 'index.html'))
if (!DIST_OK) {
  console.error(`dist не найден: ${join(distDir, 'index.html')}. Соберите: npx vite build --outDir .tmp/calc-dist --emptyOutDir`)
  process.exit(2)
}

/* ── Фаза 1. Статическая раздача: API нет → fallback в браузере ─────────── */

console.log('\n== Статическая раздача (API недоступен, fallback) ==')
const staticServer = await startStaticServer({ distDir })
try {
  await withChrome('static-winter', staticServer.url, async page => {
    await page.open('/calculator', { theme: 'winter', viewport: { width: 1440, height: 900 }, waitFor: "document.querySelector('.calculator-page')" })
    await page.waitFor("document.querySelector('.calc-server-chip--offline')", { label: 'чип «API недоступен»' })

    const labels = await page.evaluate(`Array.from(document.querySelectorAll('.calc-form label')).map(el => el.textContent.trim())`)
    for (const expected of ['Модель и точный вариант', 'Квантование', 'Контекст, токенов', 'Операционная система', 'Видеопамять (VRAM), ГБ', 'Оперативная память (RAM), ГБ', 'Ядра CPU', 'Тип накопителя', 'Свободное место, ГБ', 'Backend', 'Потоковая загрузка']) {
      check(labels.some(label => label.includes(expected)), `поле формы: ${expected}`)
    }
    const initial = await page.evaluate(`({
      magTitle: document.querySelector('.calc-magnitude-card h2')?.textContent?.trim(),
      magReason: document.querySelector('.calc-magnitude-reason')?.textContent?.trim(),
      placeholder: document.querySelector('.calc-placeholder h2')?.textContent?.trim(),
      chip: document.querySelector('.calc-server-chip')?.textContent?.trim(),
      engineKicker: document.querySelector('.calc-result .kicker')?.textContent ?? '',
    })`)
    check(initial.chip?.includes('API недоступен'), 'чип: API недоступен — расчёт локальный')
    check(initial.magTitle?.includes('Magnitude недоступен'), 'до расчёта: карточка Magnitude «недоступен»')
    check(initial.magReason?.includes('dequant-reference') && initial.magReason?.includes('не Magnitude'), 'причина Magnitude отделяет dequant-reference')
    check(initial.placeholder?.includes('Здесь появится оценка'), 'заглушка результата до расчёта')
    await shot(page, 'calc-1440-initial-winter')

    await submitAndWait(page, 'fits')
    const fallback = await page.evaluate(`({
      badgeSource: document.querySelector('.calc-badge--source')?.textContent?.trim(),
      badgeEngine: document.querySelector('.calc-badge--engine')?.textContent?.trim(),
      verdict: document.querySelector('.calc-result h2')?.textContent?.trim(),
      summary: document.querySelector('.calc-summary')?.textContent?.trim(),
      speed: document.querySelector('.calc-speed strong')?.textContent?.trim(),
      notice: document.querySelector('.calc-notice')?.textContent?.trim(),
      domains: Array.from(document.querySelectorAll('.calc-domain')).map(el => el.className + '|' + el.textContent.trim().slice(0, 60)),
      magTitle: document.querySelector('.calc-magnitude-card h2')?.textContent?.trim(),
      magReason: document.querySelector('.calc-magnitude-reason')?.textContent?.trim(),
      barCount: document.querySelectorAll('.calc-bar').length,
      improvements: document.querySelectorAll('.calc-improvements > li').length,
    })`)
    check(fallback.badgeSource?.includes('локальный расчёт'), 'fallback: бейдж «локальный расчёт в браузере»')
    check(fallback.notice?.includes('Сервер не подключён'), 'fallback: явное сообщение, что сервер не подключён')
    check(fallback.verdict === 'Помещается', 'вердикт: «Помещается»')
    check(fallback.summary?.includes('помещается целиком в VRAM'), 'успешный расчёт: summary про VRAM')
    check(fallback.badgeEngine === 'dequant-reference · не Magnitude', 'бейдж: dequant-reference · не Magnitude')
    check(fallback.speed === 'Скорость не выводится: нет измерений.', 'скорость: «не выводится: нет измерений»')
    check(fallback.magTitle?.includes('Magnitude недоступен'), 'результат: карточка Magnitude остаётся «недоступен»')
    check(/не проверял/.test(fallback.magReason ?? ''), 'fallback: статус Magnitude помечен как непроверенный')
    check(fallback.domains.length === 3 && fallback.barCount === 3, 'разбивка памяти: 3 домена и 3 шкалы')
    check(fallback.improvements >= 1, 'блок «Что улучшить» не пуст')
    await checkLayout(page, '1440 fallback')
    await shot(page, 'calc-1440-success-fallback-winter')
  })

  await withChrome('static-360-classic', staticServer.url, async page => {
    await page.open('/calculator', { theme: 'classic', viewport: { width: 360, height: 780 }, waitFor: "document.querySelector('.calculator-page')" })
    await page.waitFor("document.querySelector('.calc-server-chip--offline')", { label: 'чип offline 360' })
    const theme = await page.evaluate(`({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor })`)
    check(theme.theme === 'classic', '360 classic: data-theme=classic')
    await checkLayout(page, '360 initial classic')
    const controls = await page.evaluate(`Array.from(document.querySelectorAll('.calc-form input, .calc-form select, .calc-submit, .calc-reset')).map(el => { const r = el.getBoundingClientRect(); return { id: el.id || el.className, w: Math.round(r.width), right: Math.round(r.right), visible: r.width > 0 && r.height > 0 } })`)
    check(controls.every(item => item.visible), '360: все поля и кнопки видимы')
    check(controls.every(item => item.right <= 361), '360: поля и кнопки не выходят за экран')
    await shot(page, 'calc-360-initial-classic')

    await submitAndWait(page, 'fits')
    check((await page.text('.calc-summary')).includes('помещается'), '360: успешный расчёт виден')
    await checkLayout(page, '360 result classic')
    await shot(page, 'calc-360-success-classic')

    // «Недостаточно данных» на узком экране: очищаем RAM и VRAM.
    await page.fill('#calc-ram', '')
    await page.fill('#calc-vram', '')
    await submitAndWait(page, 'insufficient_data')
    const missing = await page.evaluate(`({ title: document.querySelector('.calc-result h2')?.textContent?.trim(), items: Array.from(document.querySelectorAll('.calc-missing li strong')).map(el => el.textContent.trim()), texts: document.querySelector('.calc-missing')?.textContent ?? '' })`)
    check(missing.title === 'Недостаточно данных', '360: заголовок «Недостаточно данных»')
    check(missing.items.includes('Оперативная память (RAM)'), '360: в недостающих есть RAM')
    check(missing.items.includes('Видеопамять (VRAM)'), '360: в недостающих есть VRAM')
    check(missing.texts.includes('hardware.ramGB') && missing.texts.includes('hardware.vramGB'), '360: показаны поля missing')
    await checkLayout(page, '360 insufficient classic')
    await shot(page, 'calc-360-insufficient-classic')

    // Нехватка памяти на 360 px: Qwen3 235B-A22B при 12 ГБ VRAM / 32 ГБ RAM.
    await page.fill('#calc-vram', '12')
    await page.fill('#calc-ram', '32')
    await page.select('#calc-variant', 'qwen3-235b-a22b')
    await submitAndWait(page, 'does_not_fit')
    const lowmem = await page.evaluate(`({
      title: document.querySelector('.calc-result h2')?.textContent?.trim(),
      bottleneck: document.querySelector('.calc-bottleneck-title')?.textContent?.trim(),
      improvements: document.querySelectorAll('.calc-improvements > li').length,
      recommended: document.querySelectorAll('.calc-improvements > li.is-recommended').length,
      summary: document.querySelector('.calc-summary')?.textContent?.trim(),
    })`)
    check(lowmem.title === 'Не помещается', '360: вердикт «Не помещается» виден')
    check(lowmem.bottleneck?.includes('Не хватает'), '360: узкое место — нехватка памяти')
    check(lowmem.improvements >= 1 && lowmem.recommended >= 1, '360: блок «Что улучшить» с рекомендациями')
    check(lowmem.summary?.includes('не помещается'), '360: summary про нехватку')
    await checkLayout(page, '360 does_not_fit classic')
    await shot(page, 'calc-360-does-not-fit-classic')
  })
} finally {
  await staticServer.close()
}

/* ── Фаза 2. Реальный server/index.ts: API + статика ────────────────────── */

console.log('\n== Реальный сервер (server/index.ts): API + страница ==')
const appPort = await getFreePort()
const serverLog = []
const serverProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', 'server/index.ts'], {
  cwd: appRoot,
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(appPort), DIST_DIR: distDir, NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
serverProcess.stdout.on('data', chunk => serverLog.push(String(chunk)))
serverProcess.stderr.on('data', chunk => serverLog.push(String(chunk)))
const appUrl = `http://127.0.0.1:${appPort}`
let health = null
for (let attempt = 0; attempt < 60; attempt += 1) {
  try {
    const response = await fetch(`${appUrl}/api/health`)
    if (response.ok) {
      health = await response.json()
      break
    }
  } catch { /* ждём */ }
  await sleep(150)
}
if (!health) {
  console.error('Сервер не поднялся:', serverLog.join('').slice(-1500))
  serverProcess.kill()
  process.exit(1)
}

try {
  /* 1440, зимняя тема: успех, «Недостаточно данных», нехватка памяти, выгрузка. */
  await withChrome('server-1440', appUrl, async page => {
    await page.open('/calculator', { theme: 'winter', viewport: { width: 1440, height: 900 }, waitFor: "document.querySelector('.calculator-page')" })
    await page.waitFor("document.querySelector('.calc-server-chip--connected')", { label: 'чип «API подключён»' })
    check(true, '1440: чип «API подключён»')
    const initialMag = await page.evaluate(`({ title: document.querySelector('.calc-magnitude-card h2')?.textContent?.trim(), reason: document.querySelector('.calc-magnitude-reason')?.textContent?.trim() })`)
    check(initialMag.title?.includes('Magnitude недоступен'), 'сервер: Magnitude недоступен (бинарник не задан)')
    check(initialMag.reason?.includes('cargo'), 'сервер: причина упоминает отсутствие cargo/rustc')
    await shot(page, 'calc-1440-initial-winter-server')

    // 1. Успех через API.
    await submitAndWait(page, 'fits')
    const success = await page.evaluate(`({
      source: document.querySelector('.calc-badge--source')?.textContent?.trim(),
      notice: document.querySelector('.calc-notice')?.textContent?.trim() ?? null,
      engine: document.querySelector('.calc-badge--engine')?.textContent?.trim(),
      summary: document.querySelector('.calc-summary')?.textContent?.trim(),
      speed: document.querySelector('.calc-speed strong')?.textContent?.trim(),
      placement: Array.from(document.querySelectorAll('.calc-block')).map(el => el.querySelector('h3')?.textContent?.trim()).filter(Boolean),
      domains: document.querySelectorAll('.calc-domain').length,
      improvements: document.querySelectorAll('.calc-improvements > li').length,
      bottleneck: document.querySelector('.calc-bottleneck-title')?.textContent?.trim(),
      magTitle: document.querySelector('.calc-magnitude-card h2')?.textContent?.trim(),
    })`)
    check(success.source?.includes('расчёт на сервере'), 'API: бейдж «расчёт на сервере»')
    check(success.notice === null, 'API: баннера «сервер не подключён» нет')
    check(success.engine === 'dequant-reference · не Magnitude', 'API: маркировка dequant-reference · не Magnitude')
    check(success.summary?.includes('помещается целиком в VRAM'), 'API: успешный расчёт Qwen3 8B Q4_K_M')
    check(success.speed === 'Скорость не выводится: нет измерений.', 'API: скорость не выводится')
    check(success.domains === 3, 'API: 3 домена памяти')
    check(success.placement.includes('Распределение памяти') && success.placement.includes('Узкое место') && success.placement.includes('Что улучшить'), 'API: блоки памяти/узкого места/улучшений на месте')
    check(success.bottleneck?.includes('Запас видеопамяти'), 'API: узкое место — запас VRAM')
    check(success.magTitle?.includes('Magnitude недоступен'), 'API: карточка Magnitude в результате')
    await checkLayout(page, '1440 API success')
    await shot(page, 'calc-1440-success-winter')

    // 2. «Недостаточно данных»: очищаем RAM и VRAM.
    await page.fill('#calc-ram', '')
    await page.fill('#calc-vram', '')
    await submitAndWait(page, 'insufficient_data')
    const insufficient = await page.evaluate(`({
      title: document.querySelector('.calc-result h2')?.textContent?.trim(),
      items: Array.from(document.querySelectorAll('.calc-missing li strong')).map(el => el.textContent.trim()),
      hasMemory: !!document.querySelector('.calc-block #calc-memory-title'),
      summary: document.querySelector('.calc-summary')?.textContent?.trim(),
      placeholder: document.querySelector('.calc-placeholder h2')?.textContent?.trim() ?? null,
    })`)
    check(insufficient.title === 'Недостаточно данных', 'API: заголовок «Недостаточно данных»')
    check(insufficient.items.includes('Оперативная память (RAM)'), 'API: недостающая RAM в списке')
    check(insufficient.items.includes('Видеопамять (VRAM)'), 'API: недостающая VRAM в списке')
    check(insufficient.hasMemory === false, 'API: при недостатке данных нет блока распределения памяти')
    check(insufficient.placeholder === null, 'API: результат заменил заглушку')
    check(insufficient.summary?.includes('Недостаточно данных'), 'API: summary объясняет нехватку данных')
    await shot(page, 'calc-1440-insufficient-winter')

    // 3. Нехватка памяти: Qwen3 235B-A22B.
    await page.click('.calc-reset')
    await page.waitFor("document.querySelector('.calc-placeholder')", { label: 'сброс формы' })
    await page.select('#calc-variant', 'qwen3-235b-a22b')
    await submitAndWait(page, 'does_not_fit')
    const tooBig = await page.evaluate(`({
      title: document.querySelector('.calc-result h2')?.textContent?.trim(),
      bottleneck: document.querySelector('.calc-bottleneck-title')?.textContent?.trim(),
      detail: document.querySelector('.calc-bottleneck .calc-note')?.textContent?.trim(),
      improvements: Array.from(document.querySelectorAll('.calc-improvements > li')).map(el => el.querySelector('strong')?.textContent?.trim()),
      recommended: document.querySelectorAll('.calc-improvements > li.is-recommended').length,
      domains: Array.from(document.querySelectorAll('.calc-domain')).map(el => el.className),
      summary: document.querySelector('.calc-summary')?.textContent?.trim(),
      hasPlacement: Array.from(document.querySelectorAll('.calc-block h3')).some(el => el.textContent?.includes('Размещение')),
    })`)
    check(tooBig.title === 'Не помещается', 'API: вердикт «Не помещается» для 235B-A22B')
    check(tooBig.bottleneck?.includes('Не хватает'), 'API: узкое место — нехватка памяти')
    check(tooBig.recommended >= 1, 'API: есть рекомендации, меняющие исход')
    check(tooBig.improvements.some(title => /Qwen3 32B|Mixtral/.test(title ?? '')), 'API: предложена меньшая модель')
    check(tooBig.domains.length >= 2 && tooBig.domains.some(cls => cls.includes('calc-domain--short')), 'API: домены показывают нехватку')
    check(tooBig.hasPlacement === false, 'API: при нехватке памяти блок размещения не показывается')
    check(tooBig.summary?.includes('не помещается'), 'API: summary про нехватку')
    await checkLayout(page, '1440 API does_not_fit')
    await shot(page, 'calc-1440-does-not-fit-winter')

    // 4. Выгрузка в RAM: Qwen3 30B-A3B на 8 ГБ VRAM / 16 ГБ RAM.
    await page.click('.calc-reset')
    await page.waitFor("document.querySelector('.calc-placeholder')", { label: 'сброс формы 2' })
    await page.select('#calc-variant', 'qwen3-30b-a3b')
    await page.fill('#calc-vram', '8')
    await page.fill('#calc-ram', '16')
    await submitAndWait(page, 'fits_with_offload')
    const offload = await page.evaluate(`({
      title: document.querySelector('.calc-result h2')?.textContent?.trim(),
      summary: document.querySelector('.calc-summary')?.textContent?.trim(),
      placement: document.querySelector('.calc-bottleneck-title')?.textContent?.trim(),
      ip: document.querySelectorAll('.calc-improvements > li').length,
      used: Array.from(document.querySelectorAll('.calc-block')).find(el => el.querySelector('h3')?.textContent?.includes('Потоковая'))?.textContent ?? '',
      warnings: Array.from(document.querySelectorAll('.calc-warnings li')).map(el => el.textContent.trim()),
      domains: Array.from(document.querySelectorAll('.calc-domain')).map(el => el.className),
    })`)
    check(offload.title === 'Помещается с выгрузкой в RAM', 'API: вердикт «Помещается с выгрузкой в RAM»')
    check(offload.summary?.includes('с частичной выгрузкой'), 'API: summary про частичную выгрузку')
    check(offload.placement?.includes('часть весов выгружена в RAM'), 'API: узкое место — выгрузка в RAM')
    check(offload.used.includes('частичная выгрузка в RAM'), 'API: блок потоковой загрузки показывает partial-offload')
    check(offload.used.includes('Потоковая загрузка экспертов с диска') && offload.used.includes('недоступно'), 'API: expert-stream помечен недоступным')
    check(offload.warnings.some(text => text.includes('MoE')), 'API: предупреждение про MoE и все эксперты')
    check(offload.domains.every(cls => cls.includes('calc-domain--fits')), 'API: домены помечаются как помещающиеся')
    await checkLayout(page, '1440 API offload')
    await shot(page, 'calc-1440-offload-winter')

    // 5. 768 px.
    await page.setViewport({ width: 768, height: 1024 })
    await sleep(250)
    await checkLayout(page, '768 offload')
    await shot(page, 'calc-768-offload-winter')

    // 6. 360 px на результате с выгрузкой.
    await page.setViewport({ width: 360, height: 780 })
    await sleep(250)
    await checkLayout(page, '360 offload')
    const narrow = await page.evaluate(`({
      cards: Array.from(document.querySelectorAll('.calc-form-panel, .calc-result')).map(el => Math.round(el.getBoundingClientRect().width)),
      title: document.querySelector('.calc-result h2')?.textContent?.trim(),
      badges: Array.from(document.querySelectorAll('.calc-result-badges .calc-badge')).map(el => ({ text: el.textContent.trim(), right: Math.round(el.getBoundingClientRect().right), w: Math.round(el.getBoundingClientRect().width) })),
      note: document.querySelector('.calc-speed strong')?.textContent?.trim(),
    })`)
    check(narrow.title === 'Помещается с выгрузкой в RAM', '360: результат с выгрузкой виден')
    check(narrow.cards.every(w => w <= 360), '360: карточки формы и результата уже экрана')
    check(narrow.badges.every(b => b.right <= 361), '360: бейджи результата не выходят за экран')
    check(narrow.note === 'Скорость не выводится: нет измерений.', '360: скорость не выводится')
    await shot(page, 'calc-360-offload-winter')
  })

  /* Классическая (светлая) тема: 1440 и 360, успех + «Недостаточно данных». */
  await withChrome('server-classic', appUrl, async page => {
    await page.open('/calculator', { theme: 'classic', viewport: { width: 1440, height: 900 }, waitFor: "document.querySelector('.calculator-page')" })
    await page.waitFor("document.querySelector('.calc-server-chip--connected')", { label: 'чип API classic' })
    const theme = await page.evaluate(`({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, ink: getComputedStyle(document.querySelector('.calculator-page')).color })`)
    check(theme.theme === 'classic', 'classic: data-theme=classic')
    await shot(page, 'calc-1440-initial-classic')
    await submitAndWait(page, 'fits')
    check((await page.text('.calc-summary')).includes('помещается'), 'classic 1440: успешный расчёт')
    await checkLayout(page, '1440 classic')
    await shot(page, 'calc-1440-success-classic')

    await page.fill('#calc-ram', '')
    await page.fill('#calc-vram', '')
    await submitAndWait(page, 'insufficient_data')
    check((await page.text('.calc-result h2')) === 'Недостаточно данных', 'classic 1440: «Недостаточно данных»')
    await shot(page, 'calc-1440-insufficient-classic')

    // 360 classic: результат и отсутствие переполнения.
    await page.setViewport({ width: 360, height: 780 })
    await sleep(250)
    await checkLayout(page, '360 classic insufficient')
    await shot(page, 'calc-360-insufficient-classic')

    // Фокус-состояние: Tab до поля формы, проверяем видимый outline.
    await page.click('.calc-reset')
    await page.waitFor("document.querySelector('.calc-placeholder')", { label: 'сброс classic' })
    await page.evaluate(`document.activeElement?.blur?.(); window.scrollTo(0, 0)`)
    let focused = ''
    let outline = null
    for (let index = 0; index < 45; index += 1) {
      await page.press('Tab')
      const state = await page.evaluate(`(() => { const el = document.activeElement; if (!el) return null; const style = getComputedStyle(el); return { id: el.id || '', tag: el.tagName, cls: String(el.className || '').slice(0, 40), outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineColor: style.outlineColor } })()`)
      if (!state) continue
      focused = state.id || state.cls || state.tag
      if (state.id === 'calc-variant' || state.id === 'calc-context' || state.cls.includes('calc-submit')) {
        outline = state
        break
      }
    }
    check(outline !== null, `фокус: Tab до элемента формы (${focused})`)
    check(outline !== null && outline.outlineStyle !== 'none' && parseFloat(outline.outlineWidth) >= 2, `фокус: видимый outline (${outline?.outlineWidth} ${outline?.outlineStyle} ${outline?.outlineColor})`)
    await shot(page, 'calc-360-focus-classic')
  })
} finally {
  serverProcess.kill()
  await sleep(300)
}

console.log(`\nИтог: ${failures.length === 0 ? 'все проверки пройдены' : `${failures.length} провал(ов)`}`)
if (failures.length > 0) {
  for (const failure of failures) console.log(' - ' + failure)
  process.exitCode = 1
}
