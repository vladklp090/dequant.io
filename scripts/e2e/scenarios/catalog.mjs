// §2/§8/§10: каталог — 499 моделей (15 редакционных + 484 онлайн), вкладки со
// счётчиками, фильтры в URL, OR/AND, активные метки, сброс, opt-in неподтверждённых
// бенчмарков, избранное+fav=1, сортировки, даты ДД.ММ.ГГГГ, «Нет данных»,
// старые ссылки/якоря, отсутствие дублей.
export default async function catalogScenario(ctx) {
  const { page, check, checkEq, checkContains, shot, VIEWPORTS } = ctx

  const hashParams = () => page.evaluate("Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] ?? ''))")
  const countText = () => page.text('.catalog-result-count')
  const waitCount = (n, timeout = 8000) => page.waitFor(`(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('Найдено: ${n} ')`, { timeout, label: `Найдено: ${n}` })
  const openCatalog = (query = '', options = {}) => page.open(`/models${query}`, {
    viewport: VIEWPORTS.w1440,
    theme: 'winter',
    waitFor: "(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('Найдено:') && !!document.querySelector('.model-card')",
    ...options,
  })
  const clickSidebar = async (text) => {
    await page.clickText('.catalog-sidebar label.filter-option', text)
  }
  // ---------- 1. Базовая выдача, вкладки, счётчики ----------
  await openCatalog()
  await waitCount(499)
  const kicker = await page.text('.catalog-explorer-head .kicker')
  check('Заголовок каталога: «Каталог · 499 моделей»', /499\s+моделей/i.test(kicker ?? ''), kicker)
  const scopeTabs = (await page.texts('.catalog-scope-tabs button')).map(text => text.replace(/\s+/g, ' '))
  checkEq('Вкладки со счётчиками: Все 499 / Редакционный рейтинг 15 / Онлайн HF 484', scopeTabs, ['Все модели 499', 'Редакционный рейтинг 15', 'Онлайн HF 484'])
  const intro = await page.text('.page-intro, .page-intro-wrap, main')
  checkContains('В описании каталога сравнение доступно для моделей из каталога', intro, 'сравните до трёх моделей из каталога')
  check('На странице 24 карточки (первая страница пагинации)', (await page.count('.model-card')) === 24, `карточек: ${await page.count('.model-card')}`)
  check('Сначала идут 15 редакционных карточек', (await page.count('.editorial-card')) === 15, `редакционных: ${await page.count('.editorial-card')}`)
  check('Карточек из онлайн-среза на первой странице — 9', (await page.count('.online-card')) === 9, `онлайн: ${await page.count('.online-card')}`)
  checkContains('Счётчик выдачи: «Найдено: 499 моделей · показано 24»', await countText(), 'Найдено: 499 моделей · показано 24')
  check('В каталоге нет зимнего декора (рабочая область)', (await page.count('.winter-decor')) === 0)
  const sources = await page.text('.catalog-sources')
  checkContains('Указан редакционный срез с датой проверки', sources, 'проверено 11.12.2026')
  checkContains('Указан онлайн-снимок с датой', sources, 'Онлайн-снимок')
  const snapshotTime = await page.attr('.catalog-sources time', 'datetime')
  check('У онлайн-снимка есть машиночитаемая дата (time[datetime])', Boolean(snapshotTime && !Number.isNaN(Date.parse(snapshotTime))), String(snapshotTime))
  await shot('catalog-1440-winter')

  // ---------- 2. Вкладки разделов ----------
  await page.clickText('.catalog-scope-tabs button', 'Редакционный рейтинг')
  await page.waitFor("location.hash.includes('source=editorial')", { label: 'вкладка editorial в URL' })
  await waitCount(15)
  check('Вкладка «Редакционный рейтинг»: 15 моделей, только редакционные карточки', (await page.count('.model-card')) === 15 && (await page.count('.online-card')) === 0, `всего=${await page.count('.model-card')}, онлайн=${await page.count('.online-card')}`)
  check('Вкладка editorial: в URL source=editorial', (await hashParams()).source === 'editorial', JSON.stringify(await hashParams()))
  const sidebarGroupsEditorial = await page.texts('.catalog-sidebar .filter-group legend')
  check('В редакционном разделе скрыты онлайн-фильтры (бенчмарки/год)', !sidebarGroupsEditorial.some(text => /БЕНЧМАРК|ГОД/i.test(text)), JSON.stringify(sidebarGroupsEditorial))

  await page.clickText('.catalog-scope-tabs button', 'Онлайн HF')
  await page.waitFor("location.hash.includes('source=online')", { label: 'вкладка online в URL' })
  await waitCount(484)
  check('Вкладка «Онлайн HF»: 484 модели, только онлайн-карточки', (await page.count('.editorial-card')) === 0 && (await page.count('.online-card')) === 24, `редакционных=${await page.count('.editorial-card')}, онлайн=${await page.count('.online-card')}`)
  check('Вкладка online: в URL source=online', (await hashParams()).source === 'online', JSON.stringify(await hashParams()))
  const sidebarGroupsOnline = await page.texts('.catalog-sidebar .filter-group legend')
  check('В онлайн-разделе скрыты редакционные фильтры (доступ/веса/возможности)', sidebarGroupsOnline.some(text => /ГОД/i.test(text)) && !sidebarGroupsOnline.some(text => /ДОСТУП|ВЕСА|ВОЗМОЖНОСТИ/i.test(text)), JSON.stringify(sidebarGroupsOnline))
  await page.clickText('.catalog-scope-tabs button', 'Все модели')
  await page.waitFor("!location.hash.includes('source=')", { label: 'возврат ко всем моделям' })
  await waitCount(499)

  // ---------- 3. Фильтр задачи: URL, активная метка, счётчик, OR/AND ----------
  await clickSidebar('Расшифровка речи')
  await page.waitFor("location.hash.includes('task=speech')", { label: 'task=speech в URL' })
  await waitCount(42)
  const paramsTask = await hashParams()
  checkEq('Фильтр «Расшифровка речи» пишется в URL (task=speech)', paramsTask.task, 'speech')
  check('Активная метка «Расшифровка речи» появилась', (await page.texts('.active-filter-chip')).some(text => text.includes('Расшифровка речи')), JSON.stringify(await page.texts('.active-filter-chip')))
  check('После фильтра задачи счётчик и выдача обновились (42)', (await countText()).includes('42'), await countText())
  check('Карточки после фильтра — только онлайн-модели речи', (await page.count('.editorial-card')) === 0 && (await page.count('.online-card')) > 0)
  check('Кнопка «Сбросить всё» доступна при активных фильтрах', await page.exists('.catalog-reset-link'))
  await shot('catalog-filtered-1440')

  // OR внутри одной группы: + OCR
  await clickSidebar('Распознавание текста (OCR)')
  await page.waitFor("location.hash.includes('ocr')", { label: 'task=speech,ocr в URL' })
  await waitCount(84)
  const paramsOr = await hashParams()
  checkEq('OR внутри группы: task=speech,ocr', paramsOr.task, 'speech,ocr')
  check('OR: две активные метки задач', (await page.count('.active-filter-chip')) === 2, JSON.stringify(await page.texts('.active-filter-chip')))
  check('OR: выдача объединяет обе задачи (84)', (await countText()).includes('84'), await countText())

  // AND между группами: сброс и task=llm + access=subscription
  await page.click('.catalog-reset-link')
  await page.waitFor("location.hash === '#/models' || location.hash === '#/models?'", { label: 'сброс фильтров' })
  await waitCount(499)
  check('Сброс фильтров: активных меток нет', (await page.count('.active-filter-chip')) === 0)
  await clickSidebar('Языковые модели')
  await page.waitFor("location.hash.includes('task=llm')", { label: 'task=llm в URL' })
  await clickSidebar('Подписка')
  await page.waitFor("location.hash.includes('access=subscription')", { label: 'access=subscription в URL' })
  await page.waitFor("(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('Найдено: 10 ')", { label: 'AND: 10 моделей' })
  const paramsAnd = await hashParams()
  checkEq('AND между группами: task=llm и access=subscription в URL', [paramsAnd.task, paramsAnd.access], ['llm', 'subscription'])
  check('AND: в выдаче только редакционные модели (10)', (await page.count('.model-card')) === 10 && (await page.count('.online-card')) === 0, `всего=${await page.count('.model-card')}, онлайн=${await page.count('.online-card')}`)
  const serverCounts = await page.evaluate("Array.from(document.querySelectorAll('.catalog-sidebar .filter-option')).slice(0, 12).map(el => el.innerText.replace(/\\s+/g, ' ').trim())")
  check('У опций фильтров показаны числа совпадений', serverCounts.some(text => /\d+$/.test(text)), JSON.stringify(serverCounts.slice(0, 4)))
  await page.click('.catalog-reset-link')
  await waitCount(499)

  // ---------- 4. Неподтверждённые бенчмарки: opt-in ----------
  const optinText = await page.text('.catalog-sidebar .filter-optin')
  check('Есть opt-in «Неподтверждённые бенчмарки» с пояснением', /неподтверждённые бенчмарки/i.test(optinText ?? '') && (optinText ?? '').length > 40, optinText)
  checkContains('Opt-in объясняет, что строгие фильтры учитывают только подтверждённые данные', (optinText ?? '').toLowerCase(), 'строгие фильтры по умолчанию учитывают только подтверждённые данные')
  check('По умолчанию группа «Бенчмарки» не показывает неподтверждённые варианты', !(await page.texts('.catalog-sidebar .filter-group legend')).some(text => /БЕНЧМАРК/i.test(text)) && !(await page.texts('.catalog-sidebar .filter-option-label')).some(text => /Без подтверждения Hub/.test(text)), JSON.stringify(await page.texts('.catalog-sidebar .filter-option-label')))
  await page.click('.catalog-sidebar .filter-optin')
  await page.waitFor("location.hash.includes('unverified=1')", { label: 'unverified=1 в URL' })
  await page.sleep(250)
  const optinChips = await page.texts('.active-filter-chip')
  checkContains('Включение opt-in добавляет метку «Неподтверждённые бенчмарки»', optinChips.join(' | '), 'Неподтверждённые бенчмарки')
  const benchLegend = await page.texts('.catalog-sidebar .filter-group legend')
  check('После opt-in появляется группа «Бенчмарки»', benchLegend.some(text => /БЕНЧМАРК/i.test(text)), JSON.stringify(benchLegend))
  const benchOptions = await page.texts('.catalog-sidebar .filter-option-label')
  check('После opt-in появляется опция «Без подтверждения Hub»', benchOptions.some(text => /Без подтверждения Hub/.test(text)), JSON.stringify(benchOptions))
  await clickSidebar('Без подтверждения Hub')
  await page.waitFor("location.hash.includes('bench=unverified')", { label: 'bench=unverified в URL' })
  await waitCount(84)
  const paramsBench = await hashParams()
  checkEq('Opt-in + выбор бенчмарка: bench=unverified и unverified=1 в URL', [paramsBench.bench, paramsBench.unverified], ['unverified', '1'])
  check('Выдача неподтверждённых бенчмарков: 84 онлайн-модели', (await countText()).includes('84') && (await page.count('.editorial-card')) === 0, await countText())
  const unverifiedCards = await page.count('.online-card-unverified')
  check('Карточки явно помечены «без проверки Hub»', unverifiedCards > 0, `помечено карточек: ${unverifiedCards}`)
  await shot('catalog-unverified-1440')
  await page.click('.catalog-reset-link')
  await waitCount(499)
  await page.waitFor("!location.hash.includes('unverified')", { label: 'opt-in сброшен' })
  check('Сброс убирает opt-in и группу «Бенчмарки»', !(await page.texts('.catalog-sidebar .filter-group legend')).some(text => /БЕНЧМАРК/i.test(text)) && (await page.count('.active-filter-chip')) === 0)

  // ---------- 5. Поиск по каталогу ----------
  await page.fill('.catalog-search input', 'whisper')
  await page.waitFor("location.hash.includes('q=whisper')", { label: 'q=whisper в URL' })
  await waitCount(11)
  check('Поиск по каталогу: «whisper» → 11 онлайн-моделей', (await countText()).includes('11') && (await page.count('.editorial-card')) === 0, await countText())
  checkContains('Поиск отображается активной меткой', (await page.texts('.active-filter-chip')).join(' | '), 'Поиск: «whisper»')
  await page.click('button[aria-label="Очистить поиск"]')
  await page.waitFor("!location.hash.includes('q=')", { label: 'q удалён из URL' })
  await waitCount(499)
  check('Очистка поиска возвращает 499 моделей', (await countText()).includes('499'), await countText())

  // Поиск по названию бенчмарка без opt-in: пусто + подсказка про неподтверждённые замеры
  await page.fill('.catalog-search input', 'SWE-bench')
  await page.waitFor("location.hash.includes('q=SWE-bench')", { label: 'q=SWE-bench в URL' })
  await page.waitFor("!!document.querySelector('.catalog-empty')", { timeout: 6000, label: 'пустая выдача по бенчмарку без opt-in' })
  const benchEmpty = await page.text('.catalog-empty')
  check('Поиск по названию бенчмарка без opt-in: «Ничего не найдено» и подсказка включить неподтверждённые замеры', /Ничего не найдено/.test(benchEmpty ?? '') && /неподтверждённые бенчмарки/i.test(benchEmpty ?? ''), benchEmpty)
  await page.click('button[aria-label="Очистить поиск"]')
  await page.waitFor("!location.hash.includes('q=')", { label: 'q удалён после пустой выдачи' })
  await waitCount(499)

  // ---------- 6. Избранное и fav=1 ----------
  const favBefore = await page.attr('.editorial-card .card-icon-action', 'aria-pressed')
  const firstUid = await page.attr('.editorial-card', 'data-uid')
  check('До добавления избранное пустое', favBefore === 'false', `aria-pressed=${favBefore}`)
  await page.click('.editorial-card .card-icon-action')
  await page.waitFor("document.querySelector('.editorial-card .card-icon-action')?.getAttribute('aria-pressed') === 'true'", { label: 'избранное добавлено' })
  const storedFav = await page.evaluate("localStorage.getItem('dequant-favorites')")
  check('Избранное сохраняется в localStorage (dequant-favorites)', storedFav?.includes(firstUid), `${storedFav} (uid=${firstUid})`)
  check('Кнопка избранного не раскрывает карточку', (await page.count('.model-modal-panel')) === 0 && !(await page.currentHash()).includes('model='))
  await page.click('.catalog-fav-toggle')
  await page.waitFor("location.hash.includes('fav=1')", { label: 'fav=1 в URL' })
  await waitCount(1)
  check('Фильтр «Избранное»: fav=1, одна карточка и метка', (await page.count('.model-card')) === 1 && (await page.count('.active-filter-chip')) === 1 && (await page.texts('.active-filter-chip')).some(text => text.includes('Только избранное')), `карточек=${await page.count('.model-card')}`)
  checkContains('Кнопка «Избранное» показывает счётчик', await page.text('.catalog-fav-toggle'), 'Избранное · 1')
  await page.reload()
  await waitCount(1)
  check('Избранное и fav=1 сохраняются после перезагрузки', (await page.count('.model-card')) === 1 && (await hashParams()).fav === '1' && (await page.attr('.editorial-card .card-icon-action', 'aria-pressed')) === 'true')
  // Снять единственную модель из избранного, оставаясь в fav=1 → пустое состояние.
  await page.click('.editorial-card .card-icon-action')
  await page.waitFor("document.querySelectorAll('.model-card').length === 0 && !!document.querySelector('.catalog-empty')", { label: 'пустое избранное' })
  const emptyFav = await page.text('.catalog-empty')
  check('Пустое избранное: показано пустое состояние с объяснением, условия не ослаблены', (await countText()).includes('совпадений нет') && /Ничего не найдено/.test(emptyFav) && (await hashParams()).fav === '1', await countText())
  check('Пустое избранное: есть кнопка «Сбросить фильтры»', (await page.count('.catalog-empty .outline-button')) === 1)
  check('Пустое избранное: кнопка «Избранное» без счётчика', !/·\s*1/.test(await page.text('.catalog-fav-toggle')), await page.text('.catalog-fav-toggle'))
  await page.click('.catalog-empty .outline-button')
  await page.waitFor("!location.hash.includes('fav=')", { label: 'сброс из пустого состояния' })
  await waitCount(499)
  check('Сброс из пустого избранного возвращает 499 моделей', (await countText()).includes('499'), await countText())

  // ---------- 7. Сортировки ----------
  await page.select('.catalog-sort-field select', 'newest')
  await page.waitFor("location.hash.includes('sort=newest')", { label: 'sort=newest в URL' })
  await page.waitFor("!document.querySelector('.editorial-card')", { label: 'новые сначала — онлайн-карточки' })
  const newestCards = await page.evaluate("Array.from(document.querySelectorAll('.model-card')).slice(0, 12).map(el => ({ online: el.classList.contains('online-card'), date: el.querySelector('.online-model-date time')?.getAttribute('datetime') ?? null }))")
  const newestDates = newestCards.map(item => item.date).filter(Boolean).map(value => Date.parse(value))
  check('Сортировка «Сначала новые»: первая страница — онлайн-модели с датами', newestCards.every(item => item.online) && newestDates.length >= 10, JSON.stringify(newestCards.slice(0, 3)))
  check('Сортировка «Сначала новые»: даты по убыванию', newestDates.every((value, index) => index === 0 || newestDates[index - 1] >= value), JSON.stringify(newestDates.slice(0, 6)))
  await page.select('.catalog-sort-field select', 'score')
  await page.waitFor("location.hash.includes('sort=score')", { label: 'sort=score в URL' })
  await page.waitFor("document.querySelectorAll('.editorial-card').length === 15", { label: 'балл: 15 редакционных впереди' })
  const scoreList = (await page.texts('.editorial-card .model-card-score')).map(text => parseInt(text, 10))
  check('Сортировка «По редакционному баллу»: баллы по убыванию', scoreList.length === 15 && scoreList.every((value, index) => index === 0 || scoreList[index - 1] >= value), JSON.stringify(scoreList))
  await page.select('.catalog-sort-field select', 'name')
  await page.waitFor("location.hash.includes('sort=name')", { label: 'sort=name в URL' })
  await page.sleep(200)
  const sortNameNames = await page.evaluate("Array.from(document.querySelectorAll('.model-card')).map(el => { const title = el.querySelector('.model-card-title')?.innerText.trim() ?? ''; return el.classList.contains('editorial-card') ? ((el.querySelector('.model-card-company')?.innerText.trim() ?? '') + ' ' + title).trim() : title })")
  const normalizeName = text => text.toLowerCase().replace(/ё/g, 'е')
  check('Сортировка «По названию»: названия упорядочены (разработчик + модель / репозиторий)', sortNameNames.length === 24 && sortNameNames.every((value, index) => index === 0 || normalizeName(sortNameNames[index - 1]).localeCompare(normalizeName(value), 'ru') <= 0), JSON.stringify(sortNameNames.slice(0, 6)))
  await page.select('.catalog-sort-field select', 'default')
  await page.waitFor("!location.hash.includes('sort=')", { label: 'sort убран из URL' })
  await waitCount(499)

  // ---------- 8. Даты ДД.ММ.ГГГГ и «Нет данных» ----------
  const cardDates = await page.texts('.online-card .online-model-date time')
  check('Даты на онлайн-карточках в формате ДД.ММ.ГГГГ', cardDates.length === 9 && cardDates.every(text => /^\d{2}\.\d{2}\.\d{4}$/.test(text)), JSON.stringify(cardDates))
  await page.fill('.catalog-search input', 'kelly-bundy')
  await page.waitFor("location.hash.includes('q=kelly-bundy')", { label: 'q=kelly-bundy' })
  await page.waitFor("document.querySelectorAll('.model-card').length === 1", { label: 'одна карточка kelly-bundy' })
  const noDateCard = await page.text('.online-card .online-model-date')
  checkContains('Карточка без даты появления показывает «Нет данных»', noDateCard, 'Нет данных')
  await page.click('button[aria-label="Очистить поиск"]')
  await waitCount(499)

  // ---------- 9. Старые ссылки и якоря ----------
  await openCatalog('?task=speech')
  await waitCount(42)
  check('Старая ссылка /models?task=speech: фильтр применён и виден в URL', (await hashParams()).task === 'speech' && (await page.texts('.active-filter-chip')).some(text => text.includes('Расшифровка речи')))

  await page.open('/models?model=anthropic-fable', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('.model-standalone')" })
  check('Старая ссылка ?model=<id>: открывается самостоятельная карточка (не overlay)', (await page.count('.model-standalone')) === 1 && (await page.count('.model-modal-panel')) === 0)
  checkEq('Standalone-карточка редакционной модели: заголовок', await page.text('.model-detail-title'), 'Claude Fable 5.2')
  check('В standalone-карточке есть «Сравнить» и ссылка назад', (await page.count('.model-detail-actions .card-action')) === 2 && (await page.attr('.model-back-link', 'href')) === '#/models')

  await page.open('/models?model=online%3Apyannote%2Fspeaker-diarization-3.1', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('.model-standalone')" })
  checkEq('Прямая ссылка на онлайн-модель: заголовок', await page.text('.model-detail-title'), 'speaker-diarization-3.1')
  check('Прямая ссылка на онлайн-модель: доступна кнопка «Сравнить»', (await page.texts('.model-detail-actions .card-action')).some(text => text === 'Сравнить'), JSON.stringify(await page.texts('.model-detail-actions .card-action')))
  const missingBlock = await page.text('.model-detail-missing')
  checkContains('Онлайн-карточка честно перечисляет «Нет данных» (лицензия, языки, память, стоимость)', missingBlock, 'Нет данных')
  checkContains('Онлайн-карточка: «Нет данных» про разделение говорящих', missingBlock, 'разделение говорящих')
  checkContains('Онлайн-карточка: бенчмарки из лидербордов Hub', await page.text('.model-detail-section[aria-labelledby="model-detail-benchmarks"]'), 'Результаты бенчмарков')
  check('Онлайн-карточка: есть ссылка на Hugging Face', await page.exists('a[href="https://huggingface.co/pyannote/speaker-diarization-3.1"]'))

  await page.open('/models?model=online%3Ananico%2Fkelly-bundy', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('.model-standalone')" })
  const kellyFacts = await page.text('.model-detail-facts')
  checkContains('Онлайн-карточка без даты: «Появилась на Hub» → «Нет данных»', kellyFacts, 'Нет данных')
  checkContains('Онлайн-карточка без бенчмарков: «Бенчмарки» → «Нет данных»', kellyFacts, 'Нет данных')
  check('Онлайн-карточка: дата отсутствует в time/тексте как «Нет данных»', /появилась на hub\s+нет данных/i.test(kellyFacts.replace(/\s+/g, ' ')), kellyFacts.slice(0, 200))
  const kellyBench = await page.text('.model-detail-section[aria-labelledby="model-detail-benchmarks"]')
  checkContains('Онлайн-карточка без бенчмарков: раздел объясняет отсутствие данных', kellyBench, 'Нет данных')

  // Якоря рейтинга и матрицы
  for (const [anchor] of [['#editorial-models'], ['#ranking'], ['#compare']]) {
    await page.open(`/models${anchor}`, { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.model-card').length > 0" })
    await page.sleep(500)
    const anchorState = await page.evaluate(`(() => { const el = document.getElementById(${JSON.stringify(anchor.slice(1))}); if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, scrollY: window.scrollY, text: el.innerText.slice(0, 120) } })()`)
    check(`Якорь ${anchor}: элемент существует и каталог прокручен к нему`, Boolean(anchorState) && anchorState.scrollY > 100 && anchorState.top > -40 && anchorState.top < 300, JSON.stringify(anchorState))
    if (anchor === '#ranking') checkContains('Якорь #ranking ведёт к рейтингу с весами', (anchorState?.text ?? '').toLowerCase(), 'рейтинг под вашу задачу')
    if (anchor === '#compare') checkContains('Якорь #compare ведёт к сравнительной матрице', (anchorState?.text ?? '').toLowerCase(), 'сравнительная матрица')
  }

  // Старые маршруты /guides/:slug и /local
  await page.open('/guides/local-model-formats', { viewport: VIEWPORTS.w1440, theme: 'winter' })
  await page.waitFor("location.hash === '#/learn/articles/local-model-formats'", { label: 'редирект /guides/:slug' })
  check('Старая ссылка /guides/:slug перенаправляется в /learn/articles/:slug', (await page.currentHash()) === '#/learn/articles/local-model-formats' && (await page.count('h1')) >= 1 || (await page.count('article, .article-page, .article-layout')) > 0, await page.currentHash())
  await page.open('/local', { viewport: VIEWPORTS.w1440, theme: 'winter' })
  await page.waitFor("location.hash === '#/learn/local'", { label: 'редирект /local' })
  check('Старая ссылка /local перенаправляется в /learn/local', (await page.currentHash()) === '#/learn/local')

  // ---------- 10. Нет дублей: загрузить все 499 и проверить уникальность ----------
  await openCatalog()
  await waitCount(499)
  let clicks = 0
  while (await page.exists('.catalog-more-button') && clicks < 30) {
    await page.click('.catalog-more-button', { settle: 180 })
    clicks += 1
    await page.sleep(90)
  }
  await page.waitForCount('.model-card', 499, { timeout: 15_000, label: 'все 499 карточек загружены' })
  const uids = await page.attrAll('.model-card', 'data-uid')
  const uniqueUids = new Set(uids)
  check('После «Показать ещё» отрисованы все 499 карточек', uids.length === 499, `карточек: ${uids.length}, кликов: ${clicks}`)
  check('Все 499 записей уникальны (нет дублей id)', uniqueUids.size === 499, `уникальных: ${uniqueUids.size}`)
  check('В выдаче 15 редакционных и 484 онлайн-модели', (await page.count('.editorial-card')) === 15 && (await page.count('.online-card')) === 484, `редакционных=${await page.count('.editorial-card')}, онлайн=${await page.count('.online-card')}`)
  check('Кнопка «Показать ещё» исчезает после загрузки всех', (await page.count('.catalog-more-button')) === 0)
  await shot('catalog-all-499-1440')
}
