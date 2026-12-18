// CDP-харнесс без внешних зависимостей: запуск headless Chrome, подключение
// через встроенный WebSocket (Node 22.4+/26), ожидания, ввод, скриншоты.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import net from 'node:net'

const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const sleep = (ms) => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

export { sleep }

export async function getFreePort(host = '127.0.0.1') {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, host, () => {
      const address = srv.address()
      const port = typeof address === 'object' && address ? address.port : 0
      srv.close(() => resolvePort(port))
    })
  })
}

function fetchJson(url, timeout = 1500) {
  return new Promise((resolveFetch, reject) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    fetch(url, { signal: controller.signal })
      .then(async response => {
        clearTimeout(timer)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        resolveFetch(await response.json())
      })
      .catch(error => { clearTimeout(timer); reject(error) })
  })
}

export async function launchChrome({ port, profileDir, width = 1440, height = 900, headless = true, chromePath = CHROME_PATH, extraArgs = [] }) {
  if (!existsSync(chromePath)) throw new Error(`Chrome не найден: ${chromePath}. Задайте CHROME_PATH.`)
  if (!existsSync(profileDir)) mkdirSync(profileDir, { recursive: true })
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-translate',
    '--disable-default-apps',
    '--disable-popup-blocking',
    '--disable-features=Translate,MediaRouter,OptimizationHints,InterestFeedContentSuggestions',
    '--hide-scrollbars',
    '--mute-audio',
    '--force-device-scale-factor=1',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    `--window-size=${width},${height}`,
    ...(headless ? ['--headless=new'] : []),
    ...extraArgs,
    'about:blank',
  ]
  const proc = spawn(chromePath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let stderr = ''
  proc.stderr?.on('data', chunk => { stderr += String(chunk) })
  proc.stdout?.on('data', () => {})
  const startedAt = Date.now()
  let version = null
  while (Date.now() - startedAt < 25_000) {
    if (proc.exitCode !== null) throw new Error(`Chrome завершился до подключения (код ${proc.exitCode}). stderr:\n${stderr.slice(-2000)}`)
    try {
      version = await fetchJson(`http://127.0.0.1:${port}/json/version`, 1000)
      break
    } catch { await sleep(150) }
  }
  if (!version) throw new Error(`Chrome не открыл remote debugging порт ${port}. stderr:\n${stderr.slice(-2000)}`)
  return {
    proc, port, profileDir, version,
    stderr: () => stderr,
  }
}

export function killChrome(launched) {
  if (!launched) return
  const pid = launched.proc?.pid
  if (pid && launched.proc.exitCode === null) {
    if (process.platform === 'win32') {
      try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch { /* ignore */ }
    } else {
      try { launched.proc.kill('SIGKILL') } catch { /* ignore */ }
    }
  }
  const profileDir = launched.profileDir
  if (profileDir) {
    // Chrome может ещё держать файлы профиля — удаляем с повторами.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try { rmSync(profileDir, { recursive: true, force: true }); break } catch { spawnSync(process.platform === 'win32' ? 'cmd' : 'sleep', process.platform === 'win32' ? ['/c', 'timeout', '/t', '1', '/nobreak', '>nul'] : ['1'], { stdio: 'ignore', windowsHide: true }) }
    }
  }
}

const KEY_MAP = {
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
}

const MODIFIER_BITS = { alt: 1, ctrl: 2, meta: 4, shift: 8 }

