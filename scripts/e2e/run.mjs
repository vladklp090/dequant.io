#!/usr/bin/env node
// Воспроизводимый браузерный E2E-прогон dequantLabs (§8/§10) через Chrome DevTools
// Protocol. Без внешних зависимостей: встроенный WebSocket Node 22.4+/26, свой
// статический сервер dist/ (или --server=app для реального server/index.ts).
//
// Запуск:
//   node scripts/e2e/run.mjs                    # все сценарии
//   node scripts/e2e/run.mjs --only=home,search # выборочно
//   node scripts/e2e/run.mjs --server=app       # через server/index.ts (API + статика)
//   node scripts/e2e/run.mjs --base=http://127.0.0.1:3030  # против уже запущенного сервера
//   node scripts/e2e/run.mjs --no-screenshots   # быстрее, без PNG
// Флаги: --headed, --keep-profile, --list, --only=..., --timeout=...
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startStaticServer } from './lib/server.mjs'
import { launchChrome, killChrome, getFreePort, Cdp, sleep } from './lib/cdp.mjs'
import homeScenario from './scenarios/home.mjs'
import searchScenario from './scenarios/search.mjs'
import catalogScenario from './scenarios/catalog.mjs'
import cardScenario from './scenarios/card.mjs'
import compareScenario from './scenarios/compare.mjs'
import journeyScenario from './scenarios/journey.mjs'
import responsiveScenario from './scenarios/responsive.mjs'
import calculatorScenario from './scenarios/calculator.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appRoot = resolve(here, '../..')
const artifactsDir = join(here, 'artifacts')

const argv = process.argv.slice(2)
function flagValue(name) {
  const prefix = `${name}=`
  const found = argv.find(item => item.startsWith(prefix))
  return found ? found.slice(prefix.length) : null
}
const hasFlag = name => argv.includes(name)
const only = (flagValue('--only') ?? '').split(',').map(item => item.trim()).filter(Boolean)
const noScreenshots = hasFlag('--no-screenshots')
const headed = hasFlag('--headed')
const keepProfile = hasFlag('--keep-profile')
const serverMode = flagValue('--server') ?? 'static'
const externalBase = flagValue('--base')
const scenarioTimeout = Number(flagValue('--timeout') ?? 180_000)

const SCENARIOS = [
  { name: 'home', title: 'Главная: hero, поиск, категории, темы', run: homeScenario },
  { name: 'search', title: 'Поиск: фильтры из запроса, диаризация, VRAM, клавиатура', run: searchScenario },
  { name: 'catalog', title: 'Каталог: 499 моделей, фильтры/URL, избранное, сортировки, старые ссылки', run: catalogScenario },
  { name: 'card', title: 'Карточка: overlay/standalone, морфинг, фокус, скролл, reduced-motion', run: cardScenario },
  { name: 'compare', title: 'Сравнение: различия, sticky, пары, удаление, очистка, фокус-трап, мобильные', run: compareScenario },
  { name: 'journey', title: '§10: интервью → карточка → сравнение → возврат; смешанные пары; рейтинг', run: journeyScenario },
  { name: 'responsive', title: 'Адаптивность 360/390/768/1440, обе темы, клавиатура, reduced-motion', run: responsiveScenario },
  { name: 'calculator', title: '§5: калькулятор /calculator — форма, расчёты, «Недостаточно данных», fallback, темы, 360/768/1440', run: calculatorScenario },
]

const VIEWPORTS = {
  w360: { width: 360, height: 780 },
  w390: { width: 390, height: 844 },
  w768: { width: 768, height: 1024 },
  w1440: { width: 1440, height: 900 },
}

const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim()

if (hasFlag('--list')) {
  for (const scenario of SCENARIOS) console.log(`${scenario.name}\t${scenario.title}`)
  process.exit(0)
}

mkdirSync(artifactsDir, { recursive: true })
mkdirSync(join(appRoot, '.tmp'), { recursive: true })
// Убираем скриншоты прошлых падений, чтобы зелёный прогон не оставлял старые fail-*.png.
for (const name of readdirSync(artifactsDir)) {
  if (/^fail-.*\.png$/.test(name)) rmSync(join(artifactsDir, name), { force: true })
}

