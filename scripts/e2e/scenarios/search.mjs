// §1/§10: поиск — быстрый поиск без ИИ и чат с ИИ.
//  1) статический режим (ИИ выключен): фильтры из запроса, снятие условий,
//     диаризация vs транскрибация, VRAM без обещаний совместимости, пустая
//     выдача, клавиатура, названия моделей и словоформы, мобильная панель;
//  2) при включённом помощнике (--server=app или --base с ASSISTANT_ENABLED=1):
//     живой плейсхолдер, подсказки, автозапуск по паузе, отдельное чат-окно,
//     и новый контракт помощника (19.12.2026): любой непустой запрос → ИИ.
//     «привет» (автозапуск) → приветствие ИИ + «Куда перейти»; follow-up про
//     код в том же диалоге (history); «абракадабра» → мягкий ответ без
//     ошибки/красного + варианты; «расшифровать встречу…» → ИИ-ответ и
//     варианты (не заглушка); «openai astra» → 429/Retry → ИИ-ответ + карточка
//     в «Куда перейти», но без автоперехода (переход только по клику);
//     «Куда перейти» идёт раньше карточек/источников; мобильный 390; reduced-motion.
// Живых вызовов Qwen — 5 (привет; вопрос про код; «абракадабра»; «расшифровать
// встречу…»; «openai astra» после Retry), чтобы уложиться в лимит 6 запросов/мин.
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
  // Контракт 19.12.2026: любой непустой запрос уходит в ИИ; ответ — текст модели,
  // сразу под ним блок «Куда перейти» (2–4 внутренних варианта), затем карточки
  // и источники; перехода из ответа без клика пользователя нет. В статическом
  // прогоне ИИ выключен — проверяем, что автозапуск не срабатывает.
  // Живых вызовов Qwen за прогон — 5 (привет; вопрос про код в том же диалоге;
  // «абракадабра»; «расшифровать встречу…»; «openai astra» после Retry по 429),
  // чтобы уложиться в лимит 6/мин.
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
  const waitAnswer = (count = 1, timeout = 100000) => page.waitFor(`!document.querySelector('.search-chat .is-typing') && document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error) .search-chat-bubble.is-assistant').length >= ${count}`, { timeout, label: `ответ ИИ #${count}` })
  // Снимок последнего ответа ассистента: текст, бейджи, «Куда перейти», карточки,
  // источники и порядок блоков в DOM/на экране.
  const readAnswer = () => page.evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)'));
    const row = rows[rows.length - 1];
    const bubble = row ? row.querySelector('.search-chat-bubble.is-assistant') : null;
    const messages = document.querySelector('.search-chat-messages');
    const mRect = messages ? messages.getBoundingClientRect() : null;
    const nav = bubble ? bubble.querySelector('.search-chat-nav') : null;
    const firstCard = bubble ? bubble.querySelector('.search-chat-variant') : null;
    const firstSource = bubble ? bubble.querySelector('.search-chat-source') : null;
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const cardRect = firstCard ? firstCard.getBoundingClientRect() : null;
    const sourceRect = firstSource ? firstSource.getBoundingClientRect() : null;
    const before = (a, b) => (!a || !b ? null : Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
    const summaryRect = bubble ? bubble.querySelector('.search-chat-text').getBoundingClientRect() : null;
    return {
      route: row ? row.getAttribute('data-route') : null,
      intent: row ? row.getAttribute('data-intent') : null,
      badges: Array.from(bubble ? bubble.querySelectorAll('.search-chat-meta .search-chat-badge') : []).map(el => el.innerText.trim()),
      badgeClasses: Array.from(bubble ? bubble.querySelectorAll('.search-chat-meta .search-chat-badge') : []).map(el => el.className),
      text: bubble ? (bubble.querySelector('.search-chat-text') ? bubble.querySelector('.search-chat-text').innerText.trim() : '') : '',
      hasError: !!document.querySelector('.search-chat-bubble.is-error, .search-chat-row.is-error'),
      nav: Array.from(bubble ? bubble.querySelectorAll('.search-chat-nav-link') : []).map(el => ({
        label: el.querySelector('.search-chat-nav-label') ? el.querySelector('.search-chat-nav-label').innerText.trim() : '',
        desc: el.querySelector('.search-chat-nav-desc') ? el.querySelector('.search-chat-nav-desc').innerText.trim() : '',
        href: el.getAttribute('href') || '',
      })),
      navLabel: bubble && bubble.querySelector('.search-chat-nav .search-chat-section-label') ? bubble.querySelector('.search-chat-nav .search-chat-section-label').innerText.trim() : '',
      variants: Array.from(bubble ? bubble.querySelectorAll('.search-chat-variant') : []).map(el => ({
        title: el.querySelector('.search-chat-variant-title') ? el.querySelector('.search-chat-variant-title').innerText.trim() : '',
        facts: el.querySelectorAll('.search-chat-variant-facts div').length,
        reason: el.querySelector('.search-chat-variant-reason') ? el.querySelector('.search-chat-variant-reason').innerText.trim() : '',
        limit: el.querySelector('.search-chat-variant-limit') ? el.querySelector('.search-chat-variant-limit').innerText.trim() : '',
        href: el.querySelector('a') ? el.querySelector('a').getAttribute('href') : '',
      })),
      sources: Array.from(bubble ? bubble.querySelectorAll('.search-chat-source') : []).map(el => el.getAttribute('href') || ''),
      verified: !!(bubble && bubble.querySelector('.search-chat-verified')),
      chips: Array.from(bubble ? bubble.querySelectorAll('.search-chat-chip') : []).map(el => el.innerText.trim()),
      userBubbles: document.querySelectorAll('.search-chat-bubble.is-user').length,
      navBeforeCards: before(nav, firstCard),
      navBeforeSources: before(nav, firstSource),
      navBeforeCardsTop: navRect && cardRect ? navRect.top <= cardRect.top + 1 : null,
      navBeforeSourcesTop: navRect && sourceRect ? navRect.top <= sourceRect.top + 1 : null,
      summaryVisible: summaryRect && mRect ? summaryRect.top >= mRect.top - 2 && summaryRect.top < mRect.bottom : false,
      scroll: messages ? { top: messages.scrollTop, max: messages.scrollHeight - messages.clientHeight } : null,
      navVisible: navRect && mRect ? navRect.top >= mRect.top - 2 && navRect.top < mRect.bottom : false,
      firstCardVisible: cardRect && mRect ? cardRect.top < mRect.bottom : false,
    };
  })()`)
  const navHrefs = answer => answer.nav.map(item => item.href)
  const navValid = answer => answer.nav.length >= 2 && answer.nav.length <= 4 && answer.nav.every(item => item.label.length > 0 && item.desc.length > 0 && /^#\//.test(item.href) && !item.href.startsWith('#//'))
  const neutralBadges = answer => !answer.hasError && !answer.badges.some(label => /вне тематики|ошибк|недостаточно данных|не подтверждён/i.test(label)) && !answer.badgeClasses.some(cls => /is-warn|is-error/.test(cls))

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
  await page.waitFor("(document.querySelector('.smart-search-placeholder')?.innerText ?? '').length > 0 && document.querySelector('.smart-search-placeholder')?.innerText !== 'Что вы хотите сделать?'", { timeout: 6000, label: 'плейсхолдер меняется (стирание/печать примера)' })
  const placeholderNext = await page.evaluate("document.querySelector('.smart-search-placeholder')?.innerText ?? ''")
  check('Плейсхолдер: после «Что вы хотите сделать?» печатается/стирается пример из цикла', placeholderNext.length > 0 && placeholderNext !== 'Что вы хотите сделать?', placeholderNext)

  // Восстановление запроса из URL (?q=): клик по полю не вооружает автозапуск.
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

  // ── 8.2b Короткий технический токен «vram» не запускает автозапуск ──────
  await openHome1440()
  await hookAsks()
  await page.type('#smart-search-input', 'vram')
  await page.waitFor("document.querySelectorAll('.smart-search-prompt').length > 0", { label: 'подсказки vram' })
  const vramPrompt = (await page.texts('.smart-search-prompt')).find(text => /VRAM/i.test(text)) ?? ''
  check('Подсказки к «vram»: первым идёт вопрос про VRAM, панель не пустая', /Сколько VRAM нужно для запуска модели\?/.test(vramPrompt), vramPrompt)
  await page.sleep(900)
  check('Короткий технический токен «vram» не запускает автозапуск (чат не открыт, запросов к ИИ нет)', (await page.count('.search-chat')) === 0 && (await page.evaluate('window.__searchChatAsks.length')) === 0)

  // ── 8.3 «привет»: автозапуск по паузе → ответ ИИ + «Куда перейти»; follow-up про код ──
  await openHome1440()
  await hookAsks()
  const tGreet = Date.now()
  await page.type('#smart-search-input', 'привет')
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 7000, label: 'автозапуск чата на «привет»' })
  const greetOpenMs = Date.now() - tGreet
  check('«привет»: автозапуск по паузе (не только Enter) открывает чат с ИИ', greetOpenMs >= 1200 && greetOpenMs <= 4500, `${greetOpenMs} мс`)
  await waitAnswer(1)
  await page.sleep(350)
  const greeting = await readAnswer()
  const greetingAsks = await asks()
  check('«привет»: ответ ИИ — приветствие и предложение задать вопрос по сайту (без источников и карточек)', greeting.route === 'generated' && greeting.intent === 'greeting' && greeting.badges.includes('Ответ ИИ') && greeting.text.length > 25 && /здравствуй|привет|рад|помощник|помогу|подбер|спросите|задайте/i.test(greeting.text) && greeting.variants.length === 0, JSON.stringify({ route: greeting.route, intent: greeting.intent, badges: greeting.badges, text: greeting.text.slice(0, 140), variants: greeting.variants.length }))
  check('«привет»: блок «Куда перейти» сразу под ответом — 2–4 внутренних варианта (каталог и калькулятор гарантированы)', greeting.navLabel === 'Куда перейти' && navValid(greeting) && greeting.nav.some(item => route(item.href) === '/models') && greeting.nav.some(item => route(item.href) === '/calculator'), JSON.stringify(navHrefs(greeting)))
  check('«привет»: нет «ошибок», «вне тематики» и предупреждающих бейджей', neutralBadges(greeting), JSON.stringify({ badges: greeting.badges, classes: greeting.badgeClasses }))
  check('«привет»: запрос ушёл в ИИ без истории (первый ход диалога)', greetingAsks.length === 1 && greetingAsks[0].query === 'привет' && greetingAsks[0].history === undefined, JSON.stringify(greetingAsks))
  await shot('search-chat-greeting-1440')

  // Follow-up в том же диалоге: «привет» → «какая модель для кода?» (история уходит в запрос).
  await page.focus('.search-chat-input')
  await page.type('.search-chat-input', 'Какая модель лучше для кода и агентов?')
  await page.press('Enter')
  await waitAnswer(2)
  await page.sleep(450)
  const modelChat = await readAnswer()
  const chatAsks = await asks()
  const followAsk = chatAsks[1] ?? {}
  const followHistory = followAsk.history ?? []
  check('«привет» → «какая модель для кода?»: follow-up работает, Qwen отвечает по существу и показывает карточки моделей', modelChat.route === 'generated' && modelChat.intent === 'model' && modelChat.badges.includes('Ответ ИИ') && modelChat.text.length > 30 && modelChat.variants.length >= 1 && modelChat.variants.length <= 6 && modelChat.variants.every(item => item.title.length > 0 && item.reason.length > 0 && /^#?\/models\?model=/.test(item.href)), JSON.stringify({ route: modelChat.route, intent: modelChat.intent, badges: modelChat.badges, text: modelChat.text.slice(0, 140), variants: modelChat.variants.length }))
  check('Ответ ИИ про код: у карточек есть цена/доступ из записей сайта и ограничение; ответ проверен', modelChat.variants.some(item => item.facts >= 1 && item.limit.length > 0) && modelChat.verified === true && (await page.count('.search-chat-row.is-assistant.is-error')) === 0, JSON.stringify(modelChat.variants.map(item => ({ title: item.title, facts: item.facts, limit: item.limit.length }))))
  check('«Куда перейти» идёт раньше карточек и источников: 2–4 варианта, включая карточку модели, каталог и калькулятор', modelChat.navLabel === 'Куда перейти' && navValid(modelChat) && modelChat.navBeforeCards === true && modelChat.navBeforeCardsTop !== false && (modelChat.sources.length === 0 || (modelChat.navBeforeSources === true && modelChat.navBeforeSourcesTop !== false)) && modelChat.nav.some(item => item.href.includes('model=openai-astra')) && modelChat.nav.some(item => route(item.href) === '/models') && modelChat.nav.some(item => route(item.href) === '/calculator'), JSON.stringify({ nav: navHrefs(modelChat), beforeCards: modelChat.navBeforeCards, beforeSources: modelChat.navBeforeSources }))
  check('Follow-up: в запрос ушла history из прошлых реплик (вопрос «привет» и ответ ИИ)', chatAsks.length === 2 && followAsk.query === 'Какая модель лучше для кода и агентов?' && Array.isArray(followHistory) && followHistory.length === 2 && followHistory[0].role === 'user' && followHistory[0].content === 'привет' && followHistory[1].role === 'assistant' && followHistory[1].content.length > 10, JSON.stringify({ asks: chatAsks.map(item => ({ query: item.query, history: item.history?.length })) }))
  check('Ответ ИИ: summary и «Куда перейти» видны в начале ленты, follow-up подсказки на месте', modelChat.summaryVisible === true && modelChat.chips.length >= 1, JSON.stringify({ summaryVisible: modelChat.summaryVisible, chips: modelChat.chips }))
  await shot('search-chat-model-1440')

  // Фокус-трап: Tab не выводит фокус из диалога.
  const trap = []
  for (let index = 0; index < 4; index += 1) {
    await page.press('Tab')
    trap.push(await page.evaluate("!!document.activeElement?.closest('.search-chat')"))
  }
  check('Фокус-трап: Tab остаётся внутри чат-окна', trap.every(Boolean), JSON.stringify(trap))

  // Мобильный 390: тот же открытый чат (без нового вызова Qwen) — полноэкранная шторка.
  await page.setViewport({ width: 390, height: 844, mobile: true })
  await page.sleep(450)
  // Возвращаем ленту к началу последнего ответа (после Tab-навигации она могла
  // прокрутиться к follow-up/подвалу): «Куда перейти» должно быть видно сразу
  // под ответом, а карточки — ниже, с прокруткой.
  await page.evaluate(`(() => {
    const messages = document.querySelector('.search-chat-messages');
    const lastUser = Array.from(document.querySelectorAll('.search-chat-row.is-user')).pop();
    if (!messages || !lastUser) return false;
    const delta = lastUser.getBoundingClientRect().top - messages.getBoundingClientRect().top;
    messages.scrollTop = Math.max(0, messages.scrollTop + delta - 8);
    return true;
  })()`)
  await page.sleep(250)
  const mobileChat = await page.evaluate(`(() => {
    const chat = document.querySelector('.search-chat');
    const r = chat.getBoundingClientRect();
    const input = document.querySelector('.search-chat-input')?.getBoundingClientRect();
    const close = document.querySelector('.search-chat-close')?.getBoundingClientRect();
    const send = document.querySelector('.search-chat-send')?.getBoundingClientRect();
    const messages = document.querySelector('.search-chat-messages');
    const rows = Array.from(document.querySelectorAll('.search-chat-row.is-assistant:not(.is-typing):not(.is-error)'));
    const bubble = rows[rows.length - 1]?.querySelector('.search-chat-bubble.is-assistant');
    const nav = bubble?.querySelector('.search-chat-nav')?.getBoundingClientRect();
    const firstCard = bubble?.querySelector('.search-chat-variant')?.getBoundingClientRect();
    const mRect = messages.getBoundingClientRect();
    return {
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
      vw: innerWidth, vh: innerHeight, scrollWidth: document.documentElement.scrollWidth,
      input: input ? { left: input.left, right: input.right } : null,
      close: close ? { left: close.left, right: close.right } : null,
      send: send ? { left: send.left, right: send.right } : null,
      bodyOverflow: getComputedStyle(document.body).overflow,
      navInView: nav ? nav.top >= mRect.top - 2 && nav.top < mRect.bottom : false,
      cardInView: firstCard ? firstCard.top < mRect.bottom : false,
      messagesScrollable: messages.scrollHeight > messages.clientHeight,
      navCount: bubble ? bubble.querySelectorAll('.search-chat-nav-link').length : 0,
      variants: bubble ? bubble.querySelectorAll('.search-chat-variant').length : 0,
      chips: bubble ? bubble.querySelectorAll('.search-chat-chip').length : 0,
    };
  })()`)
  check('390px: чат занимает весь экран (шторка), без горизонтального скролла, поле ввода и кнопки в пределах экрана', mobileChat.rect.x === 0 && mobileChat.rect.y === 0 && mobileChat.rect.width === mobileChat.vw && mobileChat.rect.height === mobileChat.vh && mobileChat.scrollWidth <= mobileChat.vw + 1 && mobileChat.input && mobileChat.input.left >= 0 && mobileChat.input.right <= mobileChat.vw && mobileChat.send && mobileChat.send.right <= mobileChat.vw && mobileChat.close && mobileChat.close.right <= mobileChat.vw, JSON.stringify(mobileChat))
  check('390px: «Куда перейти» (2–4) виден сразу под ответом, карточки и follow-up в ответе, лента скроллится, фон заблокирован', mobileChat.navInView === true && mobileChat.navCount >= 2 && mobileChat.navCount <= 4 && mobileChat.variants >= 1 && mobileChat.messagesScrollable === true && mobileChat.chips >= 1 && mobileChat.bodyOverflow === 'hidden', JSON.stringify({ navInView: mobileChat.navInView, navCount: mobileChat.navCount, variants: mobileChat.variants, cardInView: mobileChat.cardInView, scrollable: mobileChat.messagesScrollable, chips: mobileChat.chips, bodyOverflow: mobileChat.bodyOverflow }))
  await shot('search-chat-mobile-390')
  await page.setViewport({ width: 1440, height: 900 })
  await page.sleep(350)

  // «Показать результаты поиска»: не теряем обычный поиск.
  await page.click('.search-chat-show-results')
  await page.waitFor("!document.querySelector('.search-chat')", { label: '«Показать результаты» закрывает чат' })
  await page.sleep(300)
  const shown = await page.evaluate("({ value: document.querySelector('#smart-search-input')?.value ?? '', panel: !!document.querySelector('.smart-search-panel'), hash: location.hash, foot: !!document.querySelector('.smart-search-foot'), results: document.querySelectorAll('.smart-search-result').length })")
  check('«Показать результаты поиска»: чат закрыт, панель поиска открыта по последнему вопросу, ?q= синхронизирован', shown.panel === true && shown.value === 'Какая модель лучше для кода и агентов?' && /[?&]q=/.test(shown.hash) && shown.foot === true && shown.results > 0, JSON.stringify(shown))
  await page.press('Escape')
  await page.waitFor("!document.querySelector('.smart-search-panel')", { label: 'Escape закрывает панель после чата' })
  check('Escape после закрытия чата закрывает панель поиска и не теряет запрос', (await page.evaluate("document.querySelector('#smart-search-input')?.value")) === 'Какая модель лучше для кода и агентов?')

  // ── 8.4 «абракадабра»: мягкий ответ ИИ без ошибки/красного + «Куда перейти» ──
  await openHome1440()
  await hookAsks()
  await page.type('#smart-search-input', 'абракадабра')
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 7000, label: 'автозапуск чата на бессмыслицу' })
  await waitAnswer(1)
  await page.sleep(350)
  const nonsense = await readAnswer()
  const nonsenseAsks = await asks()
  check('«абракадабра»: ИИ мягко отвечает («Не совсем понял запрос…» / «уточните»), без отказа и без «вне тематики»', nonsense.route === 'generated' && nonsense.intent === 'nonsense' && /не совсем понял|не понял|уточн|чем могу|помогу|подбер|помочь/i.test(nonsense.text) && nonsense.text.length > 25 && nonsense.variants.length === 0, JSON.stringify({ route: nonsense.route, intent: nonsense.intent, text: nonsense.text.slice(0, 160), variants: nonsense.variants.length }))
  check('«абракадабра»: нет ошибки/красного и предупреждающих бейджей; нейтральный статус', neutralBadges(nonsense) && nonsense.badges.some(label => ['Ответ ИИ', 'Помощь по сайту', 'Нужно уточнить'].includes(label)), JSON.stringify({ badges: nonsense.badges, classes: nonsense.badgeClasses, hasError: nonsense.hasError }))
  check('«абракадабра»: «Куда перейти» — 2–4 внутренних варианта (каталог и калькулятор на месте)', nonsense.navLabel === 'Куда перейти' && navValid(nonsense) && nonsense.nav.some(item => route(item.href) === '/models') && nonsense.nav.some(item => route(item.href) === '/calculator'), JSON.stringify(navHrefs(nonsense)))
  check('«абракадабра»: запрос ушёл в ИИ без истории', nonsenseAsks.length === 1 && nonsenseAsks[0].query === 'абракадабра' && nonsenseAsks[0].history === undefined, JSON.stringify(nonsenseAsks))
  await shot('search-chat-nonsense-1440')
  await page.press('Escape')
  await page.waitFor("!document.querySelector('.search-chat')", { label: 'Escape закрывает чат бессмыслицы' })
  await page.sleep(2000)
  check('После закрытия чата бессмыслицы автозапуск не повторяется', (await page.count('.search-chat')) === 0)

  // ── 8.5 «расшифровать встречу на русском бесплатно»: ИИ-ответ + варианты, не заглушка ──
  await openHome1440()
  await hookAsks()
  await page.type('#smart-search-input', 'расшифровать встречу на русском бесплатно')
  await page.waitFor("document.querySelectorAll('.smart-search-prompt').length > 0", { label: 'подсказки к примеру' })
  const examplePrompts = await page.texts('.smart-search-prompt')
  check('Во время ввода вылетают подсказки-вопросы и остаются результаты поиска', examplePrompts.length >= 2 && examplePrompts.some(text => /расшифровк/i.test(text)) && (await page.count('.smart-search-result')) > 0, JSON.stringify(examplePrompts))
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 7000, label: 'автозапуск чата на «расшифровать встречу…»' })
  await waitAnswer(1)
  await page.sleep(450)
  const general = await readAnswer()
  const generalAsks = await asks()
  check('«расшифровать встречу…»: ИИ отвечает по существу (не детерминированная заглушка «Подобрал варианты…»)', general.route === 'generated' && general.intent === 'general' && general.text.length > 40 && !/Подобрал варианты|без обращения к модели/i.test(general.text) && general.variants.length >= 1 && general.variants.length <= 6 && general.variants.every(item => /^#?\/models\?model=/.test(item.href)), JSON.stringify({ route: general.route, intent: general.intent, text: general.text.slice(0, 160), variants: general.variants.length }))
  check('«расшифровать встречу…»: карточки/варианты с оговорками; «Куда перейти» раньше карточек и источников', navValid(general) && general.navLabel === 'Куда перейти' && general.navBeforeCards === true && general.navBeforeCardsTop !== false && (general.sources.length === 0 || (general.navBeforeSources === true && general.navBeforeSourcesTop !== false)) && general.variants.some(item => item.limit.length > 0), JSON.stringify({ nav: navHrefs(general), beforeCards: general.navBeforeCards, beforeSources: general.navBeforeSources, variants: general.variants.length }))
  check('«расшифровать встречу…»: ответ ИИ без ошибок/предупреждений, запрос ушёл без истории', neutralBadges(general) && general.badges.includes('Ответ ИИ') && generalAsks.length === 1 && generalAsks[0].query === 'расшифровать встречу на русском бесплатно' && generalAsks[0].history === undefined, JSON.stringify({ badges: general.badges, asks: generalAsks.map(item => ({ query: item.query, history: item.history?.length })) }))
  await shot('search-chat-general-1440')
  await page.press('Escape')
  await page.waitFor("!document.querySelector('.search-chat')", { label: 'Escape закрывает чат обычного запроса' })

  // ── 8.6 «openai astra»: 429 → Retry → ИИ-ответ и варианты; карточка НЕ открывается сама ──
  await openHome1440()
  await hookAsks()
  await page.evaluate('window.__searchChatMock429 = true')
  await page.type('#smart-search-input', 'openai astra')
  await page.waitFor("!!document.querySelector('.search-chat')", { timeout: 7000, label: 'автозапуск чата «openai astra»' })
  await page.waitFor("!!document.querySelector('.search-chat-bubble.is-error')", { timeout: 12000, label: '429 в чате' })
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
  check('429: в чате понятная ошибка «Слишком часто» с пояснением лимита и Retry (недоступен до конца отсчёта)', errorState.title === 'Слишком часто' && errorState.role === 'alert' && /Повторить через \d+ с/.test(errorState.retryLabel) && errorState.retryDisabled === true && /6 запросов в минуту/.test(errorState.text) && errorState.showResults === true && errorState.userBubbles === 1, JSON.stringify(errorState))
  await shot('search-chat-429-1440')
  await page.waitFor("document.querySelector('.search-chat-retry') && !document.querySelector('.search-chat-retry').disabled", { timeout: 6000, label: 'Retry доступен после отсчёта' })
  check('429: после отсчёта кнопка Retry снова активна', (await page.text('.search-chat-retry')) === 'Повторить')
  await page.evaluate('window.__searchChatMock429 = false')
  await page.click('.search-chat-retry')
  await page.waitFor("!document.querySelector('.search-chat-bubble.is-error')", { timeout: 5000, label: 'ошибка ушла после Retry' })
  await waitAnswer(1)
  await page.sleep(450)
  const astra = await readAnswer()
  const astraAsks = await asks()
  const astraHash = await page.currentHash()
  check('«openai astra» после Retry: ИИ отвечает и предлагает варианты, без ошибки', astra.route === 'generated' && astra.intent === 'model' && astra.text.length > 25 && astra.badges.some(label => /Ответ ИИ|Помощь по сайту/.test(label)) && astra.variants.length >= 1 && astra.variants.length <= 6, JSON.stringify({ route: astra.route, intent: astra.intent, badges: astra.badges, text: astra.text.slice(0, 160), variants: astra.variants.length }))
  check('«openai astra»: «Куда перейти» — 2–4 варианта: карточка модели, каталог, калькулятор; блок раньше карточек', astra.navLabel === 'Куда перейти' && navValid(astra) && astra.nav.some(item => /^#\/models\?model=/.test(item.href) && item.href.includes('openai-astra')) && astra.nav.some(item => route(item.href) === '/models') && astra.nav.some(item => route(item.href) === '/calculator') && astra.navBeforeCards === true, JSON.stringify({ nav: navHrefs(astra), beforeCards: astra.navBeforeCards }))
  check('«openai astra» НЕ открывает карточку сам: URL не /models?model=…, карточки/оверлея нет, чат остаётся открыт', !/^#\/models\?model=/.test(astraHash) && (await page.count('.model-standalone, .model-modal-panel')) === 0 && (await page.count('.search-chat')) === 1, `hash=${astraHash}`)
  check('Retry после 429: повторный запрос с тем же вопросом, без дублирования реплики пользователя', astraAsks.length === 2 && astraAsks.every(item => item.query === 'openai astra') && astraAsks[1].history === undefined && astra.userBubbles === 1, JSON.stringify({ asks: astraAsks.map(item => ({ query: item.query, history: item.history?.length })), userBubbles: astra.userBubbles }))
  await shot('search-chat-openai-astra-1440')

  // Переход — только по явному клику пользователя по варианту «Куда перейти».
  const navCardHref = await page.evaluate("(() => { const el = Array.from(document.querySelectorAll('.search-chat-nav-link')).find(a => /model=openai-astra/.test(a.getAttribute('href') ?? '')); return el ? el.getAttribute('href') : null })()")
  check('«Куда перейти»: карточка GPT-6.2 Astra — внутренняя ссылка', typeof navCardHref === 'string' && /^#\/models\?model=/.test(navCardHref), String(navCardHref))
  await page.click('.search-chat-nav-link[href*="model=openai-astra"]')
  await page.waitFor("location.hash.startsWith('#/models?model=')", { timeout: 6000, label: 'переход по клику на вариант «Куда перейти»' })
  await page.waitFor("!!document.querySelector('.model-standalone, .model-modal-panel')", { timeout: 9000, label: 'карточка модели после клика' })
  check('Клик по варианту «Куда перейти» открывает карточку модели, чат закрывается', route(await page.currentHash()) === route(navCardHref) && (await page.count('.model-standalone, .model-modal-panel')) === 1 && (await page.count('.search-chat')) === 0, `hash=${await page.currentHash()}, href=${navCardHref}`)
}
