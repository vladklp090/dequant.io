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
  // В headless Chrome клик по иконке карточки иногда теряется (анимация/скролл):
  // прокручиваем кнопку в центр, ждём появления локального избранного и при
  // необходимости повторяем программный click (как для кнопки «Выйти» ниже).
  await page.evaluate("document.querySelector('.editorial-card .card-icon-action')?.scrollIntoView({ block: 'center', behavior: 'instant' })")
  await sleep(250)
  await page.click('.editorial-card .card-icon-action')
  const localCount = () => page.evaluate("JSON.parse(localStorage.getItem('dequant-favorites') || '[]').length")
  let clicked = false
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await sleep(150)
    if ((await localCount()) > 0) { clicked = true; break }
  }
  if (!clicked) {
    await page.evaluate("document.querySelector('.editorial-card .card-icon-action')?.click()")
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await sleep(150)
      if ((await localCount()) > 0) { clicked = true; break }
    }
  }
  // Дожидаемся синхронизации с сервером (PUT /api/me/favorites).
  let favs = { modelIds: [] }
  for (let attempt = 0; attempt < 16; attempt += 1) {
    await sleep(200)
    favs = await page.evaluate("fetch('/api/me/favorites', { credentials: 'same-origin' }).then(r => r.json())")
    if (Array.isArray(favs?.modelIds) && favs.modelIds.length === 1) break
  }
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

  // --- Помощник (stub): новый контракт 19.12.2026 ---
  await page.goto('/', { waitFor: "document.querySelector('#smart-search-input') !== null" })
  await page.click('#smart-search-input')
  await page.type('#smart-search-input', 'Сравни Qwen4 Max и Claude Fable')
  await sleep(1200)
  const footText = norm(await page.text('.smart-search-foot'))
  const assistantReady = /помощник: тестовый провайдер|помощник включ/.test(footText)
  check('помощник: при enabled в поиске есть честная пометка о помощнике', assistantReady, `foot=${footText}`)
  if (assistantReady) {
    const waitAnswer = async (count = 1) => {
      await page.waitFor(`!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= ${count}`, { timeout: 20000, label: `ответ помощника (stub) #${count}` }).catch(() => {})
    }
    const readAnswer = () => page.evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)'));
      const row = rows[rows.length - 1];
      const bubble = row ? row.querySelector('.search-chat-bubble.is-assistant') : null;
      const nav = bubble ? bubble.querySelector('.search-chat-nav') : null;
      const firstCard = bubble ? bubble.querySelector('.search-chat-variant') : null;
      const firstSource = bubble ? bubble.querySelector('.search-chat-source') : null;
      const before = (a, b) => (!a || !b ? null : Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
      return {
        route: row ? row.getAttribute('data-route') : null,
        intent: row ? row.getAttribute('data-intent') : null,
        badges: Array.from(bubble ? bubble.querySelectorAll('.search-chat-meta .search-chat-badge') : []).map(el => el.innerText.trim()),
        badgeClasses: Array.from(bubble ? bubble.querySelectorAll('.search-chat-meta .search-chat-badge') : []).map(el => el.className),
        text: bubble && bubble.querySelector('.search-chat-text') ? bubble.querySelector('.search-chat-text').innerText.trim() : '',
        hasError: !!document.querySelector('.search-chat-bubble.is-error, .search-chat-row.is-error'),
        testBadge: !!document.querySelector('.search-chat .search-chat-badge.is-test'),
        navLabel: bubble && bubble.querySelector('.search-chat-nav .search-chat-section-label') ? bubble.querySelector('.search-chat-nav .search-chat-section-label').innerText.trim() : '',
        nav: Array.from(bubble ? bubble.querySelectorAll('.search-chat-nav-link') : []).map(el => ({
          href: el.getAttribute('href') || '',
          label: el.querySelector('.search-chat-nav-label') ? el.querySelector('.search-chat-nav-label').innerText.trim() : '',
          desc: el.querySelector('.search-chat-nav-desc') ? el.querySelector('.search-chat-nav-desc').innerText.trim() : '',
        })),
        navBeforeCards: before(nav, firstCard),
        navBeforeSources: before(nav, firstSource),
        variants: Array.from(bubble ? bubble.querySelectorAll('.search-chat-variant') : []).length,
        sources: Array.from(bubble ? bubble.querySelectorAll('.search-chat-source') : []).length,
        internalLinks: Array.from(document.querySelectorAll(".search-chat a[href^='#/']")).length,
      };
    })()`)
    const closeChat = async () => {
      await page.press('Escape')
      await page.waitFor("document.querySelector('.search-chat') === null", { timeout: 8000, label: 'закрытие чата' }).catch(async () => {
        await page.evaluate("document.querySelector('.search-chat-close')?.click()")
        await page.waitFor("document.querySelector('.search-chat') === null", { timeout: 8000, label: 'закрытие чата' })
      })
      await sleep(350)
    }
    const openStubChat = async query => {
      await page.fill('#smart-search-input', query)
      await page.press('Enter')
      await page.waitFor("document.querySelector('.search-chat') !== null", { timeout: 15000, label: `чат «${query}»` }).catch(() => {})
      await waitAnswer(1)
      await sleep(500)
      return readAnswer()
    }

    // 1) Сравнение моделей: ИИ-ответ (stub), нейтральные статусы, обычный регистр, тестовый провайдер.
    await page.press('Enter')
    await page.waitFor("document.querySelector('.search-chat') !== null", { timeout: 15000, label: 'чат-окно помощника' }).catch(() => {})
    await waitAnswer(1)
    await sleep(500)
    const compare = await readAnswer()
    const regularCase = compare.badges.every(label => label !== label.toUpperCase())
      && compare.navLabel === 'Куда перейти'
      && compare.nav.every(item => item.label.length > 0 && item.desc.length > 0 && item.label !== item.label.toUpperCase())
    check(
      'помощник: ответ ИИ в чат-окне — тестовый провайдер, нейтральные бейджи («Ответ ИИ», без «Вне тематики»/«Недостаточно данных»), обычный регистр',
      compare.route === 'generated' && compare.testBadge === true && compare.text.length > 40 && compare.hasError === false
        && compare.badges.some(label => label === 'Ответ ИИ')
        && !compare.badges.some(label => /вне тематики|недостаточно данных|ошибк|не подтверждён/i.test(label))
        && !compare.badgeClasses.some(cls => /is-warn|is-error/.test(cls))
        && regularCase,
      JSON.stringify({ route: compare.route, badges: compare.badges, navLabel: compare.navLabel, text: compare.text.slice(0, 160), regularCase }),
    )
    await page.screenshot('server-assistant-stub-1440')

    // 2) «Куда перейти» — 2–4 внутренних варианта, раньше карточек/источников; ссылки на записи сайта на месте.
    const navHrefs = compare.nav.map(item => item.href)
    const navInternal = compare.nav.length >= 2 && compare.nav.length <= 4
      && compare.nav.every(item => item.label.length > 0 && item.desc.length > 0 && /^#\//.test(item.href) && !item.href.startsWith('#//'))
    const cardHref = navHrefs.find(href => /^#\/models\?model=/.test(href)) ?? ''
    check(
      'помощник: «Куда перейти» (2–4 внутренних варианта: карточка модели, каталог, калькулятор) идёт раньше карточек/источников; ссылки на записи сайта на месте',
      navInternal && cardHref.length > 0 && navHrefs.includes('#/models') && navHrefs.includes('#/calculator')
        && compare.navBeforeCards === true && (compare.sources === 0 || compare.navBeforeSources === true)
        && compare.internalLinks > 0 && compare.variants >= 1,
      JSON.stringify({ nav: navHrefs, beforeCards: compare.navBeforeCards, beforeSources: compare.navBeforeSources, variants: compare.variants, links: compare.internalLinks }),
    )
    await closeChat()

    // 3) «привет» → приветствие ИИ + варианты; 12 ГБ VRAM → ИИ про калькулятор, навигация /calculator и /learn/local.
    const greeting = await openStubChat('привет')
    await closeChat()
    const memory = await openStubChat('Какая модель запустится на 12 ГБ VRAM?')
    const greetingNav = greeting.nav.map(item => item.href)
    const memoryNav = memory.nav.map(item => item.href)
    const greetingOk = greeting.intent === 'greeting' && greeting.route === 'generated' && greeting.hasError === false
      && greeting.text.length > 25 && /здравствуй|привет|помощник|помогу|подбер|спросите|задайте/i.test(greeting.text)
      && greeting.nav.length >= 2 && greeting.nav.length <= 4
      && greetingNav.includes('#/models') && greetingNav.includes('#/calculator')
      && greeting.badges.includes('Ответ ИИ') && !greeting.badges.some(label => /вне тематики|недостаточно данных|ошибк/i.test(label))
    const memoryOk = memory.intent === 'memory' && memory.route === 'generated' && memory.hasError === false
      && /калькулятор/i.test(memory.text)
      && memory.nav.length >= 2 && memory.nav.length <= 4
      && memoryNav.includes('#/calculator') && memoryNav.includes('#/learn/local')
      && memory.badges.includes('Ответ ИИ') && memory.badges.includes('Нужно уточнить')
      && !memory.badges.some(label => /вне тематики|недостаточно данных|ошибк/i.test(label))
      && !memory.badgeClasses.some(cls => /is-warn|is-error/.test(cls))
    check(
      'помощник: «привет» → приветствие ИИ и «Куда перейти»; 12 ГБ VRAM → ИИ про калькулятор, навигация /calculator и /learn/local, нейтральные статусы',
      greetingOk && memoryOk,
      JSON.stringify({
        greeting: { intent: greeting.intent, route: greeting.route, badges: greeting.badges, text: greeting.text.slice(0, 110), nav: greetingNav },
        memory: { intent: memory.intent, route: memory.route, badges: memory.badges, text: memory.text.slice(0, 150), nav: memoryNav },
      }),
    )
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
