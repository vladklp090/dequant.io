// Проверка серверного режима dequantLabs: вход через fake OIDC, синхронизация
// избранного, калькулятор через API, помощник с stub-провайдером.
// Запуск из app/: npm run test:e2e:server (нужна собранная dist/).
// Сервер (server/index.ts) и fake OIDC поднимаются на свободных портах;
// БД — временная в .tmp/, после прогона удаляется.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchChrome, killChrome, getFreePort, Cdp, sleep } from './lib/cdp.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appRoot = resolve(here, '../..')
const artifactsDir = join(here, 'artifacts', 'server-check')
mkdirSync(artifactsDir, { recursive: true })
const dbPath = join(appRoot, '.tmp', 'server-check.sqlite')
for (const suffix of ['', '-wal', '-shm']) { try { rmSync(dbPath + suffix, { force: true }) } catch { /* ignore */ } }

const checks = []
function check(name, cond, details = '') {
  const ok = Boolean(cond)
  checks.push({ name, ok, details })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      ${String(details).slice(0, 500)}`}`)
}
const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim()

async function waitHttp(url, timeout = 15000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const response = await fetch(url)
      if (response.ok) return true
    } catch { /* retry */ }
    await sleep(180)
  }
  return false
}

let fakeOidc = null
let appServer = null
let chrome = null
let page = null
const cdpPort = await getFreePort()
const serverPort = await getFreePort()
const oidcPort = await getFreePort()
const baseUrl = `http://127.0.0.1:${serverPort}`
const profileDir = join(appRoot, '.tmp', `server-check-chrome-${process.pid}`)

async function cleanup() {
  try { await page?.close() } catch { /* ignore */ }
  killChrome(chrome)
  for (const child of [appServer, fakeOidc]) {
    if (child && child.exitCode === null) {
      try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch { /* ignore */ }
    }
  }
  try { rmSync(profileDir, { recursive: true, force: true }) } catch { /* ignore */ }
}

