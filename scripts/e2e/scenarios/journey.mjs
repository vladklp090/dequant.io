// §10: сквозной путь — запрос про интервью → условия и результаты → карточка →
// сравнение (онлайн-пары) → возврат без потери запросов/фильтров/скролла/фокуса;
// переход из поиска в каталог с фильтром; старый рейтинг (#editorial-models,
// #ranking, #compare); вопрос про 12 ГБ VRAM без обещаний совместимости.
export default async function journeyScenario(ctx) {
  const { page, check, checkEq, checkContains, shot, VIEWPORTS } = ctx

  const INTERVIEW = 'Нужно бесплатно расшифровать интервью на русском и различать участников'
  const countOf = text => {
    const match = String(text ?? '').match(/(\d+)\s+из\s+(\d+)/)
    return match ? { differing: Number(match[1]), total: Number(match[2]) } : null
  }
  const tableState = () => page.evaluate(`(() => {
    const table = document.querySelector('.compare-dialog-table');
    if (!table) return null;
    const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.innerText.replace(/\\s+/g, ' ').trim());
    const rows = Array.from(table.querySelectorAll('tbody tr')).filter(tr => tr.querySelector('th')).map(tr => ({
      label: tr.querySelector('th').innerText.replace(/\\s+/g, ' ').trim(),
      cells: Array.from(tr.querySelectorAll('td')).map(td => td.innerText.replace(/\\s+/g, ' ').trim()),
      links: Array.from(tr.querySelectorAll('td a')).map(a => a.getAttribute('href')),
    }));
    const differing = rows.filter(row => new Set(row.cells).size > 1);
    const countText = document.querySelector('.compare-diff-count')?.innerText.replace(/\\s+/g, ' ').trim() ?? '';
    return { headers, rows, colCount: headers.length, differing: differing.length, total: rows.length, countText, byLabel: Object.fromEntries(rows.map(row => [row.label, row])) };
  })()`)
  const diffState = () => page.evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('.compare-dialog-table tbody tr')).filter(tr => tr.querySelector('th')).map(tr => ({
      label: tr.querySelector('th').innerText.trim(),
      cells: Array.from(tr.querySelectorAll('td')).map(td => td.innerText.replace(/\\s+/g, ' ').trim()),
    }));
    const countText = document.querySelector('.compare-diff-count')?.innerText.replace(/\\s+/g, ' ').trim() ?? '';
    return { countText, visible: rows.length, differing: rows.filter(row => new Set(row.cells).size > 1).length, labels: rows.map(row => row.label) };
  })()`)
  const searchState = () => page.evaluate(`(() => ({
    value: document.querySelector('#smart-search-input')?.value ?? null,
    chips: Array.from(document.querySelectorAll('.smart-search-filters button')).map(el => el.innerText.trim()),
    results: Array.from(document.querySelectorAll('.smart-search-result strong')).map(el => el.innerText.trim()),
    notes: Array.from(document.querySelectorAll('.smart-search-notes p')).map(el => el.innerText.replace(/\\s+/g, ' ').trim()),
    panel: !!document.querySelector('.smart-search-panel'),
    foot: document.querySelector('.smart-search-foot')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
    hash: location.hash,
    tray: !!document.querySelector('.compare-tray'),
    bodyClass: document.body.classList.contains('has-compare-tray'),
    footerPad: getComputedStyle(document.querySelector('.site-footer')).paddingBottom,
  }))()`)
  const openHome = () => page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  const waitSearch = async (expectedResults) => {
    await page.waitFor("!!document.querySelector('.smart-search-panel') && document.querySelectorAll('.smart-search-result').length > 0", { timeout: 10_000, label: 'результаты поиска' })
    await page.waitFor(`document.querySelectorAll('.smart-search-result').length === ${expectedResults}`, { timeout: 8000, label: `результатов: ${expectedResults}` })
    await page.sleep(150)
  }

  // ================= A. Запрос → условия/результаты → карточка → сравнение → назад =================
  await openHome()
  await page.fill('#smart-search-input', INTERVIEW)
  await waitSearch(3)
  const find1 = await searchState()
  checkEq('§10: запрос про интервью → 4 условия', find1.chips, ['Расшифровка речи', 'Бесплатно', 'Русский язык', 'Разделение говорящих'])
  checkEq('§10: запрос про интервью → 3 модели диаризации', find1.results.length, 3)
  check('§10: все три результата — модели speaker-diarization/диаризации', find1.results.every(title => /diarization|diar/i.test(title)), JSON.stringify(find1.results))
  check('§10: предупреждения про бесплатность, язык и отдельную функцию диаризации', find1.notes.some(note => note.includes('Стоимость не указана в онлайн-каталоге')) && find1.notes.some(note => note.includes('Языковая поддержка не указана')) && find1.notes.some(note => note.includes('Разделение говорящих — отдельная функция')), JSON.stringify(find1.notes))
  check('§10: запрос сохраняется в URL', /[?&]q=/.test(find1.hash), find1.hash)
  await shot('journey-search-interview-1440')

  // клик по первому результату → карточка
  await page.click('.smart-search-result', { index: 0 })
  await page.waitFor("!!document.querySelector('.model-standalone')", { timeout: 8000, label: 'карточка из поиска' })
  await page.waitFor("!!document.querySelector('#model-detail-title')", { label: 'заголовок карточки' })
  await page.sleep(250)
  const card1 = await page.evaluate("({ title: document.querySelector('#model-detail-title')?.innerText.trim(), hash: location.hash, standalone: !!document.querySelector('.model-standalone'), actions: Array.from(document.querySelectorAll('.model-detail-actions .card-action')).map(el => el.innerText.trim()) })")
  check('§10: результат поиска открывает карточку модели', card1.standalone === true && card1.title === 'speaker-diarization-3.1', JSON.stringify(card1))
  check('§10: карточка из поиска доступна по прямой ссылке ?model=online:…', card1.hash.includes('model=online%3Apyannote%2Fspeaker-diarization-3.1'), card1.hash)
  checkContains('§10: в карточке есть действие «Сравнить»', card1.actions.join(' | '), 'Сравнить')
  let trayText = ''
  await page.clickText('.model-detail-actions .card-action', 'Сравнить')
  await page.waitFor("!!document.querySelector('.compare-tray')", { label: 'трей после выбора в карточке' })
  trayText = await page.evaluate("document.querySelector('.compare-tray').innerText.replace(/\\s+/g, ' ').trim()")
  check('§10: выбор модели в карточке добавляет её в трей (1/3)', trayText.includes('Выбрано: 1/3') && trayText.includes('speaker-diarization-3.1'), trayText)

  // системный «назад» → поиск восстановлен из URL
  await page.back()
  await page.waitFor("location.hash.startsWith('#/?') && location.hash.includes('q=')", { timeout: 8000, label: 'возврат к поиску' })
  await waitSearch(3)
  const back1 = await searchState()
  check('§10: «назад» с карточки восстанавливает запрос, условия и 3 результата', back1.value === INTERVIEW && JSON.stringify(back1.chips) === JSON.stringify(['Расшифровка речи', 'Бесплатно', 'Русский язык', 'Разделение говорящих']) && back1.results.length === 3, JSON.stringify({ value: back1.value, chips: back1.chips, results: back1.results }))
  check('§10: на главной трей сравнения скрыт, футер без лишнего отступа', back1.tray === false && back1.bodyClass === false && parseFloat(back1.footerPad) < 170, JSON.stringify({ tray: back1.tray, bodyClass: back1.bodyClass, footerPad: back1.footerPad }))
  await shot('journey-search-restored-1440')

  // второй результат → карточка → вторая модель в сравнении → диалог с двумя онлайн-моделями
  await page.click('.smart-search-result', { index: 1 })
  await page.waitFor("!!document.querySelector('.model-standalone')", { timeout: 8000, label: 'вторая карточка из поиска' })
  await page.sleep(250)
  checkEq('§10: вторая карточка из поиска', await page.text('#model-detail-title'), 'speaker-diarization-community-1')
  await page.clickText('.model-detail-actions .card-action', 'Сравнить')
  await page.waitFor("(document.querySelector('.compare-tray')?.innerText ?? '').includes('Выбрано: 2/3')", { label: 'выбрано 2/3' })
  await page.click('.tray-open')
  await page.waitFor("!!document.querySelector('.compare-dialog')", { label: 'диалог сравнения онлайн-пары' })
  await page.sleep(260)
  const onlineTable = await tableState()
  const onlineCount = countOf(onlineTable?.countText)
  checkEq('§10: сравнение двух онлайн-моделей — 2 столбца', onlineTable.colCount, 3)
  check('§10: у онлайн-моделей балл и оценки — «Нет данных»', ['Итоговый балл', 'Интеллект', 'Документы', 'Ценность', 'Открытость'].every(label => onlineTable.byLabel[label].cells.every(cell => cell === 'Нет данных')), JSON.stringify(Object.fromEntries(['Итоговый балл', 'Интеллект'].map(label => [label, onlineTable.byLabel[label].cells]))))
  check('§10: у онлайн-моделей цена/контекст/локально/лучше всего — «Нет данных»', ['Цена доступа', 'Контекст', 'Локально', 'Лучше всего'].every(label => onlineTable.byLabel[label].cells.every(cell => cell === 'Нет данных')))
  check('§10: «Задачи» у диаризационных моделей — «Расшифровка речи»', onlineTable.byLabel['Задачи'].cells.every(cell => cell.includes('Расшифровка речи')), JSON.stringify(onlineTable.byLabel['Задачи'].cells))
  check('§10: «Бенчмарк» — результаты или честное «Нет данных»', onlineTable.byLabel['Бенчмарк'].cells.every(cell => cell === 'Нет данных' || /%|№/.test(cell)), JSON.stringify(onlineTable.byLabel['Бенчмарк'].cells))
  check('§10: «Дата появления» у онлайн-моделей — ДД.ММ.ГГГГ', onlineTable.byLabel['Дата появления'].cells.every(cell => /^\d{2}\.\d{2}\.\d{4}$/.test(cell)), JSON.stringify(onlineTable.byLabel['Дата появления'].cells))
  check('§10: «Первоисточник» — HF-ссылки обеих моделей', onlineTable.byLabel['Первоисточник'].links.length === 2 && onlineTable.byLabel['Первоисточник'].links.every(href => /^https:\/\/huggingface\.co\/pyannote\//.test(href)), JSON.stringify(onlineTable.byLabel['Первоисточник'].links))
  check('§10: счётчик «Отличий: N из 16» совпадает с фактическими различиями', onlineCount?.total === 16 && onlineCount?.differing === onlineTable.differing, `${onlineTable.countText}; фактически ${onlineTable.differing} из ${onlineTable.total}`)
  await page.click('.compare-diff-toggle')
  await page.waitFor("document.querySelector('.compare-diff-toggle')?.getAttribute('aria-pressed') === 'true'", { label: '«Только различия» в онлайн-паре' })
  await page.sleep(180)
  const onlineDiff = await diffState()
  check('§10: «Только различия» в онлайн-паре оставляет только различающиеся строки', onlineDiff.visible === onlineDiff.differing && onlineDiff.differing === onlineTable.differing && onlineDiff.visible > 0, JSON.stringify({ visible: onlineDiff.visible, labels: onlineDiff.labels, count: onlineDiff.countText }))
  check('§10: «Только различия» скрывает одинаковые «Нет данных» (балл, оценки, цена)', onlineDiff.labels.every(label => !['Итоговый балл', 'Интеллект', 'Цена доступа', 'Контекст', 'Локально', 'Лучше всего'].includes(label)), JSON.stringify(onlineDiff.labels))
  await shot('journey-compare-online-1440')
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.compare-dialog', { timeout: 4000, label: 'закрытие диалога на карточке' })
  await page.sleep(300)
  check('§10: после закрытия сравнения карточка и выбранные модели остаются', (await page.count('.model-standalone')) === 1 && (await page.text('.compare-tray'))?.includes('Выбрано: 2/3'))
  check('§10: фокус возвращён на кнопку «Сравнить» в трее', await page.evaluate("document.activeElement === document.querySelector('.tray-open')"))

  // назад → поиск снова восстановлен
  await page.back()
  await page.waitFor("location.hash.startsWith('#/?') && location.hash.includes('q=')", { timeout: 8000, label: 'повторный возврат к поиску' })
  await waitSearch(3)
  const back2 = await searchState()
  check('§10: повторный «назад» снова восстанавливает поиск (запрос, условия, результаты)', back2.value === INTERVIEW && back2.chips.length === 4 && back2.results.length === 3, JSON.stringify({ value: back2.value, chips: back2.chips, results: back2.results }))

  // ================= B. Поиск → каталог с фильтром → третья модель → сравнение → возврат =================
  await page.clickText('.desktop-nav a', 'Модели')
  await page.waitFor("location.hash === '#/models'", { label: 'переход в каталог из шапки' })
  await page.waitFor("(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('499')", { timeout: 10_000, label: 'каталог загружен' })
  await page.waitForCount('.editorial-card', 15)
  await page.sleep(400)
  check('§10: выбранные в поиске модели сохранились в трее при переходе в каталог (2/3)', (await page.text('.compare-tray'))?.includes('Выбрано: 2/3'), await page.text('.compare-tray'))
  // фильтр «Расшифровка речи»
  await page.clickText('.catalog-sidebar label.filter-option', 'Расшифровка речи')
  await page.waitFor("location.hash.includes('task=speech')", { label: 'task=speech в каталоге' })
  await page.waitFor("(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('Найдено: 42 ')", { label: '42 модели речи' })
  await page.sleep(300)
  check('§10: фильтр «Расшифровка речи» применён в каталоге (42 модели, метка)', (await page.texts('.active-filter-chip')).some(text => text.includes('Расшифровка речи')) && (await page.text('.catalog-result-count'))?.includes('42'))
  // третья модель из отфильтрованного каталога
  await page.click('.online-card .card-action', { index: 0 })
  await page.waitFor("(document.querySelector('.compare-tray')?.innerText ?? '').includes('Выбрано: 3/3')", { label: 'выбрано 3/3 в каталоге' })
  // карточка overlay из отфильтрованного каталога: фильтр, скролл и фокус
  await page.scrollIntoView('.online-card:nth-child(3)')
  const onlineCardsInfo = await page.evaluate("Array.from(document.querySelectorAll('.online-card')).slice(0, 3).map(el => ({ title: el.querySelector('.model-card-title')?.innerText.trim(), trigger: el.querySelector('.model-card-title')?.id }))")
  await page.click('.online-card .model-card-title', { index: 2 })
  await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'overlay из отфильтрованного каталога' })
  await page.sleep(250)
  const overlayOpen = await page.evaluate("({ hash: location.hash, scrollY: Math.round(scrollY), title: document.querySelector('#model-detail-title')?.innerText.trim(), bodyOverflow: document.body.style.overflow })")
  check('§10: карточка из отфильтрованного каталога открывается overlay с task=speech и model=', overlayOpen.hash.includes('task=speech') && overlayOpen.hash.includes('model=online'), overlayOpen.hash)
  check('§10: overlay открыт на выбранной карточке', overlayOpen.title === onlineCardsInfo[2].title, `${overlayOpen.title} vs ${onlineCardsInfo[2].title}`)
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.model-modal-panel', { timeout: 4000, label: 'закрытие overlay из каталога' })
  await page.sleep(320)
  const afterOverlay = await page.evaluate("({ hash: location.hash, scrollY: Math.round(scrollY), active: document.activeElement?.id, chip: Array.from(document.querySelectorAll('.active-filter-chip')).map(el => el.innerText.trim()), count: document.querySelector('.catalog-result-count')?.innerText.trim(), bodyOverflow: document.body.style.overflow })")
  check('§10: возврат из карточки сохраняет фильтр task=speech и 42 модели', afterOverlay.hash === '#/models?task=speech' && afterOverlay.chip.some(text => text.includes('Расшифровка речи')) && afterOverlay.count.includes('42'), JSON.stringify(afterOverlay))
  check('§10: возврат из карточки сохраняет скролл', Math.abs(afterOverlay.scrollY - overlayOpen.scrollY) <= 3, `при открытии ${overlayOpen.scrollY}, после закрытия ${afterOverlay.scrollY}`)
  check('§10: возврат из карточки возвращает фокус на исходную карточку', afterOverlay.active === onlineCardsInfo[2].trigger, `ожидался ${onlineCardsInfo[2].trigger}, активен ${afterOverlay.active}`)
  check('§10: блокировка прокрутки после закрытия overlay снята', afterOverlay.bodyOverflow === '')

  // сравнение трёх онлайн-моделей из отфильтрованного каталога
  const scrollBeforeDialog = await page.scrollY()
  await page.click('.tray-open')
  await page.waitFor("!!document.querySelector('.compare-dialog')", { label: 'диалог сравнения трёх онлайн' })
  await page.sleep(260)
  const threeOnline = await tableState()
  const pairs = await page.evaluate("Array.from(document.querySelectorAll('.compare-pair-switch button')).map(el => ({ text: el.innerText.trim(), pressed: el.getAttribute('aria-pressed') }))")
  check('§10: сравнение трёх онлайн-моделей — 4 столбца и 4 кнопки пар', threeOnline.colCount === 4 && pairs.length === 4, JSON.stringify({ colCount: threeOnline.colCount, pairs: pairs.map(pair => pair.text) }))
  check('§10: у всех трёх онлайн-моделей балл — «Нет данных»', threeOnline.byLabel['Итоговый балл'].cells.every(cell => cell === 'Нет данных'), JSON.stringify(threeOnline.byLabel['Итоговый балл'].cells))
  check('§10: счётчик отличий для трёх онлайн-моделей совпадает', countOf(threeOnline.countText)?.differing === threeOnline.differing && countOf(threeOnline.countText)?.total === 16, `${threeOnline.countText}; фактически ${threeOnline.differing} из ${threeOnline.total}`)
  await page.click('.compare-pair-switch button', { index: 1 })
  await page.waitFor("document.querySelectorAll('.compare-pair-switch button')[1]?.getAttribute('aria-pressed') === 'true'", { label: 'пара из трёх онлайн' })
  await page.sleep(220)
  const pairOnline = await tableState()
  check('§10: пара из трёх онлайн-моделей — 2 столбца и пересчитанный счётчик', pairOnline.colCount === 3 && countOf(pairOnline.countText)?.differing === pairOnline.differing, `${pairOnline.countText}; colCount=${pairOnline.colCount}`)
  await page.clickText('.compare-pair-switch button', 'Все три')
  await page.waitFor("document.querySelectorAll('.compare-pair-switch button')[0]?.getAttribute('aria-pressed') === 'true'", { label: 'возврат ко всем трём' })
  await page.sleep(200)
  await page.click('.compare-diff-toggle')
  await page.waitFor("document.querySelector('.compare-diff-toggle')?.getAttribute('aria-pressed') === 'true'", { label: '«Только различия» для трёх онлайн' })
  await page.sleep(180)
  const diffOnline3 = await diffState()
  check('§10: «Только различия» для трёх онлайн-моделей показывает только различающиеся строки', diffOnline3.visible === diffOnline3.differing && diffOnline3.visible === threeOnline.differing && diffOnline3.visible > 0, JSON.stringify({ visible: diffOnline3.visible, labels: diffOnline3.labels }))
  await shot('journey-compare-three-online-1440')
  const activeBeforeClose = await page.evaluate("document.activeElement?.getAttribute('aria-label') || document.activeElement?.className || document.activeElement?.tagName")
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.compare-dialog', { timeout: 4000, label: 'закрытие сравнения трёх онлайн' })
  await page.sleep(320)
  const afterCompare = await page.evaluate("({ hash: location.hash, chip: Array.from(document.querySelectorAll('.active-filter-chip')).map(el => el.innerText.trim()), count: document.querySelector('.catalog-result-count')?.innerText.trim(), scrollY: Math.round(scrollY), tray: document.querySelector('.compare-tray')?.innerText.replace(/\\s+/g, ' ').trim(), trayOpenFocused: document.activeElement === document.querySelector('.tray-open') })")
  check('§10: после сравнения фильтр и выдача каталога сохранены', afterCompare.hash === '#/models?task=speech' && afterCompare.chip.some(text => text.includes('Расшифровка речи')) && afterCompare.count.includes('42'), JSON.stringify({ hash: afterCompare.hash, chip: afterCompare.chip, count: afterCompare.count }))
  check('§10: после сравнения скролл каталога сохранён', Math.abs(afterCompare.scrollY - scrollBeforeDialog) <= 3, `до диалога ${scrollBeforeDialog}, после ${afterCompare.scrollY}`)
  check('§10: после закрытия сравнения фокус на «Сравнить» в трее', afterCompare.trayOpenFocused === true && activeBeforeClose !== undefined, `фокус до: ${activeBeforeClose}, после: ${afterCompare.trayOpenFocused}`)
  await page.click('.tray-clear')
  await page.waitForGone('.compare-tray', { timeout: 3000, label: 'очистка трея' })
  await page.sleep(200)
  check('§10: «Очистить» в трее не сбрасывает фильтр каталога', (await page.texts('.active-filter-chip')).some(text => text.includes('Расшифровка речи')) && (await page.text('.catalog-result-count'))?.includes('42'))

  // ================= C. Старый рейтинг и якоря =================
  await page.goto('/', { timeout: 8000 })
  await page.waitFor("document.querySelectorAll('.landing-task').length === 9", { label: 'главная перед переходом к рейтингу' })
  await page.sleep(600)
  await page.clickText('.landing-ranking a', 'Настроить рейтинг')
  await page.waitFor("location.hash === '#/models#editorial-models'", { timeout: 8000, label: 'переход к #editorial-models' })
  await page.waitFor("document.querySelectorAll('.model-card').length > 0 && !!document.getElementById('editorial-models')", { label: 'каталог с якорем' })
  await page.sleep(900)
  const rankingAnchor = await page.evaluate(`(() => { const anchor = document.getElementById('editorial-models'); const r = anchor?.getBoundingClientRect(); return { hash: location.hash, scrollY: Math.round(scrollY), top: r ? Math.round(r.top) : null, count: document.querySelector('.catalog-result-count')?.innerText.trim(), ranking: !!document.getElementById('ranking'), compare: !!document.getElementById('compare'), tabs: Array.from(document.querySelectorAll('.catalog-scope-tabs button')).map(el => el.innerText.replace(/\\s+/g, ' ').trim()) } })()`)
  check('§10: ссылка «Настроить рейтинг» ведёт на /models#editorial-models и прокручивает к рейтингу', rankingAnchor.hash === '#/models#editorial-models' && rankingAnchor.scrollY > 100 && rankingAnchor.top !== null && rankingAnchor.top > -40 && rankingAnchor.top < 360, JSON.stringify(rankingAnchor))
  check('§10: каталог по старой ссылке показывает 499 моделей (15 + 484), без дублей во вкладках', rankingAnchor.count.includes('499') && JSON.stringify(rankingAnchor.tabs) === JSON.stringify(['Все модели 499', 'Редакционный рейтинг 15', 'Онлайн HF 484']), JSON.stringify(rankingAnchor))
  check('§10: на странице рейтинга сохранены якоря #ranking и #compare', rankingAnchor.ranking === true && rankingAnchor.compare === true)

  // ================= D. Вопрос про 12 ГБ VRAM без обещаний совместимости =================
  await page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.fill('#smart-search-input', 'Какая модель запустится на 12 ГБ VRAM?')
  await page.waitFor("!!document.querySelector('.smart-search-panel') && (document.querySelector('.smart-search-foot') || document.querySelector('.smart-search-empty'))", { label: 'ответ на VRAM-вопрос' })
  await page.sleep(250)
  const vram = await page.evaluate(`(() => ({
    notes: Array.from(document.querySelectorAll('.smart-search-notes p')).map(el => el.innerText.replace(/\\s+/g, ' ').trim()),
    empty: document.querySelector('.smart-search-empty')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
    results: document.querySelectorAll('.smart-search-result').length,
    calcLink: (() => { const el = document.querySelector('.smart-search-calc'); return el ? { href: el.getAttribute('href'), text: el.innerText.replace(/\\s+/g, ' ').trim() } : null })(),
    panel: document.querySelector('.smart-search-panel')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
  }))()`)
  check('§10: VRAM-вопрос → «Недостаточно данных» и 0 результатов', vram.results === 0 && vram.notes.some(note => note.startsWith('Недостаточно данных')), JSON.stringify(vram.notes))
  check('§10: VRAM-вопрос: не обещает совместимость по одной цифре', !/(запустится|подойдёт|совместима)\s+(на\s+)?12/i.test(vram.panel) && vram.empty.includes('Условия не ослаблены автоматически'), vram.empty.slice(0, 160))
  check('§10: VRAM-вопрос: предлагает снять условие и открыть калькулятор', vram.empty.includes('Снимите условие «До 12 ГБ VRAM»') && vram.empty.includes('Недостаточно данных'), vram.empty.slice(0, 220))
  check('§10: VRAM-вопрос: есть ссылка на локальный калькулятор', vram.calcLink?.href === '#/calculator', JSON.stringify(vram.calcLink))
  await page.click('.smart-search-calc')
  await page.waitFor("location.hash === '#/calculator' && !!document.querySelector('.calculator-page')", { timeout: 8000, label: 'переход в калькулятор из VRAM-ответа' })
  check('§10: переход из VRAM-ответа открывает /calculator', (await page.currentHash()) === '#/calculator' && (await page.text('h1')) === 'Поместится ли модель на ваш компьютер')
}
