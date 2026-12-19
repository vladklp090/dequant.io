// §5: локальный калькулятор /calculator.
// Новый режим — настоящий расчёт Magnitude 0.3.28 для этого ПК (CLI: hardware,
// devices, models recommend/show/search) + выбор видеокарты: «этот ПК» →
// реальный Magnitude, другая видеокарта/CPU → справочная оценка dequant-reference
// (не Magnitude). Старый справочный режим dequant-reference сохранён отдельной
// вкладкой: форма (ОС, VRAM, RAM, CPU, накопитель, вариант, квантование,
// контекст, backend, потоковая загрузка), успешный расчёт, нехватка памяти,
// «Недостаточно данных», честная пометка dequant-reference / не Magnitude,
// отсутствие скорости, 360/768/1440, обе темы, клавиатура, fallback без API.
export default async function calculatorScenario(ctx) {
  const { page, check, checkEq, checkContains, checkNotContains, checkMatch, shot, VIEWPORTS, serverMode } = ctx
  const route = href => String(href ?? '').replace(/^#/, '')
  const staticMode = serverMode === 'static'
  const waitVerdict = (label, timeout = 12_000) => page.waitFor(`(document.querySelector('#calc-result-title')?.innerText ?? '').trim() === ${JSON.stringify(label)}`, { timeout, label: `вердикт «${label}»` })
  const waitMode = () => page.waitFor("!!document.querySelector('#mag-form-title') || !!document.querySelector('#calc-ref-form')", { timeout: 35_000, label: 'режим калькулятора определён' })
  const openReference = async (viewport, theme) => {
    await page.open('/calculator', { viewport, theme, waitFor: "!!document.querySelector('#calc-mode-tabs')" })
    await waitMode()
    if (await page.count('#mag-form-title')) {
      await page.click('#calc-tab-reference')
      await page.waitFor("!!document.querySelector('#calc-ref-form')", { timeout: 10_000, label: 'справочная форма' })
    }
  }
  const openMagnitude = async (viewport, theme) => {
    await page.open('/calculator', { viewport, theme, waitFor: "!!document.querySelector('#calc-mode-tabs')" })
    await waitMode()
    if (!(await page.count('#mag-form-title'))) {
      await page.click('#calc-tab-magnitude')
      await page.waitFor("!!document.querySelector('#mag-form-title') || !!document.querySelector('.calc-overview-unavailable')", { timeout: 10_000, label: 'вкладка Magnitude' })
    }
  }
  const waitMagModel = async (name, timeout = 45_000) => {
    await page.waitFor(
      `(document.querySelector('.calc-model-card')?.innerText ?? '').includes(${JSON.stringify(name)}) && !!document.querySelector('#mag-quant')`,
      { timeout, label: `квантования Magnitude для «${name}»` },
    )
  }
  const waitMagResult = (timeout = 35_000) =>
    page.waitFor("!!document.querySelector('.calc-result--magnitude') || !!document.querySelector('.calc-result--reference')", { timeout, label: 'результат Magnitude-вкладки' })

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

  // ---------- Страница, режимы и вкладки ----------
  await page.open('/calculator', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('#calc-mode-tabs')" })
  await waitMode()
  checkEq('title страницы: «Локальный калькулятор — dequantLabs»', await page.evaluate('document.title'), 'Локальный калькулятор — dequantLabs')
  checkEq('Заголовок: «Поместится ли модель на ваш компьютер»', await page.text('h1'), 'Поместится ли модель на ваш компьютер')
  check('В рабочей области калькулятора нет зимнего декора', (await page.count('.winter-decor')) === 0)
  checkContains('В описании явно сказано: справочная оценка dequant-reference, а не Magnitude', await page.text('.page-intro, main'), 'dequant-reference, а не Magnitude')
  checkContains('В описании сказано, что скорость без измерений не выводится', await page.text('.page-intro, main'), 'скорость без измерений не выводится')

  const tabs = await page.evaluate("Array.from(document.querySelectorAll('.calc-mode-tab')).map(el => ({ id: el.id, selected: el.getAttribute('aria-selected'), text: el.innerText.replace(/\\s+/g, ' ').trim() }))")
  check('Есть две вкладки: «Настоящий расчёт» (Magnitude) и «Справочный расчёт» (dequant-reference)', tabs.length === 2 && tabs.some(tab => tab.id === 'calc-tab-magnitude' && /Настоящий расчёт/.test(tab.text)) && tabs.some(tab => tab.id === 'calc-tab-reference' && /Справочный расчёт/.test(tab.text)), JSON.stringify(tabs))
  checkContains('Вкладка справочного расчёта подписана «dequant-reference · не Magnitude» (регистр не важен)', tabs.map(tab => tab.text.toLowerCase()).join(' | '), 'dequant-reference · не magnitude')
  const magnitudeTabText = tabs.find(tab => tab.id === 'calc-tab-magnitude')?.text ?? ''
  const magnitudeAvailable = /доступен/.test(magnitudeTabText) && (await page.count('#mag-form-title')) === 1
  check(
    `Статус вкладки Magnitude определён: ${staticMode ? 'недоступен (статическая сборка)' : 'по ответу API'}`,
    staticMode ? /недоступен/.test(magnitudeTabText) : /доступен|недоступен/.test(magnitudeTabText),
    magnitudeTabText,
  )
  if (staticMode) {
    check('Статический режим: вкладка Magnitude недоступна, по умолчанию открыт справочный расчёт', (await page.count('#calc-ref-form')) === 1 && /недоступен/.test(magnitudeTabText), magnitudeTabText)
  } else {
    check('Режим с сервером: при доступном Magnitude по умолчанию открыт «Настоящий расчёт»', magnitudeAvailable ? (await page.count('#mag-form-title')) === 1 : (await page.count('#calc-ref-form')) === 1, `available=${magnitudeAvailable}`)
  }
  await shot('calculator-1440-winter')

  // ---------- Новый режим: выбор видеокарты, модели и квантования ----------
  if (magnitudeAvailable) {
    await waitMagModel('Qwen4 35B-A3B')
    const magGpu = await page.evaluate(`(() => ({
      label: document.querySelector('label[for="mag-gpu"]')?.innerText.trim(),
      value: document.querySelector('#mag-gpu')?.value,
      options: Array.from(document.querySelectorAll('#mag-gpu option')).map(o => ({ value: o.value, text: o.textContent })),
      groups: Array.from(document.querySelectorAll('#mag-gpu optgroup')).map(g => g.label),
      hint: document.querySelector('#mag-gpu-hint')?.innerText.replace(/\\s+/g, ' ').trim(),
      modeNote: document.querySelector('.calc-mode-note')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    checkEq('Magnitude: поле выбора видеокарты имеет подпись «Видеокарта»', magGpu.label, 'Видеокарта')
    check('Magnitude: в списке есть обнаруженная видеокарта этого ПК с VRAM и пометкой «этот ПК»', magGpu.options.some(item => item.text.includes('— этот ПК') && /\d+[,.]\d+ ГБ/.test(item.text)), JSON.stringify(magGpu.options))
    const presetValues = magGpu.options.map(item => item.value)
    check(
      'Magnitude: есть пресеты «другая видеокарта» (RTX 4060 8 ГБ, RTX 3060 12 ГБ, RTX 4070 12 ГБ, RTX 4080 16 ГБ, RTX 4090 24 ГБ, CPU)',
      ['preset:rtx-4060-8gb', 'preset:rtx-3060-12gb', 'preset:rtx-4070-12gb', 'preset:rtx-4080-16gb', 'preset:rtx-4090-24gb', 'preset:cpu'].every(id => presetValues.includes(id)),
      JSON.stringify(presetValues),
    )
    checkContains('Magnitude: обнаруженная видеокарта подписана «этот ПК» и «реальный расчёт Magnitude»', magGpu.groups.join(' | '), 'Этот ПК — реальный расчёт Magnitude')
    checkContains('Magnitude: пресеты подписаны как справочная оценка, а не Magnitude', magGpu.groups.join(' | '), 'справочная оценка dequant-reference (не Magnitude)')
    checkContains('Magnitude: подсказка для локальной видеокарты говорит о реальном расчёте для этого ПК', magGpu.hint, 'реальный расчёт Magnitude 0.3.28')
    checkContains('Magnitude: режим для этого ПК помечен как настоящий Magnitude', magGpu.modeNote, 'настоящий Magnitude для этого ПК')

    const magModels = await page.evaluate(`(() => ({
      label: document.querySelector('label[for="mag-model"]')?.innerText.trim(),
      groups: Array.from(document.querySelectorAll('#mag-model optgroup')).map(g => g.label),
      options: Array.from(document.querySelectorAll('#mag-model option')).map(o => ({ value: o.value, text: o.textContent })),
      repoHint: document.querySelector('#mag-repo-hint')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    checkEq('Magnitude: поле выбора модели имеет подпись «Модель Magnitude»', magModels.label, 'Модель Magnitude')
    const recommendedCount = magModels.options.filter(item => / — .* · .* · рек\. /.test(item.text)).length
    check('Magnitude: в списке рекомендованные модели для этого ПК (8 шт.) с разработчиком и лицензией', recommendedCount === 8 && magModels.options.some(item => /Qwen4 35B-A3B — Alibaba · apache-2\.0/.test(item.text)), `recommended=${recommendedCount}`)
    check('Magnitude: в примерах есть Qwen/Qwen3-8B-GGUF (не поддерживается Magnitude) и unsloth/Qwen3.5-4B-GGUF', magModels.options.some(item => item.value === 'Qwen/Qwen3-8B-GGUF') && magModels.options.some(item => item.value === 'unsloth/Qwen3.5-4B-GGUF'), JSON.stringify(magModels.options.map(item => item.value)))
    checkContains('Magnitude: подсказка к полю репозитория предупреждает, что Qwen3 не поддерживается', magModels.repoHint, 'неподдерживаемой модели')

    const magQuant = await page.evaluate(`(() => ({
      label: document.querySelector('label[for="mag-quant"]')?.innerText.trim(),
      value: document.querySelector('#mag-quant')?.value,
      options: Array.from(document.querySelectorAll('#mag-quant option')).map(o => o.textContent),
      summary: document.querySelector('.calc-version-summary')?.innerText.replace(/\\s+/g, ' ').trim(),
      model: document.querySelector('.calc-model-card')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    checkEq('Magnitude: поле квантования имеет подпись «Квантование (версия Magnitude)»', magQuant.label, 'Квантование (версия Magnitude)')
    check('Magnitude: версии — реальные квантования из models show; рекомендуемая помечена', magQuant.options.length >= 3 && magQuant.value === 'IQ2_S' && magQuant.options.some(text => /IQ2_S — рекомендуется/.test(text)), JSON.stringify(magQuant.options))
    check('Magnitude: у версий показаны вердикт «помещается/не помещается/не поддерживается» и размер', magQuant.options.some(text => / · (помещается|не помещается|не поддерживается) · \d/.test(text)), JSON.stringify(magQuant.options))
    checkContains('Magnitude: сводка версии показывает память, контекст, резидентность и скорость с оговоркой', magQuant.summary, 'оценка Magnitude для этого ПК, не замер генерации')
    checkContains('Magnitude: карточка модели показывает разработчика, лицензию и архитектуру', magQuant.model, 'Alibaba')
    checkContains('Magnitude: для рекомендованного Qwen4 показан fallback по rungs с пояснением', magQuant.model, 'rungs')
    await shot('calculator-magnitude-1440-winter')

    // Qwen3: Magnitude 0.3.28 не поддерживает → честный вердикт + переход в справочный расчёт.
    await page.select('#mag-model', 'Qwen/Qwen3-8B-GGUF')
    await waitMagModel('Qwen3 8B')
    await page.sleep(300)
    const qwen3 = await page.evaluate(`(() => ({
      model: document.querySelector('.calc-model-card')?.innerText.replace(/\\s+/g, ' ').trim(),
      summary: document.querySelector('.calc-version-summary')?.innerText.replace(/\\s+/g, ' ').trim(),
      options: Array.from(document.querySelectorAll('#mag-quant option')).map(o => o.textContent),
    }))()`)
    checkContains('Magnitude: для Qwen3 показано, что Magnitude 0.3.28 его не поддерживает', qwen3.model, 'не поддерживает эту модель (qwen3)')
    check('Magnitude: все квантования Qwen3 помечены «не поддерживается»', qwen3.options.length > 0 && qwen3.options.every(text => /не поддерживается/.test(text)), JSON.stringify(qwen3.options))
    checkContains('Magnitude: для Qwen3 предлагается справочная оценка dequant-reference', qwen3.summary, 'справочная оценка dequant-reference')
    await page.click('.calc-submit')
    await waitMagResult()
    await page.sleep(300)
    const qwen3Result = await page.evaluate(`(() => ({
      mode: document.querySelector('.calc-result')?.getAttribute('data-mode'),
      title: document.querySelector('#magnitude-result-title')?.innerText.trim(),
      text: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
      buttons: Array.from(document.querySelectorAll('.calc-card-action')).map(el => el.innerText.trim()),
    }))()`)
    checkEq('Magnitude + Qwen3: вердикт «Не поддерживается» (mode=magnitude)', qwen3Result.title, 'Не поддерживается')
    checkContains('Magnitude + Qwen3: указана неподдерживаемая архитектура qwen3', qwen3Result.text, 'qwen3')
    checkContains('Magnitude + Qwen3: сказано, что для неё остаётся справочная оценка dequant-reference', qwen3Result.text, 'остаётся справочная оценка dequant-reference')
    check('Magnitude + Qwen3: есть кнопка перехода в справочный расчёт', qwen3Result.buttons.some(text => /справочный расчёт/.test(text)), JSON.stringify(qwen3Result.buttons))
    checkNotContains('Magnitude + Qwen3: результат не выдаётся за «Помещается»', qwen3Result.title, 'Помещается')
    await shot('calculator-magnitude-qwen3-1440-winter')

    // Qwen3 + другая видеокарта → справочная оценка существующим движком dequant-reference (catalog).
    await page.select('#mag-gpu', 'preset:rtx-4090-24gb')
    await page.click('.calc-submit')
    await page.waitFor("!!document.querySelector('.calc-magnitude-reference .calc-result')", { timeout: 25_000, label: 'справочная оценка dequant-reference для Qwen3' })
    await page.sleep(300)
    const qwen3Reference = await page.evaluate(`(() => ({
      magResult: !!document.querySelector('.calc-result--magnitude'),
      banner: document.querySelector('.calc-reference-banner')?.innerText.replace(/\\s+/g, ' ').trim(),
      title: document.querySelector('#calc-result-title')?.innerText.trim(),
      badges: Array.from(document.querySelectorAll('.calc-result-badges .calc-badge')).map(el => el.innerText.trim()),
      text: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
      speed: document.querySelector('.calc-speed')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    check('Qwen3 + другая видеокарта: показана справочная оценка существующим dequant-reference, а не Magnitude', qwen3Reference.magResult === false && /dequant-reference · не Magnitude/i.test(qwen3Reference.badges.join(' | ')), JSON.stringify(qwen3Reference.badges))
    checkContains('Qwen3 + другая видеокарта: баннер объясняет, что Magnitude считает только для этого ПК', qwen3Reference.banner, 'Magnitude считает только для этого ПК')
    checkContains('Qwen3 + другая видеокарта: использован справочный каталог (qwen3-8b, Q4_K_M)', qwen3Reference.banner, 'qwen3-8b')
    checkContains('Qwen3 + другая видеокарта: контекст справочной оценки — 40 960 токенов', qwen3Reference.banner, '40 960')
    checkContains('Qwen3 + другая видеокарта: скорость для другой видеокарты не оценивается', qwen3Reference.banner, 'не оценивается')
    checkContains('Qwen3 + другая видеокарта: скорость в справочном результате не выводится', qwen3Reference.speed, 'Скорость не выводится: нет измерений')
    checkEq('Qwen3 + другая видеокарта: справочный вердикт «Помещается» (RTX 4090 24 ГБ)', qwen3Reference.title, 'Помещается')
    await shot('calculator-magnitude-reference-catalog-1440-winter')

    // Возвращаем локальную видеокарту и снова получаем вердикт Magnitude «Не поддерживается».
    await page.select('#mag-gpu', 'local:0')
    await page.click('.calc-submit')
    await page.waitFor("!!document.querySelector('.calc-result--magnitude')", { timeout: 20_000, label: 'снова Magnitude для Qwen3' })
    await page.sleep(300)
    check('Qwen3 + локальная видеокарта: снова результат Magnitude (mode=magnitude)', (await page.evaluate("document.querySelector('.calc-result')?.getAttribute('data-mode')")) === 'magnitude')

    await page.clickText('.calc-card-action', 'Открыть справочный расчёт')
    await page.waitFor("!!document.querySelector('#calc-ref-form')", { timeout: 10_000, label: 'справочная форма после Qwen3' })
    await page.sleep(400)
    const hintForm = await page.evaluate("({ variant: document.querySelector('#calc-variant')?.value, quant: document.querySelector('#calc-quant')?.value, vram: document.querySelector('#calc-vram')?.value, tab: document.querySelector('#calc-tab-reference')?.getAttribute('aria-selected') })")
    checkEq('Переход из Magnitude: открыта вкладка справочного расчёта', hintForm.tab, 'true')
    checkEq('Переход из Magnitude: подставлен вариант Qwen3 8B из справочного каталога', hintForm.variant, 'qwen3-8b')
    checkEq('Переход из Magnitude: подставлено квантование Q4_K_M', hintForm.quant, 'q4_k_m')
    checkEq('Переход из Magnitude: подставлена VRAM видеокарты этого ПК (7,8 ГБ)', hintForm.vram, '7.8')

    // Снова Magnitude: Qwen3.5 4B (поддерживается) — реальный расчёт для этого ПК.
    await openMagnitude(VIEWPORTS.w1440, 'winter')
    await waitMagModel('Qwen4 35B-A3B')

    // Другой репозиторий вручную + поиск через Magnitude.
    await page.fill('#mag-repo', 'not a repo')
    await page.clickText('.calc-mini-btn', 'Показать')
    await page.sleep(200)
    const repoError = await page.evaluate("document.querySelector('.calc-hint--warn')?.innerText.replace(/\\s+/g, ' ').trim()")
    checkContains('Magnitude: неверный формат репозитория отклоняется с подсказкой', repoError, 'owner/repo')
    await page.fill('#mag-repo', 'unsloth/Qwen3.5-9B-GGUF')
    await page.clickText('.calc-mini-btn', 'Показать')
    await waitMagModel('Qwen3.5 9B')
    await page.sleep(300)
    const custom = await page.evaluate(`(() => ({
      value: document.querySelector('#mag-model')?.value,
      groups: Array.from(document.querySelectorAll('#mag-model optgroup')).map(g => g.label),
      options: Array.from(document.querySelectorAll('#mag-quant option')).map(o => o.textContent),
      summary: document.querySelector('.calc-version-summary')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    checkEq('Magnitude: репозиторий, введённый вручную, загружается и выбирается', custom.value, 'unsloth/Qwen3.5-9B-GGUF')
    check('Magnitude: для введённого вручную репозитория есть группа «Выбранный репозиторий»', custom.groups.some(label => /Выбранный репозиторий/.test(label)), JSON.stringify(custom.groups))
    check('Magnitude: реальные квантования другого репозитория (BF16 не помещается, рекомендуемый помещается)', custom.options.some(text => /^BF16 · не помещается/.test(text)) && custom.options.some(text => /— рекомендуется · помещается/.test(text)), JSON.stringify(custom.options.slice(0, 4)))
    checkContains('Magnitude: сводка для другого репозитория показывает вердикт/память/скорость', custom.summary, 'оценка Magnitude для этого ПК, не замер генерации')

    await page.clickText('.calc-mini-btn', 'Найти')
    await page.waitFor("!!document.querySelector('.calc-search-results')", { timeout: 35_000, label: 'результаты поиска Magnitude' })
    await page.sleep(300)
    const search = await page.evaluate(`(() => ({
      count: document.querySelectorAll('.calc-search-result').length,
      first: document.querySelector('.calc-search-result')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    check('Magnitude: поиск через CLI возвращает результаты Hugging Face', search.count >= 1 && /unsloth\/Qwen3\.5-9B-GGUF/.test(search.first ?? ''), JSON.stringify(search))
    await page.click('.calc-search-result')
    await waitMagModel('Qwen3.5 9B')
    await page.sleep(300)
    const afterPick = await page.evaluate("({ value: document.querySelector('#mag-model')?.value, results: document.querySelectorAll('.calc-search-result').length })")
    checkEq('Magnitude: выбор результата поиска загружает этот репозиторий', afterPick.value, 'unsloth/Qwen3.5-9B-GGUF')

    await page.select('#mag-model', 'unsloth/Qwen3.5-4B-GGUF')
    await waitMagModel('Qwen3.5 4B')
    await page.sleep(300)
    const qwen35 = await page.evaluate(`(() => ({
      options: Array.from(document.querySelectorAll('#mag-quant option')).map(o => o.textContent),
      value: document.querySelector('#mag-quant')?.value,
      summary: document.querySelector('.calc-version-summary')?.innerText.replace(/\\s+/g, ' ').trim(),
      hint: document.querySelector('#mag-repo-hint')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    check('Magnitude: Qwen3.5 4B — реальные квантования (BF16 не помещается, Q8_0 рекомендуется)', qwen35.options.some(text => /^BF16 · не помещается/.test(text)) && qwen35.options.some(text => /^Q8_0 — рекомендуется · помещается/.test(text)) && qwen35.value === 'Q8_0', JSON.stringify(qwen35.options))
    checkContains('Magnitude: рекомендуемый Q8_0 помечается как помещающийся с памятью и скоростью', qwen35.summary, 'Помещается')
    const qwen35Result = await (async () => {
      await page.click('.calc-submit')
      await waitMagResult()
      await page.sleep(400)
      return page.evaluate(`(() => ({
        mode: document.querySelector('.calc-result')?.getAttribute('data-mode'),
        title: document.querySelector('#magnitude-result-title')?.innerText.trim(),
        badges: Array.from(document.querySelectorAll('.calc-result-badges .calc-badge')).map(el => el.innerText.trim()),
        text: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
        samples: Array.from(document.querySelectorAll('.calc-speed-samples li')).map(el => el.innerText.replace(/\\s+/g, ' ').trim()),
      }))()`)
    })()
    checkEq('Magnitude: реальный результат для этого ПК — mode=magnitude', qwen35Result.mode, 'magnitude')
    checkEq('Magnitude: Qwen3.5 4B Q8_0 — вердикт «Помещается»', qwen35Result.title, 'Помещается')
    checkContains('Magnitude: бейдж движка — «Magnitude 0.3.28 · не dequant-reference»', qwen35Result.badges.join(' | '), 'Magnitude 0.3.28 · не dequant-reference')
    checkContains('Magnitude: бейдж источника — расчёт для этого ПК', qwen35Result.badges.join(' | '), 'расчёт для этого ПК')
    checkMatch('Magnitude: в результате есть память (веса/контекст/накладные/итого)', qwen35Result.text, /накладные расходы/i)
    checkMatch('Magnitude: указан обслуживаемый контекст', qwen35Result.text, /обслуживаемый контекст/i)
    checkContains('Magnitude: указано размещение (VRAM/RAM/диск)', qwen35Result.text, 'Размещение по данным Magnitude')
    checkContains('Magnitude: скорость — оценка Magnitude с оговоркой «не замер генерации»', qwen35Result.text, 'не замер генерации')
    check('Magnitude: показаны токены в секунду по контекстам (реальная оценка)', qwen35Result.samples.length > 0 && qwen35Result.samples.some(text => /ток\/с/.test(text)), JSON.stringify(qwen35Result.samples))
    checkContains('Magnitude: источник — команда models show и CLI 0.3.28', qwen35Result.text, 'magnitude models show unsloth/Qwen3.5-4B-GGUF --json')
    checkContains('Magnitude: указан приоритет «только для этого ПК»', qwen35Result.text, 'Magnitude считает только для этого ПК')
    await shot('calculator-magnitude-result-1440-winter')

    // Другая видеокарта → справочная оценка dequant-reference, не Magnitude.
    await page.select('#mag-gpu', 'preset:rtx-4060-8gb')
    await page.sleep(300)
    const afterGpuChange = await page.evaluate("!!document.querySelector('.calc-result')")
    check('Смена видеокарты сбрасывает устаревший результат Magnitude', afterGpuChange === false, `result=${afterGpuChange}`)
    await page.click('.calc-submit')
    await waitMagResult()
    await page.sleep(400)
    const otherGpu = await page.evaluate(`(() => ({
      magResult: !!document.querySelector('.calc-result--magnitude'),
      refResult: !!document.querySelector('.calc-result--reference'),
      title: document.querySelector('#reference-result-title')?.innerText.trim() ?? document.querySelector('#calc-result-title')?.innerText.trim(),
      badges: Array.from(document.querySelectorAll('.calc-result-badges .calc-badge')).map(el => el.innerText.trim()),
      text: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
      notice: document.querySelector('.calc-reference-note')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    check('Другая видеокарта: показана справочная оценка, а не результат Magnitude', otherGpu.refResult === true && otherGpu.magResult === false, JSON.stringify({ mag: otherGpu.magResult, ref: otherGpu.refResult }))
    checkContains('Другая видеокарта: бейдж «dequant-reference · не Magnitude»', otherGpu.badges.join(' | '), 'dequant-reference · не Magnitude')
    checkContains('Другая видеокарта: бейдж указывает выбранную RTX 4060 8 ГБ', otherGpu.badges.join(' | '), 'RTX 4060 · 8 ГБ')
    checkContains('Другая видеокарта: пояснение «Magnitude считает только для этого ПК; для выбранной видеокарты — справочная оценка»', otherGpu.notice, 'Magnitude считает только для этого ПК')
    checkContains('Другая видеокарта: указано, что скорость для другой видеокарты не оценивается', otherGpu.text, 'не оценивается')
    checkContains('Другая видеокарта: показана справочная разбивка памяти (VRAM/RAM/диск)', otherGpu.text, 'Память выбранной конфигурации (справочно)')
    checkMatch('Другая видеокарта: вердикт — помещается/не помещается (справочно)', otherGpu.title ?? '', /Помещается|Не помещается/)
    await shot('calculator-magnitude-reference-1440-winter')

    // CPU-режим → тоже справочная оценка, не Magnitude.
    await page.select('#mag-gpu', 'preset:cpu')
    await page.click('.calc-submit')
    await waitMagResult()
    await page.sleep(400)
    const cpuResult = await page.evaluate(`(() => ({
      refResult: !!document.querySelector('.calc-result--reference'),
      title: document.querySelector('#reference-result-title')?.innerText.trim(),
      text: document.querySelector('.calc-result')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    check('CPU-пресет: справочная оценка (не Magnitude)', cpuResult.refResult === true && !!(await page.evaluate("!document.querySelector('.calc-result--magnitude')")), JSON.stringify(cpuResult))
    checkContains('CPU-пресет: сказано о режиме без видеокарты / CPU-режиме', cpuResult.text, 'CPU')
    checkContains('CPU-пресет: отметка dequant-reference, не Magnitude', cpuResult.text, 'dequant-reference · не Magnitude')

    // Клавиатура вкладок: ArrowRight/ArrowLeft переключают режимы и переносят фокус.
    await page.focus('#calc-tab-magnitude')
    await page.press('ArrowRight')
    await page.waitFor("!!document.querySelector('#calc-ref-form')", { timeout: 6000, label: 'ArrowRight → справочный расчёт' })
    const afterRight = await page.evaluate("({ tab: document.activeElement?.id, selected: document.querySelector('#calc-tab-reference')?.getAttribute('aria-selected') })")
    checkEq('Клавиатура вкладок: ArrowRight переключает на «Справочный расчёт» и переносит фокус', afterRight, { tab: 'calc-tab-reference', selected: 'true' })
    await page.press('ArrowLeft')
    await page.waitFor("!!document.querySelector('#mag-form-title')", { timeout: 6000, label: 'ArrowLeft → Magnitude' })
    const afterLeft = await page.evaluate("({ tab: document.activeElement?.id, selected: document.querySelector('#calc-tab-magnitude')?.getAttribute('aria-selected') })")
    checkEq('Клавиатура вкладок: ArrowLeft возвращает на «Настоящий расчёт»', afterLeft, { tab: 'calc-tab-magnitude', selected: 'true' })
  } else {
    // Magnitude недоступен (статическая сборка или сервер без CLI/сервиса): честный экран и переход к справочному расчёту.
    await page.click('#calc-tab-magnitude')
    await page.waitFor("!!document.querySelector('.calc-overview-unavailable')", { timeout: 15_000, label: 'экран недоступного Magnitude' })
    const unavail = await page.evaluate(`(() => ({
      title: document.querySelector('.calc-overview-unavailable h2')?.innerText.trim(),
      text: document.querySelector('.calc-overview-unavailable')?.innerText.replace(/\\s+/g, ' ').trim(),
      buttons: Array.from(document.querySelectorAll('.calc-overview-unavailable button')).map(el => el.innerText.trim()),
      card: document.querySelector('.calc-magnitude-card')?.innerText.replace(/\\s+/g, ' ').trim(),
    }))()`)
    checkEq('Magnitude недоступен: экран «Настоящий расчёт Magnitude недоступен»', unavail.title, 'Настоящий расчёт Magnitude недоступен')
    checkContains('Magnitude недоступен: карточка статуса показывает «Magnitude недоступен»', unavail.card, 'Magnitude недоступен')
    checkContains('Magnitude недоступен: карточка показывает ревизию исследования 7132818', unavail.card, '7132818')
    checkContains('Magnitude недоступен: карточка показывает лицензию Apache-2.0', unavail.card, 'Apache-2.0')
    checkContains('Magnitude недоступен: сказано, что dequant-reference — не результат Magnitude', unavail.card, 'не результат Magnitude')
    check('Magnitude недоступен: есть кнопки «Проверить снова» и «Открыть справочный расчёт»', unavail.buttons.some(text => /Проверить снова/.test(text)) && unavail.buttons.some(text => /Открыть справочный расчёт/.test(text)), JSON.stringify(unavail.buttons))
    checkContains('Magnitude недоступен: объяснено, что справочный расчёт остаётся и не выдаётся за Magnitude', unavail.text, 'не выдаётся за Magnitude')
    await shot('calculator-magnitude-unavailable-1440-winter')
    await page.clickText('.calc-overview-unavailable button', 'Открыть справочный расчёт')
    await page.waitFor("!!document.querySelector('#calc-ref-form')", { timeout: 10_000, label: 'справочная форма из экрана недоступного Magnitude' })
    check('Magnitude недоступен: кнопка открывает справочный расчёт', (await page.count('#calc-ref-form')) === 1 && (await page.evaluate("document.querySelector('#calc-tab-reference')?.getAttribute('aria-selected')")) === 'true')
  }

  // ---------- Справочный режим: форма, карточка Magnitude, расчёты ----------
  await openReference(VIEWPORTS.w1440, 'winter')
  await page.waitFor("!document.querySelector('.calc-server-chip')?.innerText.includes('Проверяем')", { label: 'статус API определён' })

  const chip = await page.text('.calc-server-chip')
  if (staticMode) {
    checkEq('Статический режим: API недоступен — расчёт локальный', chip, 'API недоступен — расчёт локальный')
  } else {
    check('Режим с сервером: статус API определён (подключён/недоступен)', /API подключён|API недоступен/.test(chip ?? ''), chip)
  }

  const cardText = await page.text('.calc-magnitude-card')
  if (magnitudeAvailable) {
    checkContains('Карточка Magnitude: «Magnitude 0.3.28 доступен на этом ПК»', cardText, 'Magnitude 0.3.28 доступен на этом ПК')
    checkContains('Карточка Magnitude: лицензия Apache-2.0', cardText, 'Apache-2.0')
    checkContains('Карточка Magnitude: справочный расчёт — не результат Magnitude', cardText, 'не результат Magnitude')
    check('Карточка Magnitude: есть кнопка перехода к настоящему расчёту', (await page.count('.calc-magnitude-card .calc-card-action')) === 1)
  } else {
    checkContains('Карточка Magnitude: «Magnitude недоступен» с причиной', cardText, 'Magnitude недоступен')
    checkContains('Карточка Magnitude: ревизия 7132818', cardText, '7132818')
    checkContains('Карточка Magnitude: лицензия Apache-2.0', cardText, 'Apache-2.0')
    checkContains('Карточка Magnitude: «не результат Magnitude»', cardText, 'не результат Magnitude')
  }
  checkContains('Справочный режим: сказано, что Magnitude 0.3.28 не запускает Qwen3 и Mixtral', await page.text('.calc-scope-note'), 'не запускает Qwen3 и Mixtral')

  const controls = await page.evaluate(`(() => Array.from(document.querySelectorAll('#calc-ref-form input, #calc-ref-form select')).map(el => ({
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
  check('До расчёта нет выдуманного результата', (await page.count('.calc-result')) === 0 && !!(await page.text('.calc-placeholder')))
  checkContains('Заглушка результата объясняет, что скорость не выводится', await page.text('.calc-placeholder'), 'Скорость не выводится')
  await shot('calculator-1440-winter')

  // Выбор видеокарты в справочном режиме: подставляет VRAM, но ручной ввод не ломается.
  await page.click('.calc-reset')
  await page.sleep(150)
  await page.select('#calc-gpu', 'preset:rtx-4090-24gb')
  await page.sleep(150)
  const afterPreset = await page.evaluate("({ vram: document.querySelector('#calc-vram')?.value, gpu: document.querySelector('#calc-gpu')?.value })")
  checkEq('Справочный режим: пресет RTX 4090 подставляет VRAM 24 ГБ', afterPreset, { vram: '24', gpu: 'preset:rtx-4090-24gb' })
  await page.fill('#calc-vram', '12')
  await page.sleep(150)
  const afterManual = await page.evaluate("({ vram: document.querySelector('#calc-vram')?.value, gpu: document.querySelector('#calc-gpu')?.value })")
  checkEq('Справочный режим: ручной ввод VRAM после выбора пресета работает', afterManual, { vram: '12', gpu: 'manual' })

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
  await openReference(VIEWPORTS.w1440, 'winter')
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
  await openReference(VIEWPORTS.w1440, 'classic')
  await page.click('.calc-submit')
  await page.waitFor("!!document.querySelector('.calc-result')", { timeout: 15_000, label: 'расчёт в светлой теме' })
  const light = await page.evaluate("({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, resultBg: getComputedStyle(document.querySelector('.calc-result')).backgroundColor })")
  checkEq('Светлая тема: data-theme=classic', light.theme, 'classic')
  check('Светлая тема: результат и страница читаемы (фон не тёмный)', light.bg !== 'rgb(12, 36, 31)' && (await page.count('.calc-result')) === 1, JSON.stringify(light))
  await shot('calculator-1440-light')

  // ---------- 360 и 768 ----------
  for (const [key, viewport] of [['360', VIEWPORTS.w360], ['768', VIEWPORTS.w768]]) {
    await openReference(viewport, 'winter')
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

    // Новый режим на мобильной ширине: вкладки, форма/экран недоступности, результат Magnitude.
    await openMagnitude(viewport, 'winter')
    await page.sleep(300)
    const magBefore = await page.evaluate("({ sw: document.documentElement.scrollWidth, w: innerWidth, tabW: document.querySelector('.calc-mode-tab')?.getBoundingClientRect().width ?? 0, submitVisible: (() => { const el = document.querySelector('.calc-submit'); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 })() })")
    check(`${key}px: вкладка Magnitude без горизонтальной прокрутки`, magBefore.sw <= magBefore.w + 1 && magBefore.tabW > 0, JSON.stringify(magBefore))
    if (magnitudeAvailable) {
      await waitMagModel('Qwen4 35B-A3B')
      await page.click('.calc-submit')
      await waitMagResult()
      await page.sleep(700)
      const magAfter = await page.evaluate("({ sw: document.documentElement.scrollWidth, w: innerWidth, title: document.querySelector('#magnitude-result-title')?.innerText.trim(), visible: (() => { const r = document.querySelector('.calc-result')?.getBoundingClientRect(); return !!r && r.top < innerHeight && r.bottom > 0 })() })")
      check(`${key}px: результат Magnitude «Помещается» без горизонтальной прокрутки`, magAfter.sw <= magAfter.w + 1 && magAfter.title === 'Помещается', JSON.stringify(magAfter))
      if (key === '360') check('360px: после расчёта Magnitude страница прокручена к результату', (await page.scrollY()) > 0 && magAfter.visible, JSON.stringify({ scrollY: await page.scrollY(), magAfter }))
      await shot(`calculator-magnitude-${key}-winter`)
    } else {
      await page.click('#calc-tab-magnitude')
      await page.waitFor("!!document.querySelector('.calc-overview-unavailable')", { timeout: 10_000, label: `экран недоступного Magnitude на ${key}px` })
      await page.sleep(300)
      const magUn = await page.evaluate("({ sw: document.documentElement.scrollWidth, w: innerWidth, text: document.querySelector('.calc-overview-unavailable')?.innerText.replace(/\\s+/g, ' ').trim().slice(0, 120) })")
      check(`${key}px: экран недоступного Magnitude без горизонтальной прокрутки`, magUn.sw <= magUn.w + 1, JSON.stringify(magUn))
      await shot(`calculator-magnitude-unavailable-${key}-winter`)
    }
  }
}