try {
  // 1. Fake OIDC
  fakeOidc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', 'server/scripts/fake-oidc.ts'], {
    cwd: appRoot,
    env: { ...process.env, NODE_ENV: 'development', FAKE_OIDC_PORT: String(oidcPort), FAKE_OIDC_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  })
  const oidcIssuer = `http://127.0.0.1:${oidcPort}`
  if (!(await waitHttp(`${oidcIssuer}/.well-known/openid-configuration`))) throw new Error('fake OIDC не поднялся')

  // 2. Сервер приложения: вход через fake + помощник на stub
  const providers = JSON.stringify([{ id: 'fake', label: 'Тестовый вход', issuer: oidcIssuer, clientId: 'dequant-local', clientSecret: 'dequant-local-secret' }])
  appServer = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', 'server/index.ts'], {
    cwd: appRoot,
    env: {
      ...process.env,
      NODE_ENV: 'development', PORT: String(serverPort), HOST: '127.0.0.1',
      DEQUANT_DB_PATH: dbPath, AUTH_BASE_URL: baseUrl, OIDC_PROVIDERS: providers,
      ASSISTANT_ENABLED: '1', ASSISTANT_PROVIDER: 'stub',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  })
  if (!(await waitHttp(`${baseUrl}/api/health`))) throw new Error('server/index.ts не поднялся')
  const appLogs = []
  appServer.stdout.on('data', chunk => appLogs.push(String(chunk)))
  appServer.stderr.on('data', chunk => appLogs.push(String(chunk)))

  // 3. Chrome
  chrome = await launchChrome({ port: cdpPort, profileDir, headless: true, width: 1440, height: 900 })
  page = await Cdp.connect({ port: cdpPort, artifactsDir, baseUrl, label: 'server' })
  await page.init({ blockedUrls: [] })

  // --- Вход через fake OIDC ---
  await page.open('/', { waitFor: "document.querySelector('.auth-menu') !== null", timeout: 15000 })
  check('в шапке появилась кнопка входа при настроенном провайдере', (await page.exists('.auth-menu')), 'AuthMenu не отрендерен')
  const loginText = await page.text('.auth-button')
  check('кнопка входа подписана «Войти» и ведёт на /api/auth/login/fake', norm(loginText).includes('Войти') && String(await page.attr('.auth-button', 'href')).includes('/api/auth/login/fake'), `text=${loginText} href=${await page.attr('.auth-button', 'href')}`)
  await page.click('.auth-button')
  await page.waitFor("document.querySelector('.auth-user-name') !== null", { timeout: 15000, label: 'имя пользователя после OIDC-входа' })
  const userName = norm(await page.text('.auth-user-name'))
  check('после OIDC-входа в шапке имя пользователя', userName.includes('Тестовый Пользователь'), userName)
  const me = await page.evaluate("fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json())")
  check('сессия установлена: /api/auth/me отдаёт пользователя', me?.user?.email === 'test@example.com', JSON.stringify(me))
  await page.screenshot('server-auth-logged-in-1440')

  // --- Избранное синхронизируется с сервером ---
  await page.goto('/models?source=editorial', { waitFor: "document.querySelectorAll('.editorial-card').length > 0" })
  await page.click('.editorial-card .card-icon-action')
  await sleep(700)
  const favs = await page.evaluate("fetch('/api/me/favorites', { credentials: 'same-origin' }).then(r => r.json())")
  const localFavs = await page.evaluate("JSON.parse(localStorage.getItem('dequant-favorites') || '[]')")
  check('лайк на карточке сохранился на сервере', Array.isArray(favs?.modelIds) && favs.modelIds.length === 1, JSON.stringify(favs))
  check('локальное избранное совпадает с серверным', JSON.stringify(localFavs) === JSON.stringify(favs?.modelIds ?? []), `local=${JSON.stringify(localFavs)} server=${JSON.stringify(favs?.modelIds)}`)
  check('uid избранного в формате editorial:<id>', String(favs?.modelIds?.[0] ?? '').startsWith('editorial:'), String(favs?.modelIds?.[0]))

  // --- Выход ---
  await page.click('.auth-button.auth-desktop-only')
  try {
    await page.waitFor("document.querySelector('.auth-user-name') === null", { timeout: 6000, label: 'выход из аккаунта' })
  } catch {
    // В headless Chrome клик по кнопке в залипшей smooth-прокрутке иногда не
    // доходит; повторяем программным click — сама кнопка уже проверена выше.
    await page.evaluate("document.querySelector('.auth-button.auth-desktop-only')?.click()")
    await page.waitFor("document.querySelector('.auth-user-name') === null", { timeout: 10000, label: 'выход из аккаунта' })
  }
  const meAfter = await page.evaluate("fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.status)")
  check('после «Выйти» сессия завершена (/api/auth/me → 401)', meAfter === 401, `status=${meAfter}`)
  const localAfter = await page.evaluate("JSON.parse(localStorage.getItem('dequant-favorites') || '[]')")
  check('гостевое избранное в localStorage сохранилось после выхода', localAfter.length === 1, JSON.stringify(localAfter))

  // --- Калькулятор через серверный API ---
  await page.goto('/calculator', { waitFor: "document.querySelector('#calc-mode-tabs') !== null" })
  await page.waitFor("!!document.querySelector('#mag-form-title') || !!document.querySelector('#calc-ref-form')", { timeout: 35_000, label: 'режим калькулятора' })
  const magnitudeTab = norm(await page.text('#calc-tab-magnitude'))
  const magnitudeAvailable = (await page.count('#calc-tab-magnitude')) === 1 && /доступен/.test(magnitudeTab)
  check('калькулятор: вкладка «Настоящий расчёт» с Magnitude 0.3.28 доступна', magnitudeAvailable, magnitudeTab)
  if (magnitudeAvailable) {
    await page.click('#calc-tab-magnitude')
    await page.waitFor("!!document.querySelector('#mag-form-title')", { timeout: 25_000, label: 'форма Magnitude' })
    const magGpu = await page.evaluate("(() => ({ label: document.querySelector('label[for=\"mag-gpu\"]')?.innerText ?? '', value: document.querySelector('#mag-gpu')?.value ?? '', options: Array.from(document.querySelectorAll('#mag-gpu option')).map(o => o.textContent) }))()")
    check('калькулятор: Magnitude показывает обнаруженную видеокарту этого ПК и выбор видеокарты', /RTX|GeForce|GPU|видеокарт/i.test(`${magGpu.label} ${magGpu.options.join(' ')}`) && magGpu.options.some(text => /этот ПК/i.test(text)), JSON.stringify(magGpu).slice(0, 300))
    await page.screenshot('server-calculator-magnitude-1440')
  }
  // Справочный расчёт остаётся отдельной вкладкой: проверяем его через серверный API.
  await page.click('#calc-tab-reference')
  await page.waitFor("document.querySelector('#calc-variant') !== null", { timeout: 15_000, label: 'справочная форма' })
  await page.waitFor("document.querySelector('#calc-form-title') !== null")
  await page.click('.calc-submit')
  await page.waitFor("document.querySelector('.calc-badge--engine') !== null", { timeout: 12000, label: 'результат калькулятора' })
  const engineBadge = norm(await page.text('.calc-badge--engine'))
  const sourceBadge = norm(await page.text('.calc-badge--source'))
  const calcBody = norm(await page.text('.calculator-page'))
  check('калькулятор: движок подписан dequant-reference и «не Magnitude»', engineBadge.includes('dequant-reference') && engineBadge.includes('не Magnitude'), engineBadge)
  check('калькулятор: расчёт выполнен на сервере', sourceBadge.includes('сервере'), sourceBadge)
  check('калькулятор: скорость не выводится', calcBody.includes('Скорость не выводится'), calcBody.slice(0, 200))
  check('калькулятор: справочный расчёт явно отделён от Magnitude', calcBody.includes('Magnitude') && /dequant-reference, а не Magnitude|не Magnitude/i.test(calcBody), 'нет упоминания Magnitude')
  await page.screenshot('server-calculator-fits-1440')

  await page.fill('#calc-vram', '')
  await page.fill('#calc-ram', '')
  await page.click('.calc-submit')
  await page.waitFor("document.body.innerText.includes('Недостаточно данных')", { timeout: 12000, label: '«Недостаточно данных» без VRAM/RAM' })
  const missing = norm(await page.text('.calc-missing'))
  check('калькулятор: без VRAM и RAM — «Недостаточно данных» и список параметров', missing.includes('VRAM') || missing.includes('Видеопамять') || missing.includes('видеопамять'), missing)
  await page.screenshot('server-calculator-insufficient-1440')

  // --- Помощник (stub) ---
  await page.goto('/', { waitFor: "document.querySelector('#smart-search-input') !== null" })
  await page.click('#smart-search-input')
  await page.type('#smart-search-input', 'Сравни Qwen4 Max и Claude Fable')
  await sleep(1200)
  const footText = norm(await page.text('.smart-search-foot'))
  const assistantReady = /помощник: тестовый провайдер|помощник включ/.test(footText)
  check('помощник: при enabled в поиске есть честная пометка о помощнике', assistantReady, `foot=${footText}`)
  if (assistantReady) {
    await page.press('Enter')
    await page.waitFor("document.querySelector('.search-chat') !== null", { timeout: 15000, label: 'чат-окно помощника' }).catch(() => {})
    await page.waitFor("document.querySelector('.search-chat .search-chat-badge.is-test') !== null", { timeout: 15000, label: 'ответ в чат-окне' }).catch(() => {})
    await sleep(600)
    const assistantText = norm(await page.text('.search-chat'))
    check('помощник: ответ показан в отдельном чат-окне и помечен как тестовый провайдер', (await page.exists('.search-chat .search-chat-badge.is-test')) || /Тестовый провайдер/i.test(assistantText), assistantText.slice(0, 300))
    check('помощник: в ответе есть источники-ссылки на сайт', (await page.count(".search-chat a[href^='#/']")) > 0, `ссылок на записи сайта нет; hrefs=${JSON.stringify(await page.attrAll('.search-chat a', 'href'))}`)
    await page.screenshot('server-assistant-stub-1440')

    // Вопрос про память: без вызова модели, «Недостаточно данных» и ссылка на калькулятор.
    await page.press('Escape')
    await page.waitFor("document.querySelector('.search-chat') === null", { timeout: 8000, label: 'закрытие чата' }).catch(async () => {
      await page.evaluate("document.querySelector('.search-chat-close')?.click()")
      await page.waitFor("document.querySelector('.search-chat') === null", { timeout: 8000, label: 'закрытие чата' })
    })
    await sleep(300)
    await page.fill('#smart-search-input', 'Какая модель запустится на 12 ГБ VRAM?')
    await page.press('Enter')
    await page.waitFor("document.querySelector('.search-chat') !== null", { timeout: 15000, label: 'чат про VRAM' }).catch(() => {})
    await page.waitFor("document.querySelector('.search-chat')?.innerText.includes('Недостаточно данных')", { timeout: 15000, label: 'ответ про VRAM' }).catch(() => {})
    await sleep(600)
    const memoryText = norm(await page.text('.search-chat'))
    const calcLink = await page.count(".search-chat a[href='#/calculator'], .search-chat a[href^='#/calculator']")
    check('помощник: вопрос про 12 ГБ VRAM → «Недостаточно данных» и ссылка на /calculator', memoryText.includes('Недостаточно данных') && calcLink > 0, `text=${memoryText.slice(0, 300)} calcLinks=${calcLink}`)
    await page.screenshot('server-assistant-vram-1440')
  }

  const failed = checks.filter(item => !item.ok)
  console.log(`\nИтого: ${checks.length} проверок, ${failed.length} провалов`)
  if (failed.length) { console.log('Провалы:'); for (const item of failed) console.log(` - ${item.name}: ${item.details}`) }
  if (failed.length) { console.log('--- server log ---'); console.log(appLogs.join('').slice(-1500)) }
  process.exitCode = failed.length ? 1 : 0
} catch (error) {
  console.error('Критическая ошибка сценария:', error)
  process.exitCode = 2
} finally {
  await cleanup()
}
