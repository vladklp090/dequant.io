// §1/§10: поиск — быстрый поиск без ИИ и чат с ИИ.
//  1) статический режим (ИИ выключен): фильтры из запроса, снятие условий,
//     диаризация vs транскрибация, VRAM без обещаний совместимости, пустая
//     выдача, клавиатура, названия моделей и словоформы, мобильная панель;
//  2) при включённом помощнике (--server=app или --base с ASSISTANT_ENABLED=1):
//     живой плейсхолдер, подсказки при вводе, автозапуск после паузы, отдельное
//     чат-окно (портал, фокус-трап, закрытие ×/Esc/фон), карточки вариантов,
//     prompt→memory, Enter→ИИ, follow-up с историей (history), 429/Retry,
//     «Показать результаты поиска», мобильный 390 и reduced-motion.
// Живых вызовов Qwen в AI-блоке — два (вопрос про код и follow-up «Сравни…»),
// чтобы уложиться в лимит 6 запросов/мин; остальные ветки не вызывают модель.
export default async function searchScenario(ctx) {
  const { page, check, checkEq, checkContains, checkNotContains, shot, VIEWPORTS } = ctx
  const route = href => String(href ?? '').replace(/^#/, '')

  const openHome = () => page.open('/', {
    viewport: VIEWPORTS.w1440,
    theme: 'winter',
    waitFor: "document.querySelectorAll('.landing-task').length === 9",
  })
  const typeQuery = async query => {
    await page.fill('#smart-search-input', query)
    await page.waitFor("!!document.querySelector('.smart-search-panel')", { label: 'панель поиска открыта' })
    await page.waitFor("document.querySelector('.smart-search-foot') || document.querySelector('.smart-search-empty')", { label: 'результаты/пустая выдача' })
    await page.sleep(120)
  }
  const footerCount = async () => {
    const text = await page.text('.smart-search-foot')
    const match = text?.match(/Найдено:\s*(\d+)/)
    return match ? Number(match[1]) : -1
  }

  // ---------- 1. «расшифровать встречу на русском бесплатно» ----------
  await openHome()
  await typeQuery('расшифровать встречу на русском бесплатно')
  await page.waitForCount('.smart-search-filters button', 3, { label: 'три условия из запроса' })
  const hashWithQuery = await page.currentHash()
  check('Запрос сохраняется в URL (q=…), чтобы возврат с карточки восстановил поиск', /[?&]q=/.test(hashWithQuery), hashWithQuery)
  const chips1 = await page.texts('.smart-search-filters button')
  checkEq('Запрос «…встречу на русском бесплатно» → условия: Расшифровка речи, Бесплатно, Русский язык', chips1, ['Расшифровка речи', 'Бесплатно', 'Русский язык'])
  const count1 = await footerCount()
  check('Есть результаты по расшифровке речи', count1 > 0, `Найдено: ${count1}`)
  const groups1 = await page.texts('.smart-search-group-label')
  check('Результаты сгруппированы с подзаголовками', groups1.length >= 1 && groups1.some(label => /Онлайн-каталог/i.test(label)), JSON.stringify(groups1))
  const result1 = await page.evaluate(`(() => { const el = document.querySelector('.smart-search-result'); return el ? { title: el.querySelector('strong')?.innerText, subtitle: el.querySelector('small')?.innerText, meta: el.querySelector('.smart-search-result-meta')?.innerText, href: el.getAttribute('href') } : null })()`)
  check('У результата есть название, подзаголовок, мета и ссылка', Boolean(result1?.title && result1?.subtitle && result1?.meta && result1?.href), JSON.stringify(result1))
  check('Результаты по речи ведут в онлайн-каталог карточки', route(result1?.href).startsWith('/models?model=online%3A'), JSON.stringify(result1))
  await shot('search-results-1440')

  const notes1 = (await page.texts('.smart-search-notes p')).join(' | ')
  checkContains('Оговорка про русский язык: поддержка не указана, проверяйте документацию', notes1, 'Языковая поддержка не указана')
  checkContains('Оговорка про бесплатность/цену для онлайн-среза (не ослаблять условие молча)', notes1, 'Стоимость не указана в онлайн-каталоге')
  checkContains('Оговорка про бесплатность: условие «Бесплатно» не подтверждено для онлайн-моделей', notes1, 'не подтверждено для онлайн-моделей')
  checkNotContains('В выдаче нет обещания, что онлайн-модели бесплатны', notes1, 'бесплатны')

  // снятие условия «Русский язык»
  await page.clickText('.smart-search-filters button', 'Русский язык')
  await page.waitFor("!Array.from(document.querySelectorAll('.smart-search-filters button')).some(el => el.innerText.includes('Русский язык'))", { label: 'условие «Русский язык» снято' })
  await page.waitFor("location.hash.includes('skip=russian')", { label: 'снятое условие в URL' })
  const chips2 = await page.texts('.smart-search-filters button')
  checkEq('Снятие «Русский язык» убирает только это условие', chips2, ['Расшифровка речи', 'Бесплатно'])
  checkNotContains('Оговорка про русский язык исчезает после снятия условия', (await page.texts('.smart-search-notes p')).join(' | '), 'Языковая поддержка не указана')
  const count2 = await footerCount()
  check('Снятие «Русский язык» не меняет выдачу (язык не фильтровал онлайн-срез)', count2 === count1, `было ${count1}, стало ${count2}`)
  await page.reload()
  await page.waitFor("!!document.querySelector('.smart-search-panel') && document.querySelectorAll('.smart-search-result').length > 0", { label: 'поиск восстановлен после перезагрузки' })
  const restored = await page.evaluate("({ value: document.querySelector('#smart-search-input').value, chips: Array.from(document.querySelectorAll('.smart-search-filters button')).map(el => el.innerText.trim()), hash: location.hash })")
  check('После перезагрузки запрос и снятые условия восстанавливаются из URL', restored.value === 'расшифровать встречу на русском бесплатно' && JSON.stringify(restored.chips) === JSON.stringify(['Расшифровка речи', 'Бесплатно']) && restored.hash.includes('skip=russian'), JSON.stringify(restored))
  check('После перезагрузки оговорка про русский язык остаётся снятой', !(await page.texts('.smart-search-notes p')).join(' | ').includes('Языковая поддержка не указана'))
  await shot('search-condition-removed-1440')

  // Снятие «Расшифровка речи»: условие «Бесплатно» не должно молча пропускать все онлайн-модели
  await page.clickText('.smart-search-filters button', 'Расшифровка речи')
  await page.waitFor("!Array.from(document.querySelectorAll('.smart-search-filters button')).some(el => el.innerText.includes('Расшифровка речи'))", { label: 'условие «Расшифровка речи» снято' })
  const countAfterTaskRemoved = await footerCount()
  const afterTaskResults = await page.evaluate("Array.from(document.querySelectorAll('.smart-search-result')).map(el => ({ title: el.querySelector('strong')?.innerText, meta: el.querySelector('.smart-search-result-meta')?.innerText, href: el.getAttribute('href') }))")
  const chipsAfterTask = await page.texts('.smart-search-filters button')
  check('Снятие «Расшифровка речи» оставляет только «Бесплатно» (язык уже снят)', chipsAfterTask.length === 1 && chipsAfterTask[0] === 'Бесплатно', JSON.stringify(chipsAfterTask))
  check('При снятой задаче и активном «Бесплатно» не выдаются все 484 онлайн-модели без данных о цене', countAfterTaskRemoved === 1 && afterTaskResults.every(item => item.href?.includes('/models?model=') && !item.href?.includes('online%3A')), `Найдено: ${countAfterTaskRemoved}; ${JSON.stringify(afterTaskResults)}`)
  check('Осталась подтверждённо бесплатная редакционная модель (free-api)', /DeepSeek/i.test(afterTaskResults[0]?.title ?? ''), JSON.stringify(afterTaskResults))
  checkContains('Оговорка про бесплатность остаётся при активном условии', (await page.texts('.smart-search-notes p')).join(' | '), 'Стоимость не указана в онлайн-каталоге')

  // ---------- 2. «Нужно бесплатно расшифровать интервью на русском и различать участников» ----------
  await openHome()
  const interviewQuery = 'Нужно бесплатно расшифровать интервью на русском и различать участников'
  await typeQuery(interviewQuery)
  await page.waitForCount('.smart-search-filters button', 4, { label: 'четыре условия из запроса про интервью' })
  const interviewChips = await page.texts('.smart-search-filters button')
  checkEq('Запрос про интервью → условия: Расшифровка речи, Бесплатно, Русский язык, Разделение говорящих', interviewChips, ['Расшифровка речи', 'Бесплатно', 'Русский язык', 'Разделение говорящих'])
  const interviewNotes = (await page.texts('.smart-search-notes p')).join(' | ')
  checkContains('Предупреждение: разделение говорящих — отдельная функция', interviewNotes, 'Разделение говорящих — отдельная функция')
  checkContains('Предупреждение: размеченного признака диаризации нет в онлайн-каталоге', interviewNotes, 'нет размеченного признака диаризации')
  checkContains('Предупреждение: показаны модели с diarization/speaker в названии', interviewNotes, 'есть в названии')
  checkContains('Предупреждение: проверять pipeline в карточке на Hugging Face', interviewNotes, 'pipeline')
  checkContains('Оговорка про бесплатность есть и в запросе про интервью', interviewNotes, 'Стоимость не указана в онлайн-каталоге')
  const interviewCount = await footerCount()
  const interviewTitles = (await page.texts('.smart-search-result strong')).join(' | ')
  check('Запрос про интервью даёт 3 модели разделения говорящих для пути §10', interviewCount === 3 && /diarization/i.test(interviewTitles), `Найдено: ${interviewCount}; ${interviewTitles}`)
  check('Две из трёх моделей диаризации — speaker-diarization*', (interviewTitles.match(/speaker-diarization/gi) ?? []).length >= 2, interviewTitles)
  const interviewGroups = await page.texts('.smart-search-group-label')
  check('Выдача про интервью — онлайн-каталог (модели речи)', interviewGroups.length === 1 && /Онлайн-каталог/i.test(interviewGroups[0]), JSON.stringify(interviewGroups))
  await shot('search-interview-1440')

  // Снятие «Разделение говорящих»: предупреждение уходит, выдача не меняется (отдельная функция, не фильтр)
  await page.clickText('.smart-search-filters button', 'Разделение говорящих')
  await page.waitFor("!Array.from(document.querySelectorAll('.smart-search-filters button')).some(el => el.innerText.includes('Разделение говорящих'))", { label: 'условие диаризации снято' })
  const notesAfterDiar = (await page.texts('.smart-search-notes p')).join(' | ')
  checkNotContains('После снятия диаризации предупреждение о ней исчезает', notesAfterDiar, 'Разделение говорящих — отдельная функция')
  checkContains('Оговорка про русский язык остаётся', notesAfterDiar, 'Языковая поддержка не указана')
  const interviewCountAfter = await footerCount()
  check('Снятие «Разделение говорящих» возвращает общую выдачу по расшифровке речи (42)', interviewCountAfter === 42, `было ${interviewCount}, стало ${interviewCountAfter}`)

  // Поиск по самому слову «диаризация» должен находить speaker-diarization-модели
  await typeQuery('диаризация')
  const diarCount = await footerCount()
  const diarTitles = (await page.texts('.smart-search-result strong')).join(' | ')
  const diarChips = await page.texts('.smart-search-filters button')
  checkEq('Запрос «диаризация» → условия «Расшифровка речи» и «Разделение говорящих»', diarChips, ['Расшифровка речи', 'Разделение говорящих'])
  check('Запрос «диаризация» находит модели разделения говорящих', diarCount === 3 && /diarization/i.test(diarTitles), `Найдено: ${diarCount}; результаты: ${diarTitles || '(нет)'}`)
  check('Диаризация: есть предупреждение, что признак определён по названию', (await page.texts('.smart-search-notes p')).join(' | ').includes('есть в названии'))
  await shot('search-diarization-1440')

  // ---------- 3. VRAM: «Какая модель запустится на 12 ГБ VRAM?» ----------
  await openHome()
  await typeQuery('Какая модель запустится на 12 ГБ VRAM?')
  const vramChips = await page.texts('.smart-search-filters button')
  checkEq('VRAM-запрос → условие «До 12 ГБ VRAM»', vramChips, ['До 12 ГБ VRAM'])
  const vramNotes = (await page.texts('.smart-search-notes p')).join(' | ')
  checkContains('VRAM-запрос: ответ начинается с «Недостаточно данных»', vramNotes, 'Недостаточно данных')
  checkContains('VRAM-запрос: объясняется, что одной цифры VRAM недостаточно', vramNotes, 'недостаточное условие')
  checkContains('VRAM-запрос: упоминаются квантование, контекст и KV-кэш', vramNotes, 'квантование, контекст и запас под KV-кэш')
  const vramCount = await footerCount()
  check('VRAM-запрос: нет выдачи, обещающей совместимость по одной цифре', vramCount === 0, `Найдено: ${vramCount}`)
  const vramEmpty = await page.text('.smart-search-empty')
  checkContains('VRAM-запрос: пустая выдача объясняет, что условия не ослаблены', vramEmpty, 'Условия не ослаблены автоматически')
  checkContains('VRAM-запрос: предлагается снять условие', vramEmpty, 'Снимите условие «До 12 ГБ VRAM»')
  checkContains('VRAM-запрос: направляет в локальный калькулятор', vramEmpty, 'локальный калькулятор')
  checkNotContains('VRAM-запрос: нет обещания «запустится на 12 ГБ»', await page.text('.smart-search-panel'), 'запустится на 12')
  const calcLink = await page.evaluate("(() => { const el = document.querySelector('.smart-search-calc'); return el ? { href: el.getAttribute('href'), text: el.innerText.replace(/\\s+/g, ' ').trim() } : null })()")
  check('VRAM-запрос: в пустой выдаче есть ссылка «Открыть локальный калькулятор»', calcLink?.href === '#/calculator' && /калькулятор/i.test(calcLink?.text ?? ''), JSON.stringify(calcLink))
  await shot('search-vram-1440')
  await page.click('.smart-search-calc')
  await page.waitFor("location.hash === '#/calculator'", { label: 'переход в калькулятор из поиска' })
  await page.waitFor("!!document.querySelector('.calculator-page')", { label: 'калькулятор открыт из поиска' })
  check('VRAM-запрос: ссылка ведёт на /calculator', (await page.currentHash()) === '#/calculator' && (await page.count('.calculator-page')) === 1)

  // ---------- 4. Пустая выдача и названия/словоформы ----------
  await openHome()
  await typeQuery('телепорт')
  const emptyText = await page.text('.smart-search-empty')
  checkContains('Нет совпадений: сообщение «Ничего не найдено»', emptyText, 'Ничего не найдено')
  checkContains('Нет совпадений: условия не ослаблены автоматически', emptyText, 'Условия не ослаблены автоматически')
  checkContains('Нет совпадений: подсказка, как упростить запрос', emptyText, 'Назовите задачу проще')
  await shot('search-empty-1440')

  await typeQuery('бесплатно телепорт')
  const emptyWithChip = await page.text('.smart-search-empty')
  checkContains('Пустая выдача с условием: предлагается снять «Бесплатно»', emptyWithChip, 'Снимите условие «Бесплатно»')
  checkEq('Пустая выдача с условием не показывает результаты', await page.count('.smart-search-result'), 0)

  await typeQuery('whisper')
  await page.waitFor("document.querySelectorAll('.smart-search-result').length > 0", { label: 'результаты по названию whisper' })
  const whisperTitles = (await page.texts('.smart-search-result strong')).join(' | ')
  check('Поиск по названию модели «whisper» находит whisper-модели', /whisper/i.test(whisperTitles), whisperTitles)
  const whisperHrefs = await page.attrAll('.smart-search-result', 'href')
  check('Результаты по названию модели кликабельны и ведут в каталог', whisperHrefs.length > 0 && whisperHrefs.every(href => route(href).startsWith('/models?model=')), JSON.stringify(whisperHrefs.slice(0, 3)))

  await typeQuery('распознать текст с фото')
  await page.waitFor("document.querySelectorAll('.smart-search-filters button').length > 0", { label: 'условие OCR' })
  const ocrChips = await page.texts('.smart-search-filters button')
  checkContains('Русская словоформа «распознать текст с фото» → условие OCR', ocrChips.join(' | '), 'Распознавание текста (OCR)')
  check('По OCR есть результаты', (await footerCount()) > 0, `Найдено: ${await footerCount()}`)

  await typeQuery('писать код')
  const codeChips = await page.texts('.smart-search-filters button')
  checkEq('Разговорная форма «писать код» → условие «Код и агенты»', codeChips, ['Код и агенты'])
  const codeCount = await footerCount()
  const codeGroups = await page.texts('.smart-search-group-label')
  check('«писать код» даёт и редакционные, и онлайн-модели', codeCount > 100 && codeGroups.length >= 2, `Найдено: ${codeCount}; группы: ${JSON.stringify(codeGroups)}`)

  // ---------- 5. Клавиатура: ↓/↑, Escape, Enter ----------
  await openHome()
  await typeQuery('расшифровать встречу')
  const beforeKeyboard = await footerCount()
  check('Клавиатурный сценарий: есть результаты', beforeKeyboard > 0, `Найдено: ${beforeKeyboard}`)
  await page.press('ArrowDown')
  const firstActive = await page.evaluate("({ selected: document.querySelectorAll('.smart-search-result.is-active').length, activeDesc: document.querySelector('#smart-search-input').getAttribute('aria-activedescendant'), expanded: document.querySelector('#smart-search-input').getAttribute('aria-expanded') })")
  check('Стрелка вниз выбирает первый результат', firstActive.selected === 1 && firstActive.activeDesc === 'smart-result-0' && firstActive.expanded === 'true', JSON.stringify(firstActive))
  await page.press('ArrowDown')
  const secondActive = await page.evaluate("(() => { const els = Array.from(document.querySelectorAll('.smart-search-result')); return { active: els.findIndex(el => el.classList.contains('is-active')), desc: document.querySelector('#smart-search-input').getAttribute('aria-activedescendant') } })()")
  check('Вторая стрелка вниз выбирает второй результат', secondActive.active === 1 && secondActive.desc === 'smart-result-1', JSON.stringify(secondActive))
  await page.press('ArrowUp')
  const backActive = await page.evaluate("(() => { const els = Array.from(document.querySelectorAll('.smart-search-result')); return els.findIndex(el => el.classList.contains('is-active')) })()")
  check('Стрелка вверх возвращает на первый результат', backActive === 0, `активный индекс: ${backActive}`)
  await page.press('Escape')
  checkEq('Escape закрывает панель результатов', await page.count('.smart-search-panel'), 0)
  checkEq('Escape сохраняет введённый запрос (type=search не очищается)', await page.evaluate("document.querySelector('#smart-search-input').value"), 'расшифровать встречу')
  // Повторный клик по уже сфокусированному полю должен снова показать результаты.
  await page.click('#smart-search-input')
  await page.sleep(350)
  const reopened = await page.evaluate("({ panel: !!document.querySelector('.smart-search-panel'), results: document.querySelectorAll('.smart-search-result').length })")
  check('Повторный клик по полю после Escape снова открывает панель с результатами', reopened.panel === true && reopened.results > 0, JSON.stringify(reopened))
  if (!reopened.panel) {
    // Не блокируем остальные проверки: стрелка вниз тоже открывает панель.
    await page.press('ArrowDown')
    await page.waitFor("!!document.querySelector('.smart-search-panel') && document.querySelectorAll('.smart-search-result').length > 0", { label: 'панель открывается стрелкой вниз' })
  }
  await page.press('ArrowDown')
  await page.waitFor("document.querySelectorAll('.smart-search-result.is-active').length === 1", { label: 'активный результат для Enter' })
  const selectedHref = await page.attr('.smart-search-result.is-active', 'href')
  await page.press('Enter')
  await page.waitFor("location.hash.startsWith('#/models?model=')", { label: 'Enter открывает выбранный результат' })
  check('Enter открывает выбранный результат и закрывает панель', (await page.count('.smart-search-panel')) === 0 && route(await page.currentHash()) === route(selectedHref), `hash=${await page.currentHash()}, href=${selectedHref}`)
  await page.waitFor("!!document.querySelector('.model-standalone, .model-modal-panel')", { label: 'карточка открылась' })
  check('Переход из поиска открывает карточку модели', (await page.count('.model-standalone, .model-modal-panel')) === 1)

  // ---------- 6. Помощник выключен: нет фиктивных ответов ----------
  await openHome()
  await typeQuery('Нужно бесплатно расшифровать интервью на русском и различать участников')
  await page.sleep(500)
  const bodyText = await page.text('body')
  const foot = await page.text('.smart-search-foot')
  const assistantAvailable = /помощник/i.test(foot ?? '')
  if (!assistantAvailable) {
    check('При выключенном помощнике нет панели/фиктивного ответа ассистента', (await page.count('.assistant-panel, [data-assistant-panel], .smart-search-assistant')) === 0 && !/Тестовый провайдер/.test(bodyText) && !/Ответ помощника/.test(bodyText), 'найдены элементы или текст помощника')
  } else {
    check('Помощник включён на сервере: в подвале поиска честная пометка о режиме', /тестовый провайдер|помощник включён/.test(foot), foot)
    check('Без отправки вопроса панель помощника не показывается (генерация только по отправке)', (await page.count('.assistant-panel')) === 0)
  }
  check('Обычная выдача поиска сохранена', (await footerCount()) > 0, `Найдено: ${await footerCount()}`)

  // ---------- 7. Мобильная панель поиска 390 ----------
  await page.open('/', { viewport: VIEWPORTS.w390, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.fill('#smart-search-input', 'расшифровать встречу на русском бесплатно')
  await page.waitFor("!!document.querySelector('.smart-search-panel')", { label: 'панель поиска на мобильном' })
  await page.waitFor("document.querySelectorAll('.smart-search-result').length > 0", { label: 'результаты на мобильном' })
  const mobilePanel = await page.evaluate(`(() => {
    const panel = document.querySelector('.smart-search-panel');
    const r = panel.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth };
  })()`)
  check('390px: панель поиска не выходит за экран по горизонтали', mobilePanel.left >= -1 && mobilePanel.right <= mobilePanel.width + 1 && mobilePanel.scrollWidth <= mobilePanel.width + 1, JSON.stringify(mobilePanel))
  check('390px: панель результатов видна в пределах первого экрана', mobilePanel.top >= 0 && mobilePanel.top < mobilePanel.height, JSON.stringify(mobilePanel))
  await shot('search-390')

  // ================= 8. Чат с ИИ (только при включённом помощнике) =================
  // Статус проверяем через тот же /api/assistant/status, что и клиент: в
  // статическом прогоне (npm run test:e2e) ИИ выключен и блок проверяет, что
  // автозапуск не срабатывает; с --server=app / --base — полный чат-сценарий.
  const assistantEnabled = await page.evaluate("fetch('/api/assistant/status').then(r => r.ok ? r.json() : null).then(s => s && s.enabled === true).catch(() => false)")
  const openHome1440 = () => page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  const hookAsks = () => page.evaluate(`(() => {
    window.__searchChatAsks = [];
    if (!window.__searchChatRealFetch) window.__searchChatRealFetch = window.fetch.bind(window);
    window.__searchChatMock429 = false;
    window.fetch = function (input, init) {
      const url = String(input);
      if (url.includes('/api/assistant/ask') && init && init.body) {
        let parsed = null;
        try { parsed = JSON.parse(init.body); } catch {}
        if (parsed) window.__searchChatAsks.push(parsed);
        if (window.__searchChatMock429) {
          const payload = JSON.stringify({ error: { code: 'rate_limited', message: 'Слишком много запросов к помощнику. Повторите через 1 с.', retryAfter: 1, scope: 'minute' } });
          return Promise.resolve(new Response(payload, { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' } }));
        }
      }
      return window.__searchChatRealFetch.apply(this, arguments);
    };
    return true;
  })()`)
  const asks = () => page.evaluate('window.__searchChatAsks ?? []')

  if (!assistantEnabled) {
    // ИИ выключен: реальный ввод не должен открывать чат, подсказки и обычный
    // поиск работают как раньше.
    await openHome1440()
    await page.type('#smart-search-input', 'расшифровать встречу на русском бесплатно')
    await page.waitFor("document.querySelectorAll('.smart-search-prompt').length > 0", { label: 'подсказки при выключенном ИИ' })
    await page.sleep(2000)
    const offState = await page.evaluate(`(() => ({
      chat: !!document.querySelector('.search-chat'),
      panel: !!document.querySelector('.smart-search-panel'),
      prompts: document.querySelectorAll('.smart-search-prompt').length,
      results: document.querySelectorAll('.smart-search-result').length,
      label: document.querySelector('.smart-search-suggestions .smart-search-label')?.innerText?.trim() ?? '',
      inputValue: document.querySelector('#smart-search-input')?.value,
    }))()`)
    check('ИИ выключен: реальный ввод не запускает автозапуск и не открывает чат', offState.chat === false && offState.panel === true, JSON.stringify(offState))
    check('ИИ выключен: подсказки-результаты и обычная выдача на месте, без кнопок-обманок ИИ', offState.results > 0 && offState.prompts > 0 && /Попробовать запрос/i.test(offState.label), JSON.stringify(offState))
    const firstPromptOff = (await page.texts('.smart-search-prompt'))[0] ?? ''
    await page.click('.smart-search-prompt', { index: 0 })
    await page.sleep(300)
    const afterPromptOff = await page.evaluate("({ chat: !!document.querySelector('.search-chat'), value: document.querySelector('#smart-search-input')?.value, panel: !!document.querySelector('.smart-search-panel') })")
    check('ИИ выключен: клик по подсказке-вопросу подставляет его в обычный поиск, а не открывает чат', afterPromptOff.chat === false && afterPromptOff.panel === true && afterPromptOff.value === firstPromptOff && firstPromptOff.length > 5, JSON.stringify({ firstPromptOff, afterPromptOff }))
    await page.sleep(1800)
    check('ИИ выключен: после выбора подсказки автозапуск не появляется', (await page.count('.search-chat')) === 0)
    return
  }

  // ── 8.1 Живой плейсхолдер ──────────────────────────────────────────────
  await openHome1440()
  await page.waitFor("document.querySelector('.smart-search-placeholder') && document.querySelector('.smart-search-placeholder')?.innerText === 'Что вы хотите сделать?'", { timeout: 6000, label: 'плейсхолдер напечатан' })
  const placeholderMeta = await page.evaluate(`(() => {
    const layer = document.querySelector('.smart-search-placeholder');
    const caret = document.querySelector('.smart-search-placeholder-caret');
    const input = document.querySelector('#smart-search-input');
    return {
      ariaHidden: layer?.getAttribute('aria-hidden'),
      caret: !!caret,
      caretAnim: caret ? getComputedStyle(caret).animationName : '',
      placeholderAttr: input?.placeholder,
      label: input?.labels?.[0]?.innerText?.trim() ?? '',
      nativePlaceholderColor: getComputedStyle(input, '::placeholder').color,
    };
  })()`)
  check('Плейсхолдер: декоративный слой aria-hidden с курсором, настоящий input сохраняет placeholder и aria-label', placeholderMeta.ariaHidden === 'true' && placeholderMeta.caret === true && placeholderMeta.caretAnim !== 'none' && placeholderMeta.placeholderAttr === 'Что вы хотите сделать?' && placeholderMeta.label === 'Что вы хотите сделать?', JSON.stringify(placeholderMeta))
  check('Плейсхолдер: нативный placeholder скрыт визуально (текст рисует анимированный слой)', /rgba\(0, 0, 0, 0\)|transparent/.test(placeholderMeta.nativePlaceholderColor), placeholderMeta.nativePlaceholderColor)
  await shot('search-placeholder-1440')
  // Фраза «стирается» и печатается следующий пример (цикл из 4 фраз).
  await page.waitFor("(document.querySelector('.smart-search-placeholder')?.innerText ?? '').length > 0 && document.querySelector('.smart-search-placeholder')?.innerText !== 'Что вы хотите сделать?'", { timeout: 6000, label: 'плейсхолдер меняется (стирание/печать примера)' })
  const placeholderNext = await page.evaluate("document.querySelector('.smart-search-placeholder')?.innerText ?? ''")
  check('Плейсхолдер: после «Что вы хотите сделать?» печатается/стирается пример из цикла', placeholderNext.length > 0 && placeholderNext !== 'Что вы хотите сделать?', placeholderNext)

  // Восстановление запроса из URL (?q=): клик по полю не вооружает автозапуск —
  // ИИ стартует только после реального ввода/выбора подсказки.
  await page.open(`/?q=${encodeURIComponent('расшифровать встречу на русском бесплатно')}`, { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.waitFor("!!document.querySelector('.smart-search-panel') && document.querySelectorAll('.smart-search-result').length > 0", { label: 'поиск восстановлен из URL' })
  await page.click('#smart-search-input')
  await page.sleep(2000)
  const restoredClick = await page.evaluate("({ chat: !!document.querySelector('.search-chat'), panel: !!document.querySelector('.smart-search-panel'), value: document.querySelector('#smart-search-input')?.value ?? '' })")
  check('Восстановление ?q= из URL: клик по полю не запускает автозапуск, поиск остаётся открытым', restoredClick.chat === false && restoredClick.panel === true && restoredClick.value === 'расшифровать встречу на русском бесплатно', JSON.stringify(restoredClick))

  // ── 8.2 reduced-motion: статичная фраза без курсора и анимаций ──────────
  await page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', reducedMotion: true, waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.fill('#smart-search-input', 'расшифровать встречу на русском бесплатно')
  await page.waitFor("document.querySelectorAll('.smart-search-prompt').length > 0", { label: 'подсказки reduced-motion' })
  const reducedState = await page.evaluate(`(() => ({
    chat: !!document.querySelector('.search-chat'),
    placeholder: document.querySelector('.smart-search-placeholder')?.innerText ?? null,
    caret: !!document.querySelector('.smart-search-placeholder-caret'),
    promptAnim: getComputedStyle(document.querySelector('.smart-search-prompt')).animationName,
    resultAnim: getComputedStyle(document.querySelector('.smart-search-result')).animationName,
  }))()`)
  check('reduced-motion: плейсхолдер статичен, без курсора и анимаций подсказок, автозапуск не срабатывает', reducedState.placeholder === null && reducedState.chat === false && reducedState.resultAnim === 'none' && reducedState.promptAnim === 'none', JSON.stringify(reducedState))
  await page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', reducedMotion: true, waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  const reducedPlaceholder = await page.evaluate("({ text: document.querySelector('.smart-search-placeholder')?.innerText ?? '', caret: !!document.querySelector('.smart-search-placeholder-caret') })")
  check('reduced-motion: пустое поле показывает статичное «Что вы хотите сделать?» без курсора', reducedPlaceholder.text === 'Что вы хотите сделать?' && reducedPlaceholder.caret === false, JSON.stringify(reducedPlaceholder))

  // ── 8.3 Подсказка-вопрос → чат сразу (memory-маршрут, без вызова модели) ──
  await openHome1440()
  await hookAsks()
  await page.type('#smart-search-input', 'vram')
  await page.waitFor("document.querySelectorAll('.smart-search-prompt').length > 0", { label: 'подсказки vram' })
  const vramPrompt = (await page.texts('.smart-search-prompt')).find(text => /VRAM/i.test(text)) ?? ''
  check('Подсказки к «vram»: первым идёт вопрос про VRAM, панель не пустая', /Сколько VRAM нужно для запуска модели\?/.test(vramPrompt), vramPrompt)
  await page.sleep(600)
  check('Короткий запрос «vram» не запускает автозапуск', (await page.count('.search-chat')) === 0 && (await page.evaluate('window.__searchChatAsks.length')) === 0)
  const tPrompt = Date.now()
  await page.clickText('.smart-search-prompt', 'Сколько VRAM')
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 3000, label: 'чат по клику на подсказку' })
  const promptOpenMs = Date.now() - tPrompt
  await page.waitFor("!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= 1", { timeout: 8000, label: 'ответ memory' })
  await page.sleep(200)
  const promptChat = await page.evaluate(`(() => {
    const row = document.querySelector('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)');
    const bubble = row?.querySelector('.search-chat-bubble.is-assistant');
    return {
      hash: location.hash,
      user: document.querySelector('.search-chat-bubble.is-user')?.innerText,
      route: row?.getAttribute('data-route'),
      badges: Array.from(bubble?.querySelectorAll('.search-chat-badge') ?? []).map(el => el.innerText),
      text: bubble?.querySelector('.search-chat-text')?.innerText,
      actions: Array.from(bubble?.querySelectorAll('.search-chat-action') ?? []).map(el => el.getAttribute('href')),
      chips: Array.from(bubble?.querySelectorAll('.search-chat-chip') ?? []).length,
    };
  })()`)
  const promptAsks = await asks()
  check('Клик по подсказке-вопросу сразу открывает чат (без паузы) с этим вопросом', promptOpenMs < 1300 && promptChat.user === 'Сколько VRAM нужно для запуска модели?' && promptChat.route === 'memory', JSON.stringify({ promptOpenMs, promptChat }))
  check('Клик по подсказке: запрос ушёл в ИИ без истории, URL синхронизирован (?q=), показан memory-ответ с калькулятором', promptAsks.length === 1 && promptAsks[0].query === 'Сколько VRAM нужно для запуска модели?' && promptAsks[0].history === undefined && /q=/.test(promptChat.hash) && promptChat.actions.includes('#/calculator') && /Недостаточно данных/i.test(promptChat.text ?? ''), JSON.stringify({ promptAsks, promptChat }))
  await shot('search-chat-prompt-memory-1440')
  await page.click('.search-chat-close')
  await page.waitFor("!document.querySelector('.search-chat')", { label: 'закрытие чата ×' })
  await page.sleep(250)
  const afterCloseX = await page.evaluate("({ active: document.activeElement?.id, panel: !!document.querySelector('.smart-search-panel') })")
  check('Закрытие × возвращает фокус в поле поиска и открывает панель с результатами', afterCloseX.active === 'smart-search-input' && afterCloseX.panel === true, JSON.stringify(afterCloseX))
  await page.sleep(2000)
  check('Повторный автозапуск для того же запроса не срабатывает', (await page.count('.search-chat')) === 0)

  // ── 8.4 Пользовательский пример: ввод → подсказки → пауза → автозапуск ordinary ──
  await openHome1440()
  await hookAsks()
  const tAuto = Date.now()
  await page.type('#smart-search-input', 'расшифровать встречу на русском бесплатно')
  await page.waitFor("document.querySelectorAll('.smart-search-prompt').length > 0", { label: 'подсказки к примеру' })
  const examplePrompts = await page.texts('.smart-search-prompt')
  const examplePanel = await page.evaluate("({ results: document.querySelectorAll('.smart-search-result').length, prompts: document.querySelectorAll('.smart-search-prompt').length, placeholder: !!document.querySelector('.smart-search-placeholder') })")
  check('Во время ввода вылетают подсказки-вопросы и остаются результаты поиска; плейсхолдер скрыт', examplePrompts.length >= 2 && examplePrompts.some(text => /расшифровк/i.test(text)) && examplePrompts.some(text => /бесплатн/i.test(text)) && examplePanel.results > 0 && examplePanel.placeholder === false, JSON.stringify({ examplePrompts, examplePanel }))
  await shot('search-suggestions-1440')
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 6000, label: 'автозапуск чата после паузы' })
  const autoOpenMs = Date.now() - tAuto
  check('Автозапуск ИИ после паузы ~1.5 с открывает отдельное чат-окно', autoOpenMs >= 1200 && autoOpenMs <= 3500, `${autoOpenMs} мс`)
  await page.sleep(160)
  const chatDialog = await page.evaluate(`(() => {
    const chat = document.querySelector('.search-chat');
    const backdrop = chat?.closest('.search-chat-backdrop');
    return {
      role: chat?.getAttribute('role'),
      modal: chat?.getAttribute('aria-modal'),
      labelled: chat?.getAttribute('aria-labelledby'),
      title: document.querySelector('#search-chat-title')?.innerText ?? '',
      parentTag: backdrop?.parentElement?.tagName,
      z: backdrop ? Number(getComputedStyle(backdrop).zIndex) : 0,
      panelClosed: !document.querySelector('.smart-search-panel'),
      focusInDialog: !!document.activeElement?.closest('.search-chat'),
      activeLabel: document.activeElement?.getAttribute('aria-label') || document.activeElement?.id || '',
      userBubbles: document.querySelectorAll('.search-chat-bubble.is-user').length,
      userText: document.querySelector('.search-chat-bubble.is-user')?.innerText,
    };
  })()`)
  check('Чат-окно: role=dialog, aria-modal, портал в body, z-index выше шапки (200), панель поиска закрыта', chatDialog.role === 'dialog' && chatDialog.modal === 'true' && chatDialog.labelled === 'search-chat-title' && chatDialog.parentTag === 'BODY' && chatDialog.z >= 160 && chatDialog.panelClosed === true, JSON.stringify(chatDialog))
  check('Чат-окно: фокус внутри диалога (поле ввода), первым сообщением — вопрос пользователя', chatDialog.focusInDialog === true && chatDialog.userBubbles === 1 && chatDialog.userText === 'расшифровать встречу на русском бесплатно', JSON.stringify(chatDialog))
  await page.waitFor("!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= 1", { timeout: 15000, label: 'ordinary-ответ в чате' })
  await page.sleep(350)
  const ordinaryChat = await page.evaluate(`(() => {
    const messages = document.querySelector('.search-chat-messages');
    const row = document.querySelector('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)');
    const bubble = row?.querySelector('.search-chat-bubble.is-assistant');
    const mRect = messages.getBoundingClientRect();
    const summaryRect = bubble?.querySelector('.search-chat-text')?.getBoundingClientRect();
    const firstCard = document.querySelector('.search-chat-variant');
    const cRect = firstCard?.getBoundingClientRect();
    return {
      route: row?.getAttribute('data-route'),
      badges: Array.from(bubble?.querySelectorAll('.search-chat-meta .search-chat-badge') ?? []).map(el => el.innerText),
      text: bubble?.querySelector('.search-chat-text')?.innerText ?? '',
      variants: Array.from(document.querySelectorAll('.search-chat-variant')).map(el => ({
        title: el.querySelector('.search-chat-variant-title')?.innerText ?? '',
        sub: el.querySelector('.search-chat-variant-sub')?.innerText ?? '',
        facts: el.querySelectorAll('.search-chat-variant-facts div').length,
        reason: el.querySelector('.search-chat-variant-reason')?.innerText ?? '',
        href: el.querySelector('a')?.getAttribute('href') ?? '',
      })),
      notes: Array.from(bubble?.querySelectorAll('.search-chat-note') ?? []).map(el => el.innerText.replace(/\\n/g, ' ')),
      chips: Array.from(document.querySelectorAll('.search-chat-chip')).map(el => el.innerText),
      showResults: !!document.querySelector('.search-chat-show-results'),
      catalog: document.querySelector('.search-chat-catalog')?.getAttribute('href') ?? '',
      summaryVisible: summaryRect ? summaryRect.top >= mRect.top - 2 && summaryRect.top < mRect.bottom : false,
      firstCardTopVisible: cRect ? cRect.top < mRect.bottom + 40 : false,
      scroll: { top: messages.scrollTop, max: messages.scrollHeight - messages.clientHeight },
    };
  })()`)
  const ordinaryAsks = await asks()
  check('Автозапуск «расшифровать встречу…»: ordinary-ответ в чате с вариантами (3–6 карточек: имя, компания/мета, цена/доступ, причина, ссылка)', ordinaryChat.route === 'ordinary' && ordinaryChat.variants.length >= 3 && ordinaryChat.variants.length <= 6 && ordinaryChat.variants.every(item => item.title.length > 0 && item.sub.length > 0 && item.facts >= 1 && item.reason.length > 0 && /^#?\/models\?model=/.test(item.href)), JSON.stringify(ordinaryChat.variants))
  check('Автозапуск: в ответе есть summary, оговорки поиска, follow-up подсказки и кнопки «Показать результаты»/каталог', /Подобрал варианты/i.test(ordinaryChat.text) && ordinaryChat.notes.some(note => /Языковая поддержка не указана/.test(note)) && ordinaryChat.chips.length >= 2 && ordinaryChat.showResults === true && ordinaryChat.catalog === '#/models', JSON.stringify({ notes: ordinaryChat.notes.length, chips: ordinaryChat.chips.length }))
  check('Автозапуск: вопрос и summary видны в начале ленты (скролл к вопросу, а не к концу длинного ответа)', ordinaryChat.summaryVisible === true && ordinaryChat.firstCardTopVisible === true && ordinaryChat.scroll.top < ordinaryChat.scroll.max, JSON.stringify(ordinaryChat.scroll))
  check('Автозапуск: запрос ушёл без history (новый диалог) и без лишних полей', ordinaryAsks.length === 1 && ordinaryAsks[0].query === 'расшифровать встречу на русском бесплатно' && ordinaryAsks[0].history === undefined && ordinaryAsks[0].ignored === undefined, JSON.stringify(ordinaryAsks))
  await shot('search-chat-ordinary-1440')

  // Карточка варианта из чата → карточка модели → «назад» возвращает поиск (?q=).
  const variantHref = await page.attr('.search-chat-variant-head', 'href')
  await page.click('.search-chat-variant-head', { index: 0 })
  await page.waitFor("location.hash.startsWith('#/models?model=')", { label: 'переход к карточке из чата' })
  await page.waitFor("!!document.querySelector('.model-standalone, .model-modal-panel')", { timeout: 8000, label: 'карточка модели из чата' })
  await page.waitFor("!document.querySelector('.search-chat')", { label: 'чат закрыт при переходе на карточку' })
  check('Карточка варианта из чата открывает карточку модели, чат закрывается', route(await page.currentHash()) === route(variantHref) && (await page.count('.model-standalone, .model-modal-panel')) === 1, `hash=${await page.currentHash()}, href=${variantHref}`)
  await page.back()
  await page.waitFor("location.hash.startsWith('#/?') && location.hash.includes('q=')", { timeout: 8000, label: 'возврат из карточки в поиск' })
  await page.waitFor("!!document.querySelector('.smart-search-panel') && document.querySelectorAll('.smart-search-result').length > 0", { timeout: 8000, label: 'поиск восстановлен после карточки из чата' })
  await page.sleep(200)
  const restoredFromChat = await page.evaluate("({ value: document.querySelector('#smart-search-input')?.value ?? '', panel: !!document.querySelector('.smart-search-panel'), chat: !!document.querySelector('.search-chat'), results: document.querySelectorAll('.smart-search-result').length })")
  check('Возврат с карточки, открытой из чата: ?q= восстановлен, панель поиска открыта, чат закрыт', restoredFromChat.value === 'расшифровать встречу на русском бесплатно' && restoredFromChat.panel === true && restoredFromChat.chat === false && restoredFromChat.results > 0, JSON.stringify(restoredFromChat))

  // Закрытие кликом по фону; повторный автозапуск не срабатывает.
  await page.focus('#smart-search-input')
  await page.press('Enter')
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 3000, label: 'чат по Enter после возврата' })
  await page.waitFor("!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= 1", { timeout: 15000, label: 'ordinary-ответ после возврата' })
  await page.sleep(250)
  await page.clickAt(24, 450)
  await page.waitFor("!document.querySelector('.search-chat')", { label: 'закрытие чата по фону' })
  await page.sleep(250)
  const afterBackdrop = await page.evaluate("({ active: document.activeElement?.id, panel: !!document.querySelector('.smart-search-panel') })")
  check('Клик по фону закрывает чат и возвращает фокус в поиск', afterBackdrop.active === 'smart-search-input' && afterBackdrop.panel === true, JSON.stringify(afterBackdrop))
  await page.sleep(2000)
  check('После закрытия чата автозапуск для того же запроса не повторяется', (await page.count('.search-chat')) === 0)

  // ── 8.5 Enter → ИИ сразу; живой ответ Qwen; карточки, фокус-трап ─────────
  await hookAsks()
  await page.fill('#smart-search-input', 'Какая модель лучше для кода и агентов?')
  await page.press('Enter')
  const tEnter = Date.now()
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 2500, label: 'чат по Enter' })
  const enterOpenMs = Date.now() - tEnter
  const typingShown = await page.evaluate("!!document.querySelector('.search-chat .is-typing')")
  check('Enter запускает ИИ сразу: чат открывается без паузы, показан индикатор «ИИ печатает»', enterOpenMs < 1300 && typingShown === true, JSON.stringify({ enterOpenMs, typingShown }))
  await page.waitFor("!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= 1", { timeout: 100000, label: 'ответ модели (Qwen)' })
  await page.sleep(400)
  const modelChat = await page.evaluate(`(() => {
    const messages = document.querySelector('.search-chat-messages');
    const rows = Array.from(document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)'));
    const row = rows[rows.length - 1];
    const bubble = row?.querySelector('.search-chat-bubble.is-assistant');
    const mRect = messages.getBoundingClientRect();
    const summaryRect = bubble?.querySelector('.search-chat-text')?.getBoundingClientRect();
    const firstCard = bubble?.querySelector('.search-chat-variant');
    const cRect = firstCard?.getBoundingClientRect();
    return {
      route: row?.getAttribute('data-route'),
      badges: Array.from(bubble?.querySelectorAll('.search-chat-meta .search-chat-badge') ?? []).map(el => el.innerText),
      text: bubble?.querySelector('.search-chat-text')?.innerText ?? '',
      variants: Array.from(bubble?.querySelectorAll('.search-chat-variant') ?? []).map(el => ({
        title: el.querySelector('.search-chat-variant-title')?.innerText ?? '',
        facts: el.querySelectorAll('.search-chat-variant-facts div').length,
        reason: el.querySelector('.search-chat-variant-reason')?.innerText ?? '',
        limit: el.querySelector('.search-chat-variant-limit')?.innerText ?? '',
        href: el.querySelector('a')?.getAttribute('href') ?? '',
      })),
      verified: !!bubble?.querySelector('.search-chat-verified'),
      chips: Array.from(bubble?.querySelectorAll('.search-chat-chip') ?? []).map(el => el.innerText),
      summaryVisible: summaryRect ? summaryRect.top >= mRect.top - 2 && summaryRect.top < mRect.bottom : false,
      firstCardVisible: cRect ? cRect.top < mRect.bottom : false,
      userBubbles: document.querySelectorAll('.search-chat-bubble.is-user').length,
    };
  })()`)
  const modelAsks = await asks()
  check('Ответ ИИ: маршрут не ordinary, непустой summary, бейдж ответа и рекомендации с причиной/ограничением', modelChat.route !== 'ordinary' && modelChat.route !== null && modelChat.text.length > 20 && modelChat.badges.some(label => /Ответ ИИ|Недостаточно данных|Ответ не подтверждён|Исходная выдача/.test(label)) && modelChat.variants.length >= 1 && modelChat.variants.length <= 6 && modelChat.variants.every(item => item.title.length > 0 && item.reason.length > 0 && /^#?\/models\?model=/.test(item.href)), JSON.stringify({ route: modelChat.route, badges: modelChat.badges, text: modelChat.text.slice(0, 120), variants: modelChat.variants.length }))
  check('Ответ ИИ: у карточек есть цена/доступ из записей сайта и ограничение; при generated — отметка о проверке', modelChat.variants.some(item => item.facts >= 1 && item.limit.length > 0) && (modelChat.route !== 'generated' || modelChat.verified === true), JSON.stringify(modelChat.variants.map(item => ({ title: item.title, facts: item.facts, limit: item.limit.length }))))
  check('Ответ ИИ: summary и первая карточка видны в начале ленты, есть follow-up подсказки', modelChat.summaryVisible === true && modelChat.firstCardVisible === true && modelChat.chips.length >= 1, JSON.stringify({ summaryVisible: modelChat.summaryVisible, firstCardVisible: modelChat.firstCardVisible, chips: modelChat.chips }))
  check('Вопрос к ИИ ушёл без history (первый ход диалога)', modelAsks.length === 1 && modelAsks[0].query === 'Какая модель лучше для кода и агентов?' && modelAsks[0].history === undefined, JSON.stringify(modelAsks))
  await shot('search-chat-model-1440')

  // Фокус-трап: Tab не выводит фокус из диалога.
  const trap = []
  for (let index = 0; index < 4; index += 1) {
    await page.press('Tab')
    trap.push(await page.evaluate("!!document.activeElement?.closest('.search-chat')"))
  }
  check('Фокус-трап: Tab остаётся внутри чат-окна', trap.every(Boolean), JSON.stringify(trap))

  // ── 8.6 Follow-up в окне: история уходит в /api/assistant/ask ────────────
  const beforeFollowUp = modelAsks.length
  await page.focus('.search-chat-input')
  await page.type('.search-chat-input', 'Сравни эти модели между собой')
  await page.press('Enter')
  await page.waitFor("document.querySelectorAll('.search-chat-bubble.is-user').length === 2", { timeout: 4000, label: 'follow-up вопрос в чате' })
  await page.waitFor("!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= 2", { timeout: 100000, label: 'follow-up ответ' })
  await page.sleep(400)
  const followUpChat = await page.evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)'));
    const row = rows[rows.length - 1];
    const bubble = row?.querySelector('.search-chat-bubble.is-assistant');
    return {
      route: row?.getAttribute('data-route'),
      text: bubble?.querySelector('.search-chat-text')?.innerText ?? '',
      userBubbles: document.querySelectorAll('.search-chat-bubble.is-user').length,
      userTexts: Array.from(document.querySelectorAll('.search-chat-bubble.is-user')).map(el => el.innerText),
    };
  })()`)
  const followAsks = (await asks()).slice(beforeFollowUp)
  const followHistory = followAsks[0]?.history ?? []
  check('Follow-up в чате: вопрос добавлен в ленту, ИИ ответил (непустой ответ)', followUpChat.userBubbles === 2 && followUpChat.userTexts[1] === 'Сравни эти модели между собой' && followUpChat.text.length > 15 && followUpChat.route !== null, JSON.stringify(followUpChat))
  check('Follow-up: в запрос ушла history из прошлых реплик (2 сообщения: вопрос и ответ ИИ)', followAsks.length === 1 && followAsks[0].query === 'Сравни эти модели между собой' && Array.isArray(followHistory) && followHistory.length === 2 && followHistory[0].role === 'user' && /Какая модель лучше для кода и агентов\?/.test(followHistory[0].content) && followHistory[1].role === 'assistant' && followHistory[1].content.length > 10, JSON.stringify({ followAsks }))
  await shot('search-chat-followup-1440')

  // ── 8.7 429: понятная ошибка, обратный отсчёт Retry, повтор с history ────
  const before429 = (await asks()).length
  await page.evaluate('window.__searchChatMock429 = true')
  await page.focus('.search-chat-input')
  await page.type('.search-chat-input', 'Сколько VRAM нужно для запуска модели?')
  await page.press('Enter')
  await page.waitFor("!!document.querySelector('.search-chat-bubble.is-error')", { timeout: 5000, label: 'ошибка 429 в чате' })
  await page.sleep(200)
  const errorState = await page.evaluate(`(() => {
    const bubble = document.querySelector('.search-chat-bubble.is-error');
    const retry = bubble?.querySelector('.search-chat-retry');
    return {
      title: bubble?.querySelector('.search-chat-error-title')?.innerText ?? '',
      text: bubble?.innerText ?? '',
      role: bubble?.getAttribute('role'),
      retryLabel: retry?.innerText ?? '',
      retryDisabled: retry?.disabled === true,
      userBubbles: document.querySelectorAll('.search-chat-bubble.is-user').length,
      showResults: !!bubble?.querySelector('.search-chat-link-button'),
      actions: Array.from(bubble?.querySelectorAll('.search-chat-error-actions button') ?? []).map(el => el.innerText),
    };
  })()`)
  check('429: в чате понятная ошибка «Слишком часто» с пояснением лимита и Retry (недоступен до конца отсчёта)', errorState.title === 'Слишком часто' && errorState.role === 'alert' && /Повторить через \d+ с/.test(errorState.retryLabel) && errorState.retryDisabled === true && /6 запросов в минуту/.test(errorState.text) && errorState.showResults === true && errorState.userBubbles === 3, JSON.stringify(errorState))
  await shot('search-chat-429-1440')
  await page.waitFor("document.querySelector('.search-chat-retry') && !document.querySelector('.search-chat-retry').disabled", { timeout: 5000, label: 'Retry доступен после отсчёта' })
  const retryEnabledLabel = await page.text('.search-chat-retry')
  check('429: после отсчёта кнопка Retry снова активна', retryEnabledLabel === 'Повторить', retryEnabledLabel)
  await page.evaluate('window.__searchChatMock429 = false')
  await page.click('.search-chat-retry')
  await page.waitFor("!document.querySelector('.search-chat-bubble.is-error')", { timeout: 5000, label: 'ошибка ушла после Retry' })
  await page.waitFor("!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= 3", { timeout: 15000, label: 'ответ после Retry' })
  await page.sleep(350)
  const retryChat = await page.evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)'));
    const row = rows[rows.length - 1];
    const bubble = row?.querySelector('.search-chat-bubble.is-assistant');
    return {
      route: row?.getAttribute('data-route'),
      text: bubble?.querySelector('.search-chat-text')?.innerText ?? '',
      actions: Array.from(bubble?.querySelectorAll('.search-chat-action') ?? []).map(el => el.getAttribute('href')),
      userBubbles: document.querySelectorAll('.search-chat-bubble.is-user').length,
      typing: !!document.querySelector('.search-chat .is-typing'),
    };
  })()`)
  const retryAsks = (await asks()).slice(before429)
  const retryRequest = retryAsks[retryAsks.length - 1] ?? {}
  check('Retry после 429: повторный запрос с той же history (4 реплики), без дублирования вопроса пользователя', retryAsks.length === 2 && retryRequest.query === 'Сколько VRAM нужно для запуска модели?' && Array.isArray(retryRequest.history) && retryRequest.history.length === 4 && retryRequest.history[0].role === 'user' && retryRequest.history[3].role === 'assistant' && retryChat.userBubbles === 3, JSON.stringify({ retryAsks: retryAsks.map(item => ({ query: item.query, history: item.history?.length })), retryChat: { route: retryChat.route, userBubbles: retryChat.userBubbles } }))
  check('Retry после 429: ответ получен (memory-маршрут с калькулятором), индикатор печати снят', retryChat.route === 'memory' && /Недостаточно данных/i.test(retryChat.text) && retryChat.actions.includes('#/calculator') && retryChat.typing === false, JSON.stringify(retryChat))
  await shot('search-chat-retry-1440')

  // ── 8.8 «Показать результаты поиска»: не теряем обычный поиск ────────────
  await page.click('.search-chat-show-results')
  await page.waitFor("!document.querySelector('.search-chat')", { label: '«Показать результаты» закрывает чат' })
  await page.sleep(250)
  const shown = await page.evaluate("({ value: document.querySelector('#smart-search-input')?.value ?? '', panel: !!document.querySelector('.smart-search-panel'), hash: location.hash, foot: !!document.querySelector('.smart-search-foot'), empty: !!document.querySelector('.smart-search-empty') })")
  check('«Показать результаты поиска»: чат закрыт, панель поиска открыта по последнему вопросу, ?q= синхронизирован', shown.panel === true && shown.value === 'Сколько VRAM нужно для запуска модели?' && /[?&]q=/.test(shown.hash) && shown.foot === true, JSON.stringify(shown))
  await page.press('Escape')
  await page.waitFor("!document.querySelector('.smart-search-panel')", { label: 'Escape закрывает панель после чата' })
  check('Escape после закрытия чата закрывает панель поиска и не теряет запрос', (await page.evaluate("document.querySelector('#smart-search-input')?.value")) === 'Сколько VRAM нужно для запуска модели?')

  // ── 8.9 Мобильный 390: полноэкранный чат, без горизонтального скролла ────
  await page.open('/', { viewport: VIEWPORTS.w390, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.type('#smart-search-input', 'расшифровать встречу на русском бесплатно')
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 6000, label: 'мобильный автозапуск чата' })
  await page.waitFor("!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= 1", { timeout: 15000, label: 'мобильный ordinary-ответ' })
  await page.sleep(400)
  const mobileChat = await page.evaluate(`(() => {
    const chat = document.querySelector('.search-chat');
    const r = chat.getBoundingClientRect();
    const input = document.querySelector('.search-chat-input')?.getBoundingClientRect();
    const close = document.querySelector('.search-chat-close')?.getBoundingClientRect();
    const send = document.querySelector('.search-chat-send')?.getBoundingClientRect();
    const messages = document.querySelector('.search-chat-messages');
    const firstCard = document.querySelector('.search-chat-variant')?.getBoundingClientRect();
    const mRect = messages.getBoundingClientRect();
    return {
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
      vw: innerWidth, vh: innerHeight, scrollWidth: document.documentElement.scrollWidth,
      input: input ? { left: input.left, right: input.right, top: input.top, bottom: input.bottom } : null,
      close: close ? { left: close.left, right: close.right, top: close.top } : null,
      send: send ? { left: send.left, right: send.right } : null,
      bodyOverflow: getComputedStyle(document.body).overflow,
      firstCardVisible: firstCard ? firstCard.top >= mRect.top - 2 && firstCard.top < mRect.bottom : false,
      messagesScrollable: messages.scrollHeight > messages.clientHeight,
      chips: document.querySelectorAll('.search-chat-chip').length,
    };
  })()`)
  check('390px: чат занимает весь экран (шторка), без горизонтального скролла, поле ввода и кнопки в пределах экрана', mobileChat.rect.x === 0 && mobileChat.rect.y === 0 && mobileChat.rect.width === mobileChat.vw && mobileChat.rect.height === mobileChat.vh && mobileChat.scrollWidth <= mobileChat.vw + 1 && mobileChat.input && mobileChat.input.left >= 0 && mobileChat.input.right <= mobileChat.vw && mobileChat.send && mobileChat.send.right <= mobileChat.vw && mobileChat.close && mobileChat.close.right <= mobileChat.vw, JSON.stringify(mobileChat))
  check('390px: лента сообщений скроллится, summary и первая карточка видны, follow-up подсказки на месте, фон заблокирован', mobileChat.firstCardVisible === true && mobileChat.messagesScrollable === true && mobileChat.chips >= 2 && mobileChat.bodyOverflow === 'hidden', JSON.stringify({ firstCardVisible: mobileChat.firstCardVisible, scrollable: mobileChat.messagesScrollable, chips: mobileChat.chips, bodyOverflow: mobileChat.bodyOverflow }))
  await shot('search-chat-mobile-390')
  await page.press('Escape')
  await page.waitFor("!document.querySelector('.search-chat')", { label: 'Escape закрывает мобильный чат' })
  await page.sleep(250)
  const mobileAfter = await page.evaluate("({ bodyOverflow: getComputedStyle(document.body).overflow, active: document.activeElement?.id, panel: !!document.querySelector('.smart-search-panel'), scrollWidth: document.documentElement.scrollWidth, vw: innerWidth })")
  check('390px: после Escape фон разблокирован, фокус в поиске, горизонтального скролла нет', mobileAfter.bodyOverflow !== 'hidden' && mobileAfter.active === 'smart-search-input' && mobileAfter.panel === true && mobileAfter.scrollWidth <= mobileAfter.vw + 1, JSON.stringify(mobileAfter))
}