// ---------- сервер ----------
let staticServer = null
let appServer = null
let baseUrl = externalBase
if (baseUrl) {
  baseUrl = baseUrl.replace(/\/$/, '')
} else if (serverMode === 'app') {
  const port = await getFreePort()
  const nodeBin = process.execPath
  appServer = spawn(nodeBin, ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', 'server/index.ts'], {
    cwd: appRoot,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let logs = ''
  appServer.stdout?.on('data', chunk => { logs += String(chunk) })
  appServer.stderr?.on('data', chunk => { logs += String(chunk) })
  const startedAt = Date.now()
  let healthy = false
  while (Date.now() - startedAt < 20_000) {
    if (appServer.exitCode !== null) break
    try {
      const reply = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) })
      if (reply.ok) { healthy = true; break }
    } catch { /* retry */ }
    await sleep(150)
  }
  if (!healthy) {
    console.error(`Не удалось поднять server/index.ts на порту ${port}. Лог:\n${logs.slice(-2500)}`)
    if (appServer) spawnSync('taskkill', ['/pid', String(appServer.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    process.exit(2)
  }
  baseUrl = `http://127.0.0.1:${port}`
} else {
  staticServer = await startStaticServer({ distDir: join(appRoot, 'dist') })
  baseUrl = staticServer.url
}

const cleanupServer = async () => {
  if (appServer && appServer.exitCode === null) {
    try { spawnSync('taskkill', ['/pid', String(appServer.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch { /* ignore */ }
  }
  if (staticServer) { try { await staticServer.close() } catch { /* ignore */ } }
}

// ---------- Chrome ----------
let chrome = null
let page = null
const cdpPort = await getFreePort()
const profileDir = join(appRoot, '.tmp', `e2e-chrome-${process.pid}-${Date.now()}`)

let cleanedUp = false
const cleanup = async () => {
  if (cleanedUp) return
  cleanedUp = true
  try { await page?.close() } catch { /* ignore */ }
  killChrome(chrome)
  if (!keepProfile) { try { rmSync(profileDir, { recursive: true, force: true }) } catch { /* ignore */ } }
  await cleanupServer()
}
process.on('SIGINT', () => { cleanup().finally(() => process.exit(130)) })
process.on('SIGTERM', () => { cleanup().finally(() => process.exit(143)) })

try {
  chrome = await launchChrome({ port: cdpPort, profileDir, headless: !headed, width: 1440, height: 900 })
  page = await Cdp.connect({ port: cdpPort, artifactsDir, baseUrl, label: 'e2e' })
  await page.init()
} catch (error) {
  console.error('Не удалось запустить Chrome/CDP:', error)
  await cleanup()
  process.exit(2)
}

// ---------- раннер ----------
const results = []
const artifacts = []
let currentScenario = ''
const networkWarnings = []

function check(name, condition, details = '') {
  const ok = Boolean(condition)
  results.push({ scenario: currentScenario, name, ok, details: ok ? '' : String(details) })
  if (ok) console.log(`  PASS  ${name}`)
  else console.log(`  FAIL  ${name}${details ? `\n        ↳ ${String(details).replace(/\n/g, '\n          ')}` : ''}`)
  return ok
}
function checkEq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  return check(name, ok, `ожидалось ${JSON.stringify(expected)}, получено ${JSON.stringify(actual)}`)
}
function checkContains(name, actual, expected) {
  const ok = norm(actual).includes(norm(expected))
  return check(name, ok, `ожидалось вхождение ${JSON.stringify(expected)}; получено ${JSON.stringify(norm(actual).slice(0, 400))}`)
}
function checkNotContains(name, actual, unexpected) {
  const ok = !norm(actual).includes(norm(unexpected))
  return check(name, ok, `не ожидалось ${JSON.stringify(unexpected)}; получено ${JSON.stringify(norm(actual).slice(0, 400))}`)
}
function checkMatch(name, actual, pattern) {
  const ok = pattern.test(norm(actual))
  return check(name, ok, `ожидалось ${pattern}; получено ${JSON.stringify(norm(actual).slice(0, 300))}`)
}

const ctx = {
  page, baseUrl, artifactsDir, appRoot, sleep, VIEWPORTS,
  serverMode: externalBase ? 'external' : serverMode,
  check, checkEq, checkContains, checkNotContains, checkMatch,
  current: () => currentScenario,
  open: (route, options = {}) => page.open(route, options),
  goto: (route, options = {}) => page.goto(route, options),
  shot: async (name, options = {}) => {
    if (noScreenshots) return null
    const file = await page.screenshot(name, options)
    if (file) artifacts.push(name.endsWith('.png') ? name : `${name}.png`)
    return file
  },
}

const selectedScenarios = SCENARIOS.filter(scenario => !only.length || only.includes(scenario.name))
if (!selectedScenarios.length) {
  console.error(`Нет сценариев по фильтру --only=${only.join(',')}. Доступны: ${SCENARIOS.map(item => item.name).join(', ')}`)
  await cleanup()
  process.exit(2)
}

const startedAt = new Date()
console.log(`dequantLabs E2E · ${baseUrl} · сценариев: ${selectedScenarios.length}${noScreenshots ? ' · без скриншотов' : ''}`)

for (const scenario of selectedScenarios) {
  currentScenario = scenario.name
  console.log(`\n── ${scenario.name}: ${scenario.title} ──`)
  page.clearDiagnostics()
  const logStart = page.logEntries.length
  const startedScenario = Date.now()
  try {
    await Promise.race([
      scenario.run(ctx),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`сценарий превысил ${scenarioTimeout} мс`)), scenarioTimeout)),
    ])
  } catch (error) {
    check('сценарий выполнен без исключений', false, error?.stack ?? String(error))
    try { await page.screenshot(`fail-${scenario.name}.png`); artifacts.push(`fail-${scenario.name}.png`) } catch { /* ignore */ }
    try { await page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter' }) } catch { /* ignore */ }
  }
  const pageErrors = page.pageErrors()
  check('нет ошибок JS/console.error за сценарий', pageErrors.length === 0, pageErrors.join(' | '))
  // Ожидаемый сетевой шум: гостевой /api/auth/me → 401; в статическом режиме
  // калькулятор сознательно уходит в fallback после 404 /api/calculator/*.
  const expectedNetworkNoise = entry => {
    const url = entry.url ?? ''
    if (url.includes('/api/auth/me') && /401/.test(entry.text)) return true
    if (serverMode === 'static' && !externalBase && url.includes('/api/calculator/') && /404/.test(entry.text)) return true
    return false
  }
  const newNetworkErrors = page.logEntries.slice(logStart).filter(entry => entry.source === 'network' && entry.level === 'error' && !expectedNetworkNoise(entry))
  for (const entry of newNetworkErrors) {
    networkWarnings.push({ scenario: scenario.name, url: entry.url, text: entry.text })
  }
  if (newNetworkErrors.length) {
    console.log(`  WARN  сетевые ошибки (не считаются провалом, если UI обработал их): ${newNetworkErrors.map(entry => `${entry.url ?? ''} ${entry.text}`).slice(0, 4).join(' | ')}`)
  }
  console.log(`  … сценарий ${scenario.name}: ${((Date.now() - startedScenario) / 1000).toFixed(1)} с`)
}

// ---------- итог ----------
await cleanup()

const passed = results.filter(item => item.ok).length
const failed = results.length - passed
const distInfo = {}
try {
  const assets = readdirSync(join(appRoot, 'dist', 'assets'))
  distInfo.js = assets.find(name => /^index-.*\.js$/.test(name)) ?? null
  distInfo.css = assets.find(name => /^index-.*\.css$/.test(name)) ?? null
  distInfo.builtAt = statSync(join(appRoot, 'dist', 'index.html')).mtime.toISOString()
  distInfo.sizeBytes = Object.fromEntries(assets.filter(name => /^index-.*\.(js|css)$/.test(name)).map(name => [name, statSync(join(appRoot, 'dist', 'assets', name)).size]))
} catch { /* ignore */ }

const report = {
  startedAt: startedAt.toISOString(),
  finishedAt: new Date().toISOString(),
  baseUrl,
  serverMode: externalBase ? 'external' : serverMode,
  dist: distInfo,
  checks: results,
  artifacts,
  networkWarnings,
}
writeFileSync(join(artifactsDir, 'last-run.json'), JSON.stringify(report, null, 2))

const byScenario = new Map()
for (const scenario of selectedScenarios) {
  const own = results.filter(item => item.scenario === scenario.name)
  byScenario.set(scenario.name, { passed: own.filter(item => item.ok).length, failed: own.filter(item => !item.ok).length })
}

console.log('\n══════════ ИТОГ ══════════')
for (const [name, counts] of byScenario) console.log(`  ${name}: ${counts.passed} pass, ${counts.failed} fail`)
if (failed) {
  console.log('\nПроваленные проверки:')
  for (const item of results.filter(entry => !entry.ok)) console.log(`  ✗ [${item.scenario}] ${item.name}${item.details ? ` — ${item.details.split('\n')[0].slice(0, 300)}` : ''}`)
}
console.log(`\nПроверок: ${results.length}, пройдено: ${passed}, провалов: ${failed}`)
console.log(`Артефакты: ${artifacts.length} PNG + artifacts/last-run.json${report.networkWarnings.length ? `, сетевых предупреждений: ${report.networkWarnings.length}` : ''}`)
if (distInfo.js) console.log(`Сборка: ${distInfo.js} / ${distInfo.css} (${distInfo.builtAt})`)
process.exit(failed ? 1 : 0)