export class Cdp {
  constructor(wsUrl, { artifactsDir, baseUrl, label = 'e2e' } = {}) {
    this.wsUrl = wsUrl
    this.artifactsDir = artifactsDir
    this.baseUrl = baseUrl
    this.label = label
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    this.consoleEntries = []
    this.exceptions = []
    this.logEntries = []
    this.initScriptId = null
    this.openCounter = 0
    this.viewport = null
    this.ready = new Promise((resolveReady, rejectReady) => {
      this.ws = new WebSocket(wsUrl)
      this.ws.addEventListener('open', () => resolveReady())
      this.ws.addEventListener('error', event => rejectReady(new Error(`WebSocket error: ${event?.message ?? 'unknown'}`)))
      this.ws.addEventListener('message', event => this.#onMessage(event))
      this.ws.addEventListener('close', () => {
        for (const { reject } of this.pending.values()) reject(new Error('CDP connection closed'))
        this.pending.clear()
      })
    })
  }

  static async connect({ port, artifactsDir, baseUrl, label = 'e2e' }) {
    const startedAt = Date.now()
    let target = null
    while (Date.now() - startedAt < 15_000) {
      try {
        const list = await fetchJson(`http://127.0.0.1:${port}/json/list`, 1000)
        target = list.find(item => item.type === 'page' && item.webSocketDebuggerUrl)
        if (target) break
      } catch { /* retry */ }
      await sleep(120)
    }
    if (!target) throw new Error('Не найден page-target Chrome для CDP')
    const cdp = new Cdp(target.webSocketDebuggerUrl, { artifactsDir, baseUrl, label })
    await cdp.ready
    return cdp
  }

  #onMessage(event) {
    let message
    try { message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data)) } catch { return }
    if (message.id) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message ?? JSON.stringify(message.error)}`))
      else pending.resolve(message.result ?? {})
      return
    }
    const method = message.method
    const params = message.params ?? {}
    if (method === 'Runtime.consoleAPICalled') {
      const text = params.args?.map(arg => arg.value ?? arg.description ?? arg.unserializableValue ?? '').join(' ')
      this.consoleEntries.push({ type: params.type, text, at: Date.now() })
      if (params.type === 'error') this.exceptions.push({ kind: 'console.error', text, at: Date.now() })
    } else if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails ?? {}
      const text = details.exception?.description ?? details.text ?? 'exception'
      this.exceptions.push({ kind: 'exception', text, at: Date.now() })
    } else if (method === 'Log.entryAdded') {
      const entry = params.entry ?? {}
      this.logEntries.push({ level: entry.level, source: entry.source, text: entry.text, url: entry.url, at: Date.now() })
    } else if (method === 'Page.javascriptDialogOpening') {
      this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
    }
    const handlers = this.listeners.get(method)
    if (handlers) for (const handler of [...handlers]) { try { handler(params) } catch { /* ignore */ } }
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set())
    this.listeners.get(method).add(handler)
    return () => this.listeners.get(method)?.delete(handler)
  }

  send(method, params = {}, timeout = 20_000) {
    return new Promise((resolveSend, rejectSend) => {
      const id = this.nextId++
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectSend(new Error(`${method}: таймаут ${timeout} мс`))
      }, timeout)
      this.pending.set(id, {
        method,
        resolve: value => { clearTimeout(timer); resolveSend(value) },
        reject: error => { clearTimeout(timer); rejectSend(error) },
      })
      try {
        this.ws.send(JSON.stringify({ id, method, params }))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        rejectSend(error)
      }
    })
  }

  async init({ blockedUrls = ['https://*'] } = {}) {
    await Promise.all([
      this.send('Page.enable'),
      this.send('Runtime.enable'),
      this.send('Log.enable'),
      this.send('Network.enable'),
    ])
    // В headless-окне документ по умолчанию считается нефокусированным:
    // эмуляция фокуса включает :focus-visible, document.hasFocus() и
    // полноценные анимации закрытия, как в обычном браузере.
    try { await this.send('Emulation.setFocusEmulationEnabled', { enabled: true }) } catch { /* не критично */ }
    try { await this.send('Page.bringToFront') } catch { /* не критично */ }
    if (blockedUrls.length) {
      try { await this.send('Network.setBlockedURLs', { urls: blockedUrls }) } catch { /* не критично */ }
    }
    await this.setMedia({ reducedMotion: false })
    return this
  }

  async close() {
    try { this.ws.close() } catch { /* ignore */ }
    await sleep(50)
  }

  clearDiagnostics() {
    this.consoleEntries = []
    this.exceptions = []
    this.logEntries = []
  }

  /** Ошибки страницы: необработанные исключения + console.error (без сетевых шумов). */
  pageErrors({ includeNetwork = false } = {}) {
    const errors = this.exceptions.map(entry => `${entry.kind}: ${entry.text}`)
    for (const entry of this.logEntries) {
      if (entry.level !== 'error') continue
      if (entry.source === 'network' && !includeNetwork) continue
      errors.push(`log(${entry.source}): ${entry.text}${entry.url ? ` [${entry.url}]` : ''}`)
    }
    return errors
  }

  networkErrors() {
    return this.logEntries.filter(entry => entry.source === 'network' && entry.level === 'error').map(entry => `${entry.text}${entry.url ? ` [${entry.url}]` : ''}`)
  }

  // ---------- навигация ----------

  async setInitScript(source) {
    if (this.initScriptId) {
      try { await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.initScriptId }) } catch { /* ignore */ }
      this.initScriptId = null
    }
    if (source) {
      const result = await this.send('Page.addScriptToEvaluateOnNewDocument', { source })
      this.initScriptId = result.identifier ?? null
    }
  }

  async waitReady({ timeout = 12_000 } = {}) {
    await this.waitFor("document.readyState === 'complete' && !!document.querySelector('#root') && document.querySelector('#root').children.length > 0", { timeout, label: 'приложение смонтировано' })
    try { await this.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true', { timeout: 4000 }) } catch { /* ignore */ }
  }

  /**
   * Полная загрузка приложения по hash-маршруту с чистым localStorage и темой.
   * query-параметр перед # гарантирует новую загрузку документа, а не hashchange.
   */
  async open(route = '/', options = {}) {
    const { theme = 'winter', seed = {}, reducedMotion = false, timeout = 12_000, viewport, waitFor: waitExpression, waitForText: waitText } = options
    if (viewport) await this.setViewport(viewport)
    await this.setMedia({ reducedMotion })
    if (this.baseUrl) {
      try { await this.send('Storage.clearDataForOrigin', { origin: this.baseUrl, storageTypes: 'local_storage,indexeddb,cache_storage,service_workers' }) } catch { /* ignore */ }
    }
    this.openCounter += 1
    const token = `${this.label}-${Date.now()}-${this.openCounter}`
    const seedEntries = { 'aitbc-theme': theme, ...seed }
    const init = `(() => { try {
      if (window.name === ${JSON.stringify(token)}) return;
      window.name = ${JSON.stringify(token)};
      localStorage.clear();
      const seed = ${JSON.stringify(seedEntries)};
      for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch (error) {} })();`
    await this.setInitScript(init)
    const target = `${this.baseUrl}/?e2e=${encodeURIComponent(token)}#${route}`
    await this.send('Page.navigate', { url: target })
    await this.waitReady({ timeout })
    if (waitExpression) await this.waitFor(waitExpression, { timeout, label: `open(${route})` })
    if (waitText) await this.waitForText(waitText, { timeout, label: `open(${route}) текст` })
    return this
  }

  /** Перезагрузка текущего документа (window.name сохраняется, seed не перезаписывает localStorage). */
  async reload({ timeout = 12_000 } = {}) {
    await this.send('Page.reload', { ignoreCache: true })
    await this.waitReady({ timeout })
  }

  /** Переход внутри SPA (hashchange), как по ссылке. */
  async goto(route, { timeout = 8000, waitFor: waitExpression } = {}) {
    const hash = route.startsWith('#') ? route : `#${route}`
    await this.evaluate(`(() => { location.hash = ${JSON.stringify(hash)}; return location.hash })()`)
    await this.waitFor(`location.hash === ${JSON.stringify(hash)}`, { timeout, label: `hash ${hash}` })
    await sleep(120)
    if (waitExpression) await this.waitFor(waitExpression, { timeout, label: `goto(${route})` })
    await this.waitReady({ timeout })
    return this
  }

  async currentHash() {
    return this.evaluate('location.hash')
  }

  // ---------- эмуляция ----------

  async setViewport({ width, height, mobile, deviceScaleFactor = 1 }) {
    this.viewport = { width, height }
    await this.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor,
      mobile: mobile ?? width <= 560,
      screenWidth: width, screenHeight: height,
    })
    return this
  }

  async setMedia({ reducedMotion = false, colorScheme } = {}) {
    const features = [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }]
    if (colorScheme) features.push({ name: 'prefers-color-scheme', value: colorScheme })
    await this.send('Emulation.setEmulatedMedia', { features })
    return this
  }

  // ---------- ожидания ----------

  async waitFor(expression, { timeout = 8000, interval = 60, label } = {}) {
    const startedAt = Date.now()
    let lastError = null
    while (Date.now() - startedAt < timeout) {
      try {
        const value = await this.evaluate(`Boolean(${expression})`)
        if (value) return true
      } catch (error) { lastError = error }
      await sleep(interval)
    }
    const why = lastError ? ` Последняя ошибка: ${lastError.message}` : ''
    throw new Error(`waitFor не дождался: ${label ?? expression} (${timeout} мс).${why}`)
  }

  async waitForText(text, { selector = 'body', timeout = 8000, label } = {}) {
    const needle = JSON.stringify(text)
    const target = JSON.stringify(selector)
    return this.waitFor(`(document.querySelector(${target})?.innerText ?? '').includes(${needle})`, { timeout, label: label ?? `текст «${text}» в ${selector}` })
  }

  async waitForGone(selector, { timeout = 6000, label } = {}) {
    return this.waitFor(`!document.querySelector(${JSON.stringify(selector)})`, { timeout, label: label ?? `${selector} исчез` })
  }

  async waitForCount(selector, count, { timeout = 8000, label } = {}) {
    return this.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${Number(count)}`, { timeout, label: label ?? `${selector} × ${count}` })
  }

  /** Ждёт, пока условие станет истинным, и возвращает значение выражения. */
  async waitForValue(expression, { timeout = 8000, interval = 80, label } = {}) {
    const startedAt = Date.now()
    let last
    while (Date.now() - startedAt < timeout) {
      try {
        last = await this.evaluate(expression)
        if (last) return last
      } catch { /* retry */ }
      await sleep(interval)
    }
    throw new Error(`waitForValue не дождался: ${label ?? expression} (${timeout} мс), последнее=${JSON.stringify(last)}`)
  }

  // ---------- evaluate ----------

  async evaluate(expression, { awaitPromise = true, returnByValue = true, timeout = 20_000 } = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression, awaitPromise, returnByValue, userGesture: true, timeout,
    }, timeout + 2000)
    if (result.exceptionDetails) {
      const details = result.exceptionDetails
      const message = details.exception?.description ?? details.text ?? 'Runtime.evaluate error'
      throw new Error(message)
    }
    return result.result?.value
  }

  /** Значение JSON-сериализуемого выражения. */
  async json(expression) {
    return this.evaluate(`JSON.stringify(${expression})`).then(value => (value === undefined ? undefined : JSON.parse(value)))
  }

  async exists(selector) {
    return this.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)
  }

  async count(selector) {
    return this.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
  }

  async text(selector, { index = 0 } = {}) {
    return this.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; return el ? (el.innerText ?? el.textContent ?? '').trim() : null })()`)
  }

  async texts(selector) {
    return this.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map(el => (el.innerText ?? el.textContent ?? '').trim())`)
  }

  async attr(selector, name, { index = 0 } = {}) {
    return this.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; return el ? el.getAttribute(${JSON.stringify(name)}) : null })()`)
  }

  async attrAll(selector, name) {
    return this.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map(el => el.getAttribute(${JSON.stringify(name)}))`)
  }

  async prop(selector, name, { index = 0 } = {}) {
    return this.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; return el ? el[${JSON.stringify(name)}] : null })()`)
  }

  async style(selector, property, { index = 0 } = {}) {
    return this.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; return el ? getComputedStyle(el)[${JSON.stringify(property)}] : null })()`)
  }

  async active() {
    return this.json(`(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { tag: 'BODY', isBody: true, inDialog: false, inCompare: false, inOverlay: false, inDrawer: false };
      return {
        tag: el.tagName,
        id: el.id || '',
        cls: typeof el.className === 'string' ? el.className : '',
        label: el.getAttribute('aria-label') || '',
        text: (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 80),
        isBody: false,
        inDialog: !!el.closest('[role="dialog"]'),
        inCompare: !!el.closest('.compare-dialog'),
        inOverlay: !!el.closest('.model-modal-panel'),
        inDrawer: !!el.closest('.filter-drawer-panel'),
      };
    })()`)
  }

  async scrollY() {
    return this.evaluate('window.scrollY')
  }

  async sleep(ms) {
    await sleep(ms)
  }

  async scrollTo(y) {
    await this.evaluate(`window.scrollTo({ top: ${Number(y)}, left: 0, behavior: 'instant' })`)
    await sleep(80)
  }

  async scrollIntoView(selector) {
    await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' }); return !!el })()`)
    await sleep(100)
  }

  // ---------- действия ----------

  async #elementPoint(selector, { index = 0, text = null, exact = false, timeout = 6000, scroll = true } = {}) {
    const startedAt = Date.now()
    let lastInfo = null
    let previousRect = null
    let stableCount = 0
    const locate = () => this.json(`(() => {
      const all = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
      let el = ${text === null ? `all[${Number(index)}] ?? null` : 'null'};
      ${text === null ? '' : `
        const wanted = ${JSON.stringify(text)}.replace(/\\s+/g, ' ').trim();
        el = all.find(candidate => {
          const value = ((candidate.innerText ?? candidate.textContent ?? '') + ' ' + (candidate.getAttribute('aria-label') ?? '')).replace(/\\s+/g, ' ').trim();
          return ${exact ? 'value === wanted' : 'value.includes(wanted)'};
        }) ?? null;
      `}
      if (!el) return { found: false, total: all.length };
      ${scroll ? "el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });" : ''}
      const rect = el.getBoundingClientRect();
      return { found: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, left: rect.left, top: rect.top, width: rect.width, height: rect.height, text: (el.innerText || '').trim().slice(0, 60), disabled: !!el.disabled, total: all.length };
    })()`)
    while (Date.now() - startedAt < timeout) {
      const info = await locate()
      lastInfo = info
      if (info?.found && info.width > 0 && info.height > 0) {
        // Ждём стабилизации позиции: scrollIntoView и reveal-анимации секций
        // могут сдвигать цель на несколько кадров.
        if (previousRect && Math.abs(previousRect.x - info.x) < 2 && Math.abs(previousRect.y - info.y) < 2) {
          stableCount += 1
          if (stableCount >= 2 || !scroll) return info
        } else {
          stableCount = 0
        }
        previousRect = { x: info.x, y: info.y }
      }
      await sleep(90)
    }
    throw new Error(`click: элемент не найден/не видим: ${selector}${text !== null ? ` [текст: ${text}]` : ''} (найдено: ${lastInfo?.total ?? 0})`)
  }

  async clickAt(x, y) {
    const base = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: base.x, y: base.y, button: 'none', buttons: 0 })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: base.x, y: base.y, button: 'left', buttons: 1, clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: base.x, y: base.y, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(90)
  }

  async click(selector, options = {}) {
    const { timeout = 6000, settle = 120, ...rest } = options
    const point = await this.#elementPoint(selector, { timeout, ...rest })
    await this.clickAt(point.x, point.y)
    await sleep(settle)
    return point
  }

  async clickText(selector, text, options = {}) {
    return this.click(selector, { ...options, text })
  }

  async hover(selector, options = {}) {
    const point = await this.#elementPoint(selector, options)
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(point.x), y: Math.round(point.y), button: 'none', buttons: 0 })
    await sleep(80)
  }

  /** Фокус на элементе без клика. */
  async focus(selector, { index = 0 } = {}) {
    const ok = await this.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${Number(index)}]; if (!el) return false; el.focus(); return document.activeElement === el })()`)
    if (!ok) throw new Error(`focus: не удалось сфокусировать ${selector}[${index}]`)
    await sleep(60)
    return this
  }

  /** Установить значение input/textarea через нативный setter + input event (React onChange). */
  async fill(selector, text) {
    const value = JSON.stringify(text)
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('fill: не найден ' + ${JSON.stringify(selector)});
      el.focus();
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, ${value});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return el.value;
    })()`)
    await sleep(80)
    return this
  }

  /** Ввод текста как пользователь: фокус, выделение, Input.insertText (поддерживает кириллицу). */
  async type(selector, text, { clear = true } = {}) {
    await this.click(selector, { settle: 60 })
    if (clear) {
      await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return; try { el.select(); } catch {} if (el.setSelectionRange) el.setSelectionRange(0, el.value.length); })()`)
      await this.press('Backspace')
    }
    await this.send('Input.insertText', { text })
    await sleep(120)
    return this
  }

  async select(selector, value) {
    const ok = await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`)
    if (!ok) throw new Error(`select: не найден ${selector}`)
    await sleep(120)
    return this
  }

  async press(key, { shift = false, ctrl = false, alt = false, meta = false, settle = 70 } = {}) {
    const mapped = KEY_MAP[key]
    if (!mapped) throw new Error(`press: неизвестная клавиша ${key}`)
    const modifiers = (shift ? MODIFIER_BITS.shift : 0) | (ctrl ? MODIFIER_BITS.ctrl : 0) | (alt ? MODIFIER_BITS.alt : 0) | (meta ? MODIFIER_BITS.meta : 0)
    const common = { key: mapped.key, code: mapped.code, windowsVirtualKeyCode: mapped.vk, nativeVirtualKeyCode: mapped.vk, modifiers }
    if (mapped.text) {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', text: mapped.text, unmodifiedText: mapped.text, ...common })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common })
    } else {
      await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...common })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common })
    }
    await sleep(settle)
    return this
  }

  async back({ settle = 200 } = {}) {
    await this.evaluate('history.back()')
    await sleep(settle)
    return this
  }

  // ---------- скриншоты ----------

  async screenshot(name, { fullPage = false } = {}) {
    if (!this.artifactsDir) return null
    mkdirSync(this.artifactsDir, { recursive: true })
    const file = join(this.artifactsDir, name.endsWith('.png') ? name : `${name}.png`)
    mkdirSync(dirname(file), { recursive: true })
    const params = { format: 'png', fromSurface: true, captureBeyondViewport: fullPage }
    if (fullPage) {
      const metrics = await this.send('Page.getLayoutMetrics')
      const size = metrics.cssContentSize ?? metrics.contentSize
      params.clip = { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 }
    }
    const { data } = await this.send('Page.captureScreenshot', params)
    writeFileSync(file, Buffer.from(data, 'base64'))
    return resolve(file)
  }
}
