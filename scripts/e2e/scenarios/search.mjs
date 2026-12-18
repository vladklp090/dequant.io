// §1/§10: быстрый поиск без ИИ — фильтры из запроса, снятие условий,
// диаризация vs транскрибация, VRAM без обещаний совместимости, пустая выдача,
// клавиатура, названия моделей и словоформы, мобильная панель.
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
}
