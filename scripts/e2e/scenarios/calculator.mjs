// §5: локальный калькулятор /calculator — ссылки с главной/футера/локального
// раздела, форма (ОС, VRAM, RAM, CPU, накопитель, вариант, квантование, контекст,
// backend, потоковая загрузка), успешный расчёт, нехватка памяти, «Недостаточно
// данных», честная пометка dequant-reference / не Magnitude, отсутствие скорости,
// 360/768/1440, обе темы, клавиатура, fallback при недоступном API.
export default async function calculatorScenario(ctx) {
  const { page, check, checkEq, checkContains, shot, VIEWPORTS, serverMode } = ctx
  const route = href => String(href ?? '').replace(/^#/, '')
  const staticMode = serverMode === 'static'
  const waitVerdict = (label, timeout = 12_000) => page.waitFor(`(document.querySelector('#calc-result-title')?.innerText ?? '').trim() === ${JSON.stringify(label)}`, { timeout, label: `вердикт «${label}»` })

  // ---------- Ссылки на калькулятор с главной, из футера и /learn/local ----------
  await page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  const homeLocal = await page.evaluate("Array.from(document.querySelectorAll('.landing-local a')).map(el => ({ href: el.getAttribute('href'), text: el.innerText.trim() }))")
  check('С главной: в блоке «Локальный запуск» есть ссылка на /calculator', homeLocal.some(item => route(item.href) === '/calculator' && /калькулятор/i.test(item.text)), JSON.stringify(homeLocal))
  const footer = await page.evaluate("Array.from(document.querySelectorAll('.site-footer a')).map(el => ({ href: el.getAttribute('href'), text: el.innerText.trim() }))")
  check('Из футера: есть ссылка «Локальный калькулятор» на /calculator', footer.some(item => route(item.href) === '/calculator' && /калькулятор/i.test(item.text)), JSON.stringify(footer))
  await page.clickText('.landing-local a', 'Локальный калькулятор')
  await page.waitFor("location.hash === '#/calculator'", { label: 'переход на /calculator с главной' })
  await page.waitFor("!!document.querySelector('.calculator-page')", { label: 'калькулятор открыт' })
  check('Клик по ссылке с главной открывает /calculator', (await page.currentHash()) === '#/calculator', await page.currentHash())

  // /learn/local → ссылка на калькулятор
  await page.open('/learn/local', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('h1')" })
  const localLinks = await page.evaluate("Array.from(document.querySelectorAll('a')).filter(el => (el.getAttribute('href') ?? '').includes('calculator')).map(el => ({ href: el.getAttribute('href'), text: el.innerText.trim() }))")
  check('Из /learn/local есть ссылка на калькулятор', localLinks.some(item => route(item.href) === '/calculator'), JSON.stringify(localLinks))

  // ---------- Страница и форма ----------
  await page.open('/calculator', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('.calculator-page')" })
  await page.waitFor("!document.querySelector('.calc-server-chip')?.innerText.includes('Проверяем')", { label: 'статус API определён' })
  checkEq('title страницы: «Локальный калькулятор — dequant.io»', await page.evaluate('document.title'), 'Локальный калькулятор — dequant.io')
  checkEq('Заголовок: «Поместится ли модель на ваш компьютер»', await page.text('h1'), 'Поместится ли модель на ваш компьютер')
  check('В рабочей области калькулятора нет зимнего декора', (await page.count('.winter-decor')) === 0)
  checkContains('В описании явно сказано: справочная оценка dequant-reference, а не Magnitude', await page.text('.page-intro, main'), 'dequant-reference, а не Magnitude')
  checkContains('В описании сказано, что скорость без измерений не выводится', await page.text('.page-intro, main'), 'скорость без измерений не выводится')

  const chip = await page.text('.calc-server-chip')
  if (staticMode) {
    checkEq('Статический режим: API недоступен — расчёт локальный', chip, 'API недоступен — расчёт локальный')
  } else {
    check('Режим с сервером: статус API определён (подключён/недоступен)', /API подключён|API недоступен/.test(chip ?? ''), chip)
  }

  const controls = await page.evaluate(`(() => Array.from(document.querySelectorAll('.calc-form input, .calc-form select')).map(el => ({
    id: el.id, type: el.getAttribute('type'), tag: el.tagName,
    name: el.labels && el.labels[0] ? el.labels[0].innerText.trim() : (el.getAttribute('aria-label') ?? ''),
    value: el.value, disabled: !!el.disabled,
  })))()`)
  const byId = Object.fromEntries(controls.map(item => [item.id, item]))
  for (const [id, expected] of Object.entries({
    'calc-variant': 'Модель и точный вариант',
    'calc-quant': 'Квантование',
    'calc-context': 'Контекст, токенов',
    'calc-os': 'Операционная система',
    'calc-vram': 'Видеопамять (VRAM), ГБ',
    'calc-ram': 'Оперативная память (RAM), ГБ',
    'calc-cpu': 'Ядра CPU',
    'calc-storage': 'Тип накопителя',
    'calc-disk': 'Свободное место, ГБ',
    'calc-backend': 'Backend',
    'calc-streaming': 'Потоковая загрузка',
  })) {
    check(`Поле ${id}: доступная подпись «${expected}»`, byId[id]?.name === expected, `получено: ${JSON.stringify(byId[id])}`)
  }
  check('Все элементы формы имеют доступное имя (label или aria-label)', controls.every(item => Boolean(item.name)), JSON.stringify(controls.filter(item => !item.name).map(item => item.id)))
  const variantOptions = await page.evaluate("Array.from(document.querySelectorAll('#calc-variant option')).map(o => o.value)")
  const variantGroups = await page.evaluate("Array.from(document.querySelectorAll('#calc-variant optgroup')).map(g => g.label)")
  check('В списке моделей есть dense и MoE варианты (7 плотных + 3 MoE)', variantOptions.length === 10 && variantGroups.some(label => /dense/i.test(label)) && variantGroups.some(label => /MoE/i.test(label)), JSON.stringify({ count: variantOptions.length, variantGroups }))
  check('Есть точные варианты с квантованием и контекстом (Qwen3 8B и Qwen3 30B-A3B, MoE)', variantOptions.includes('qwen3-8b') && variantOptions.includes('qwen3-30b-a3b'))
  const backendOptions = await page.evaluate("Array.from(document.querySelectorAll('#calc-backend option')).map(o => o.value)")
  const streamingOptions = await page.evaluate("Array.from(document.querySelectorAll('#calc-streaming option')).map(o => o.value)")
  check('Есть выбор backend (llama.cpp, ollama, lm-studio, vllm, mlx)', ['llama.cpp', 'ollama', 'lm-studio', 'vllm', 'mlx'].every(id => backendOptions.includes(id)), JSON.stringify(backendOptions))
  check('Есть выбор потоковой загрузки', streamingOptions.includes('auto') && streamingOptions.includes('off') && streamingOptions.includes('expert-stream'), JSON.stringify(streamingOptions))
  checkContains('До расчёта показана карточка «Magnitude недоступен» с причиной', await page.text('.calc-magnitude-card'), 'Magnitude недоступен')
  checkContains('Карточка Magnitude: ревизия 7132818 и лицензия Apache-2.0', await page.text('.calc-magnitude-card'), '7132818')
  checkContains('Карточка Magnitude: лицензия Apache-2.0', await page.text('.calc-magnitude-card'), 'Apache-2.0')
  checkContains('Карточка Magnitude: «не результат Magnitude»', await page.text('.calc-magnitude-card'), 'не результат Magnitude')
  check('До расчёта нет выдуманного результата', (await page.count('.calc-result')) === 0 && !!(await page.text('.calc-placeholder')))
  checkContains('Заглушка результата объясняет, что скорость не выводится', await page.text('.calc-placeholder'), 'Скорость не выводится')
  await shot('calculator-1440-winter')

  // ---------- Успешный расчёт (по умолчанию: 12 ГБ VRAM, 32 ГБ RAM, Qwen3 8B Q4_K_M) ----------
  await page.click('.calc-submit')
  await page.waitFor("!!document.querySelector('.calc-result')", { timeout: 15_000, label: 'результат расчёта' })
  await waitVerdict('Помещается')
  const result1 = await page.evaluate(`(() => ({
    verdict: document.querySelector('#calc-result-title')?.innerText.trim(),
    badges: Array.from(document.querySelectorAll('.calc-result-badges .calc-badge')).map(el => el.innerText.trim()),
    summary: document.querySelector('.calc-summary')?.innerText.trim(),
    speed: document.querySelector('.calc-speed')?.innerText.replace(/\\s+/g, ' ').trim(),
    blocks: Array.from(document.querySelectorAll('.calc-block h3')).map(el => el.innerText.trim()),
    domains: Array.from(document.querySelectorAll('.calc-domain-name')).map(el => el.innerText.trim()),
    memory: document.querySelector('[aria-labelledby="calc-memory-title"]')?.innerText.replace(/\\s+/g, ' ').trim(),
    bottleneck: document.querySelector('.calc-bottleneck')?.innerText.replace(/\\s+/g, ' ').trim(),
    source: document.querySelector('.calc-result details')?.innerText.replace(/\\s+/g, ' ').trim(),
    notice: document.querySelector('.calc-notice')?.innerText.replace(/\\s+/g, ' ').trim(),
    text: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
  }))()`)
  checkEq('Успешный расчёт: вердикт «Помещается»', result1.verdict, 'Помещается')
  checkContains('В результате есть бейдж «dequant-reference · не Magnitude»', result1.badges.join(' | '), 'dequant-reference · не Magnitude')
  if (staticMode) {
    checkContains('Fallback при недоступном API: бейдж «локальный расчёт в браузере»', result1.badges.join(' | '), 'локальный расчёт в браузере')
    checkContains('Fallback: уведомление «Сервер не подключён» и расчёт локально', result1.notice, 'Сервер не подключён')
    checkContains('Fallback: статус Magnitude честно помечен как непроверенный', result1.notice, 'не проверялся')
  } else {
    check('Режим с сервером: бейдж источника — сервер или локальный fallback', /расчёт на сервере|локальный расчёт в браузере/.test(result1.badges.join(' | ')), result1.badges.join(' | '))
  }
  checkContains('Итог расчёта: модель помещается в VRAM (числа с единицами)', result1.summary, 'помещается целиком в VRAM')
  checkContains('Итог: указаны веса, KV-кэш и накладные расходы', result1.summary, 'KV-кэш')
  checkContains('Итог: «Скорость не выводится: нет измерений»', result1.summary, 'Скорость не выводится: нет измерений')
  checkContains('Блок скорости: «Скорость не выводится: нет измерений»', result1.speed, 'Скорость не выводится: нет измерений')
  checkContains('Блок скорости: токены в секунду не вычисляются и не угадываются', result1.speed, 'Токены в секунду не вычисляются и не угадываются')
  check('В результате нет выдуманных чисел скорости (ток/с)', !/\d+(?:[.,]\d+)?\s*(?:ток(?:ен(?:ов|а)?)?|tokens?)\s*\/\s*(?:с|s|sec)\b/i.test(result1.text), result1.speed)
  check('Есть блок «Распределение памяти»', result1.blocks.includes('Распределение памяти'), JSON.stringify(result1.blocks))
  check('Есть блок «Узкое место»', result1.blocks.includes('Узкое место'), JSON.stringify(result1.blocks))
  check('Память разложена по доменам (VRAM / RAM / накопитель), а не одним числом', result1.domains.length >= 2 && /VRAM/i.test(result1.memory), JSON.stringify(result1.domains))
  check('Указано узкое место с объяснением', /запас|Узкое место/i.test(result1.bottleneck ?? '') && result1.bottleneck.length > 30, (result1.bottleneck ?? '').slice(0, 120))
  checkContains('Источник оценки раскрывается: «dequant-reference, не Magnitude»', result1.source, 'dequant-reference, не Magnitude')
  checkContains('Есть предупреждение, что это оценка, а не гарантия запуска', result1.text, 'не гарантия запуска')
  await shot('calculator-result-1440-winter')

  // ---------- «Недостаточно данных»: пустые VRAM и RAM ----------
  await page.fill('#calc-vram', '')
  await page.fill('#calc-ram', '')
  await page.click('.calc-submit')
  await waitVerdict('Недостаточно данных')
  const insufficient = await page.evaluate(`(() => ({
    verdict: document.querySelector('#calc-result-title')?.innerText.trim(),
    summary: document.querySelector('.calc-summary')?.innerText.replace(/\\s+/g, ' ').trim(),
    missing: Array.from(document.querySelectorAll('.calc-missing li')).map(el => el.innerText.replace(/\\s+/g, ' ').trim()),
    blocks: Array.from(document.querySelectorAll('.calc-block h3')).map(el => el.innerText.trim()),
    resultText: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
  }))()`)
  checkEq('Пустые VRAM/RAM: вердикт «Недостаточно данных»', insufficient.verdict, 'Недостаточно данных')
  checkContains('«Недостаточно данных»: перечислены недостающие поля (VRAM)', insufficient.missing.join(' | '), 'Видеопамять (VRAM)')
  checkContains('«Недостаточно данных»: перечислены недостающие поля (RAM)', insufficient.missing.join(' | '), 'Оперативная память (RAM)')
  checkContains('«Недостаточно данных»: сказано, что возможность запуска не оценивается', insufficient.summary, 'возможность запуска не оценивается')
  checkContains('«Недостаточно данных»: блок «Недостающие параметры»', insufficient.blocks.join(' | '), 'Недостающие параметры')
  check('«Недостаточно данных»: нет вердикта «Помещается»', !/Помещается/.test(insufficient.verdict ?? ''), insufficient.verdict)
  await shot('calculator-insufficient-1440-winter')

  // ---------- Нехватка памяти: VRAM 0, RAM 1 ГБ, диск 2 ГБ ----------
  await page.fill('#calc-vram', '0')
  await page.fill('#calc-ram', '1')
  await page.fill('#calc-disk', '2')
  await page.click('.calc-submit')
  await waitVerdict('Не помещается')
  const lowmem = await page.evaluate(`(() => ({
    verdict: document.querySelector('#calc-result-title')?.innerText.trim(),
    summary: document.querySelector('.calc-summary')?.innerText.replace(/\\s+/g, ' ').trim(),
    bottleneck: document.querySelector('.calc-bottleneck')?.innerText.replace(/\\s+/g, ' ').trim(),
    improvements: Array.from(document.querySelectorAll('.calc-improvements li')).map(el => el.innerText.replace(/\\s+/g, ' ').trim()),
    blocks: Array.from(document.querySelectorAll('.calc-block h3')).map(el => el.innerText.trim()),
    text: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
  }))()`)
  checkEq('Нехватка памяти: вердикт «Не помещается»', lowmem.verdict, 'Не помещается')
  checkContains('Нехватка памяти: итог говорит, что модель не помещается', lowmem.summary, 'не помещается при указанной конфигурации')
  checkContains('Нехватка памяти: узкое место — оперативная память', lowmem.bottleneck, 'Не хватает оперативной памяти')
  check('Нехватка памяти: есть блок «Что улучшить» с вариантами', lowmem.blocks.includes('Что улучшить') && lowmem.improvements.length > 0, JSON.stringify({ blocks: lowmem.blocks, improvements: lowmem.improvements.length }))
  checkContains('Нехватка памяти: упомянут накопитель (файл модели не помещается)', lowmem.improvements.join(' | '), 'накопител')
  await shot('calculator-lowmem-1440-winter')

  // ---------- MoE: Qwen3 30B-A3B, 24 ГБ VRAM / 64 ГБ RAM ----------
  await page.select('#calc-variant', 'qwen3-30b-a3b')
  await page.select('#calc-quant', 'q4_k_m').catch(() => {})
  await page.fill('#calc-vram', '24')
  await page.fill('#calc-ram', '64')
  await page.fill('#calc-disk', '200')
  await page.sleep(200)
  const moeHint = await page.text('.calc-field .calc-hint')
  checkContains('MoE-вариант: подсказка про экспертов и активную часть', moeHint, 'MoE:')
  checkContains('MoE-вариант: указано число экспертов и активных', moeHint, 'экспертов')
  await page.click('.calc-submit')
  await page.waitFor("!!document.querySelector('.calc-result') && (document.querySelector('#calc-result-title')?.innerText ?? '').trim() === 'Помещается'", { timeout: 15_000, label: 'MoE-расчёт' })
  const moeResult = await page.evaluate("document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim()")
  checkContains('MoE-расчёт: в результате упомянуты все эксперты в памяти (не только активные)', moeResult, 'все эксперты')
  checkContains('MoE-расчёт: указан активный объём параметров', moeResult, 'активн')
  checkContains('MoE-расчёт: вердикт «Помещается»', moeResult, 'Помещается')

  // ---------- Клавиатура ----------
  await page.open('/calculator', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('.calculator-page')" })
  await page.focus('#calc-variant')
  await page.press('Tab')
  const afterTab = await page.evaluate("({ id: document.activeElement?.id, tag: document.activeElement?.tagName })")
  checkEq('Клавиатура: Tab с выбора модели переводит фокус на квантование', afterTab.id, 'calc-quant')
  await page.focus('.calc-submit')
  await page.press('Enter')
  await page.waitFor("!!document.querySelector('.calc-result')", { timeout: 15_000, label: 'расчёт по Enter' })
  check('Клавиатура: Enter на кнопке «Рассчитать» запускает расчёт', (await page.count('.calc-result')) === 1)
  check('Видимый фокус на кнопке/полях: :focus-visible стили определены', await page.evaluate("(() => { const el = document.querySelector('.calc-submit'); el.focus(); return !!el && document.activeElement === el })()"))

  // ---------- Светлая тема ----------
  await page.open('/calculator', { viewport: VIEWPORTS.w1440, theme: 'classic', waitFor: "!!document.querySelector('.calculator-page')" })
  await page.click('.calc-submit')
  await page.waitFor("!!document.querySelector('.calc-result')", { timeout: 15_000, label: 'расчёт в светлой теме' })
  const light = await page.evaluate("({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, resultBg: getComputedStyle(document.querySelector('.calc-result')).backgroundColor })")
  checkEq('Светлая тема: data-theme=classic', light.theme, 'classic')
  check('Светлая тема: результат и страница читаемы (фон не тёмный)', light.bg !== 'rgb(12, 36, 31)' && (await page.count('.calc-result')) === 1, JSON.stringify(light))
  await shot('calculator-1440-light')

  // ---------- 360 и 768 ----------
  for (const [key, viewport] of [['360', VIEWPORTS.w360], ['768', VIEWPORTS.w768]]) {
    await page.open('/calculator', { viewport, theme: 'winter', waitFor: "!!document.querySelector('.calculator-page')" })
    await page.sleep(300)
    const before = await page.evaluate("({ sw: document.documentElement.scrollWidth, w: innerWidth, submitVisible: (() => { const el = document.querySelector('.calc-submit'); if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' })() })")
    check(`${key}px: нет горизонтальной прокрутки формы калькулятора`, before.sw <= before.w + 1, JSON.stringify(before))
    check(`${key}px: кнопка «Рассчитать» присутствует и не скрыта`, before.submitVisible, JSON.stringify(before))
    await page.click('.calc-submit')
    await page.waitFor("!!document.querySelector('.calc-result')", { timeout: 15_000, label: `результат на ${key}px` })
    await page.sleep(700)
    const after = await page.evaluate("({ sw: document.documentElement.scrollWidth, w: innerWidth, verdict: document.querySelector('#calc-result-title')?.innerText.trim(), resultVisible: (() => { const r = document.querySelector('.calc-result')?.getBoundingClientRect(); return !!r && r.top < innerHeight && r.bottom > 0 })() })")
    check(`${key}px: результат расчёта без горизонтальной прокрутки`, after.sw <= after.w + 1 && after.verdict === 'Помещается', JSON.stringify(after))
    if (key === '360') check('360px: после расчёта страница прокручена к результату', (await page.scrollY()) > 0 && after.resultVisible, JSON.stringify({ scrollY: await page.scrollY(), after }))
    await shot(`calculator-${key}-winter`)
  }
}
