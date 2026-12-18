// §8/§10: сравнение моделей — выбор трёх, панель только на /models, «Только
// различия» + счётчик, sticky-шапка/первый столбец, пары из трёх, удаление
// модели в шапке, «Очистить всё»/«Очистить» на 360, пустое состояние <2,
// фокус-трап, Escape/фон, возврат фокуса, блокировка скролла, закрытие при
// уходе с /models, padding-bottom футера, safe-area, смешанные пары и онлайн,
// обе темы, reduced-motion.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export default async function compareScenario(ctx) {
  const { page, check, checkEq, checkContains, shot, VIEWPORTS, appRoot } = ctx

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
    return {
      headers, rows, colCount: headers.length,
      differing: differing.length, total: rows.length,
      diffLabels: differing.map(row => row.label),
      countText,
      empty: !!document.querySelector('.compare-table-empty'),
      byLabel: Object.fromEntries(rows.map(row => [row.label, row])),
    };
  })()`)
  const diffState = () => page.evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('.compare-dialog-table tbody tr')).filter(tr => tr.querySelector('th')).map(tr => ({
      label: tr.querySelector('th').innerText.trim(),
      cells: Array.from(tr.querySelectorAll('td')).map(td => td.innerText.replace(/\\s+/g, ' ').trim()),
    }));
    const countText = document.querySelector('.compare-diff-count')?.innerText.replace(/\\s+/g, ' ').trim() ?? '';
    return { countText, visible: rows.length, differing: rows.filter(row => new Set(row.cells).size > 1).length, labels: rows.map(row => row.label), emptyText: document.querySelector('.compare-table-empty')?.innerText.replace(/\\s+/g, ' ').trim() ?? '' };
  })()`)
  const openCatalog = async (query = '', options = {}) => {
    await page.open(`/models${query}`, {
      viewport: VIEWPORTS.w1440,
      theme: 'winter',
      waitFor: "(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('Найдено:') && document.querySelectorAll('.model-card').length > 0",
      ...options,
    })
    await page.waitFor("(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('499') || (document.querySelector('.catalog-result-count')?.innerText ?? '').includes('42')", { timeout: 10_000, label: 'онлайн-снимок загружен' })
    await page.waitForCount('.online-card', await page.count('.online-card'), { timeout: 2000 }).catch(() => {})
    await page.sleep(350)
  }
  const selectCard = async (selector, index, expected) => {
    await page.click(selector, { index })
    await page.waitFor(`(document.querySelector('.compare-tray')?.innerText ?? '').includes('Выбрано: ${expected}/3')`, { label: `выбрано ${expected}/3` })
  }
  const openDialog = async () => {
    await page.click('.tray-open')
    await page.waitFor("!!document.querySelector('.compare-dialog')", { label: 'диалог сравнения открыт' })
    await page.sleep(260)
  }
  const closeDialog = async (how = 'Escape') => {
    if (how === 'Escape') await page.press('Escape', { settle: 0 })
    else if (how === 'backdrop') await page.clickAt(8, 460)
    else if (how === 'clear') await page.click('.compare-clear')
    await page.waitForGone('.compare-dialog', { timeout: 4000, label: 'диалог закрыт' })
    await page.sleep(260)
  }
  const clearTray = async () => {
    if (await page.exists('.tray-clear')) {
      await page.click('.tray-clear')
      await page.waitForGone('.compare-tray', { timeout: 3000, label: 'трей очищен' })
      await page.sleep(150)
    }
  }
  const dialogState = () => page.evaluate(`(() => {
    const dialog = document.querySelector('.compare-dialog');
    const r = dialog?.getBoundingClientRect();
    return {
      open: !!dialog,
      title: document.querySelector('#compare-title')?.innerText.trim() ?? null,
      rect: r ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) } : null,
      bodyOverflow: document.body.style.overflow,
      htmlOverflow: document.documentElement.style.overflow,
      active: document.activeElement?.getAttribute('aria-label') || document.activeElement?.className || document.activeElement?.tagName,
      inCompare: !!document.activeElement?.closest?.('.compare-dialog'),
      headerButtons: Array.from(document.querySelectorAll('.compare-dialog-head-actions button')).map(el => ({ text: el.innerText.trim(), aria: el.getAttribute('aria-label'), hidden: el.offsetParent === null })),
      tblScrollWidth: document.querySelector('.compare-scroll')?.scrollWidth ?? 0,
      tblClientWidth: document.querySelector('.compare-scroll')?.clientWidth ?? 0,
      pageScrollWidth: document.documentElement.scrollWidth,
      innerWidth: innerWidth,
    };
  })()`)

  // ================= 1. Выбор трёх моделей, трей, панель только на /models =================
  await openCatalog()
  await page.waitForCount('.editorial-card', 15)
  const edTitles = await page.texts('.editorial-card .model-card-title')
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.editorial-card .card-action', 1, 2)
  await selectCard('.editorial-card .card-action', 2, 3)
  const tray1 = await page.evaluate(`(() => ({
    text: document.querySelector('.compare-tray')?.innerText.replace(/\\s+/g, ' ').trim(),
    names: Array.from(document.querySelectorAll('.tray-names button')).map(el => el.innerText.trim()),
    openDisabled: document.querySelector('.tray-open')?.disabled,
    clearText: document.querySelector('.tray-clear')?.innerText.trim(),
    bodyClass: document.body.classList.contains('has-compare-tray'),
    footerPad: getComputedStyle(document.querySelector('.site-footer')).paddingBottom,
    trayRect: (() => { const r = document.querySelector('.compare-tray')?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) } : null })(),
    pressed: Array.from(document.querySelectorAll('.editorial-card .card-action')).map(el => el.getAttribute('aria-pressed')),
    fourthDisabled: document.querySelectorAll('.editorial-card .card-action')[3]?.disabled,
    fourthTitle: document.querySelectorAll('.editorial-card .card-action')[3]?.title,
  }))()`)
  checkContains('Трей: «Выбрано: 3/3»', tray1.text, 'Выбрано: 3/3')
  check('Трей: три выбранные модели с именами (короткие подписи соответствуют карточкам)', tray1.names.length === 3 && tray1.names.every((name, index) => name.length > 0 && edTitles[index].includes(name)), JSON.stringify(tray1.names))
  checkEq('Трей: кнопка «Сравнить» активна при трёх моделях', tray1.openDisabled, false)
  check('Трей: три карточки помечены выбранными (aria-pressed=true)', tray1.pressed.slice(0, 3).every(value => value === 'true'), JSON.stringify(tray1.pressed.slice(0, 5)))
  check('Четвёртая модель: кнопка «Сравнить» заблокирована с пояснением', tray1.fourthDisabled === true && tray1.fourthTitle === 'В сравнении уже три модели', JSON.stringify({ disabled: tray1.fourthDisabled, title: tray1.fourthTitle }))
  check('Трей: body.has-compare-tray и увеличенный padding-bottom футера (≥170px)', tray1.bodyClass === true && parseFloat(tray1.footerPad) >= 170, `class=${tray1.bodyClass}, padding-bottom=${tray1.footerPad}`)
  check('Трей не перекрывает футер: запас футера больше высоты трея', tray1.trayRect && parseFloat(tray1.footerPad) > tray1.trayRect.height + 20, JSON.stringify({ tray: tray1.trayRect, footerPad: tray1.footerPad }))
  check('Трей закреплён у нижнего края с отступом (safe-area)', tray1.trayRect && Math.abs(tray1.trayRect.bottom - 900) <= 40 && tray1.trayRect.bottom <= 900, JSON.stringify(tray1.trayRect))

  // Панель сравнения только на /models: уход на главную скрывает трей и закрывает диалог
  await openDialog()
  checkEq('Диалог сравнения: заголовок «Личное сравнение»', (await dialogState()).title, 'Личное сравнение')
  await page.goto('/', { timeout: 8000 })
  await page.waitFor("!document.querySelector('.compare-dialog') && !document.querySelector('.compare-tray')", { label: 'сравнение скрыто вне каталога' })
  await page.sleep(200)
  const onHome = await page.evaluate("({ bodyClass: document.body.classList.contains('has-compare-tray'), footerPad: getComputedStyle(document.querySelector('.site-footer')).paddingBottom, overlay: !!document.querySelector('.compare-dialog') })")
  check('Уход с /models: диалог и трей скрыты, панель не перекрывает главную', onHome.overlay === false && onHome.bodyClass === false && parseFloat(onHome.footerPad) < 170, JSON.stringify(onHome))
  await page.goto('/models', { timeout: 8000 })
  await page.waitFor("!!document.querySelector('.compare-tray') && !!document.querySelector('.model-card')", { label: 'возврат в каталог' })
  await page.sleep(350)
  const backToModels = await page.evaluate("({ dialog: !!document.querySelector('.compare-dialog'), tray: document.querySelector('.compare-tray')?.innerText.replace(/\\s+/g, ' ').trim(), trayVisible: !!document.querySelector('.compare-tray') })")
  check('Возврат на /models: трей с выбранными моделями вернулся, диалог сам не открылся', backToModels.dialog === false && backToModels.tray.includes('Выбрано: 3/3'), JSON.stringify(backToModels))

  // ================= 2. Диалог: строки, счётчик отличий, «Только различия» =================
  await openDialog()
  const dlg = await dialogState()
  check('Диалог: фокус внутри, кнопка закрытия в фокусе', dlg.inCompare === true && /Закрыть сравнение/.test(dlg.active ?? ''), JSON.stringify({ active: dlg.active }))
  check('Диалог: блокировка прокрутки фона', dlg.bodyOverflow === 'hidden' && dlg.htmlOverflow === 'hidden', JSON.stringify({ body: dlg.bodyOverflow, html: dlg.htmlOverflow }))
  check('Диалог: «Очистить всё» и «Закрыть» доступны', dlg.headerButtons.some(button => button.text === 'Очистить всё' && !button.hidden) && dlg.headerButtons.some(button => button.aria === 'Закрыть сравнение'), JSON.stringify(dlg.headerButtons))
  const table1 = await tableState()
  checkEq('Таблица сравнения: 3 столбца моделей + критерий', table1.colCount, 4)
  checkEq('Таблица сравнения: 16 строк критериев', table1.total, 16)
  check('Таблица: у выбранных редакционных моделей заполнены балл и оценки', /^\d+$/.test(table1.byLabel['Итоговый балл'].cells[0]) && /^\d+\.\d$/.test(table1.byLabel['Интеллект'].cells[0]), JSON.stringify(table1.byLabel['Итоговый балл']))
  check('Таблица: «Бенчмарк» и «Дата появления» у редакционных моделей — «Нет данных»', table1.byLabel['Бенчмарк'].cells.every(cell => cell === 'Нет данных') && table1.byLabel['Дата появления'].cells.every(cell => cell === 'Нет данных'), JSON.stringify({ benchmark: table1.byLabel['Бенчмарк'].cells, date: table1.byLabel['Дата появления'].cells }))
  check('Таблица: у редакционных моделей есть первоисточники-ссылки', table1.byLabel['Первоисточник'].links.length >= 2 && table1.byLabel['Первоисточник'].links.every(href => href?.startsWith('http')), JSON.stringify(table1.byLabel['Первоисточник']))
  const count1 = countOf(table1.countText)
  check('Счётчик «Отличий: N из 16» совпадает с фактическими различиями', Boolean(count1) && count1.differing === table1.differing && count1.total === 16, `${table1.countText}; фактически ${table1.differing} из ${table1.total}`)
  check('«Только различия» по умолчанию выключен', (await page.attr('.compare-diff-toggle', 'aria-pressed')) === 'false')
  await shot('compare-1440-winter')

  await page.click('.compare-diff-toggle')
  await page.waitFor("document.querySelector('.compare-diff-toggle')?.getAttribute('aria-pressed') === 'true'", { label: 'режим «Только различия»' })
  await page.sleep(180)
  const diff1 = await diffState()
  checkContains('«Только различия»: счётчик «Показано отличий: … из 16»', diff1.countText, 'Показано отличий:')
  const countDiff = countOf(diff1.countText)
  check('«Только различия»: показаны только различающиеся строки', diff1.visible === table1.differing && diff1.differing === diff1.visible && countDiff?.differing === diff1.visible, JSON.stringify({ visible: diff1.visible, differing: diff1.differing, count: diff1.countText }))
  check('«Только различия»: одинаковые строки скрыты («Бенчмарк», «Дата появления»)', diff1.labels.every(label => !['Бенчмарк', 'Дата появления'].includes(label)) && table1.byLabel['Бенчмарк'].cells.every(cell => cell === 'Нет данных'), JSON.stringify(diff1.labels))
  check('«Только различия»: каждая видимая строка действительно различается', diff1.differing === diff1.visible && diff1.visible > 0, JSON.stringify(diff1.labels))
  await shot('compare-diff-1440-winter')
  await page.click('.compare-diff-toggle')
  await page.waitFor("document.querySelector('.compare-diff-toggle')?.getAttribute('aria-pressed') === 'false'", { label: 'режим «Только различия» выключен' })
  await page.sleep(150)
  checkEq('Выключение «Только различия» возвращает все 16 строк', await page.count('.compare-dialog-table tbody tr'), 16)

  // ================= 3. Sticky-шапка при вертикальном скролле =================
  const beforeSticky = await page.evaluate("(() => { const sc = document.querySelector('.compare-scroll'); return { scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight } })()")
  await page.evaluate("(() => { const sc = document.querySelector('.compare-scroll'); sc.scrollTop = 260; return sc.scrollTop })()")
  await page.sleep(200)
  const sticky = await page.evaluate("(() => { const sc = document.querySelector('.compare-scroll'); const th = document.querySelector('.compare-dialog-table thead th'); const tr = th.getBoundingClientRect(); const sr = sc.getBoundingClientRect(); return { scrollTop: sc.scrollTop, gap: +(tr.top - sr.top).toFixed(1), visible: tr.bottom > sr.top } })()")
  check('Sticky-шапка: таблица прокручивается по вертикали', beforeSticky.scrollHeight > beforeSticky.clientHeight + 50 && sticky.scrollTop > 100, JSON.stringify({ beforeSticky, sticky }))
  check('Sticky-шапка: thead остаётся приклеенной к верху при скролле', Math.abs(sticky.gap) <= 2 && sticky.visible, `отрыв от верха контейнера: ${sticky.gap}px`)

  // ================= 4. Пары из трёх =================
  const pairs = await page.evaluate("Array.from(document.querySelectorAll('.compare-pair-switch button')).map(el => ({ text: el.innerText.trim(), pressed: el.getAttribute('aria-pressed') }))")
  checkEq('Переключатель пар: «Все три» + 3 пары', pairs.length, 4)
  checkEq('По умолчанию активны «Все три»', pairs[0], { text: 'Все три', pressed: 'true' })
  check('Пары подписаны именами выбранных моделей', pairs.slice(1).every(pair => pair.text.includes('×')), JSON.stringify(pairs.map(pair => pair.text)))
  for (const [index, label] of [[1, 'первая пара'], [2, 'вторая пара'], [3, 'третья пара']]) {
    await page.click('.compare-pair-switch button', { index })
    await page.waitFor(`document.querySelectorAll('.compare-pair-switch button')[${index}]?.getAttribute('aria-pressed') === 'true'`, { label: `${label} активна` })
    await page.sleep(220)
    const pairTable = await tableState()
    const pairPressed = await page.evaluate("Array.from(document.querySelectorAll('.compare-pair-switch button')).map(el => ({ text: el.innerText.trim(), pressed: el.getAttribute('aria-pressed') }))")
    const expectedCount = countOf(pairTable.countText)
    const activeText = pairPressed.filter(item => item.pressed === 'true').map(item => item.text)
    const pairModels = activeText[0].split(' × ')
    check(`Пара ${index}: в таблице 2 модели + критерий, столбцы соответствуют выбранной паре`, pairTable.colCount === 3 && pairModels.length === 2 && pairModels.every(part => pairTable.headers.slice(1).some(header => header.includes(part))), JSON.stringify({ headers: pairTable.headers, activeText }))
    check(`Пара ${index}: счётчик «Отличий: N из 16» пересчитан и совпадает`, expectedCount?.total === 16 && expectedCount?.differing === pairTable.differing, `${pairTable.countText}; фактически ${pairTable.differing} из ${pairTable.total}`)
    check(`Пара ${index}: «Все три» больше не активны`, pairPressed[0].pressed === 'false', JSON.stringify(pairPressed))
  }
  await page.clickText('.compare-pair-switch button', 'Все три')
  await page.waitFor("document.querySelectorAll('.compare-pair-switch button')[0]?.getAttribute('aria-pressed') === 'true'", { label: 'возврат к трём моделям' })
  await page.sleep(220)
  checkEq('Возврат «Все три»: снова 3 столбца моделей', (await tableState()).colCount, 4)

  // ================= 5. Удаление модели в шапке столбца и пустое состояние =================
  const removeLabels = await page.attrAll('.compare-dialog-table thead th button', 'aria-label')
  check('В шапке каждого столбца есть «Убрать <модель>»', removeLabels.length === 3 && removeLabels.every(label => label?.startsWith('Убрать ')), JSON.stringify(removeLabels))
  await page.click('.compare-dialog-table thead th button', { index: 0 })
  await page.waitFor("(document.querySelector('.compare-tray')?.innerText ?? '').includes('Выбрано: 2/3')", { label: 'модель удалена из сравнения' })
  await page.sleep(250)
  const afterRemove = await tableState()
  const afterRemoveDlg = await dialogState()
  check('Удаление модели в шапке: осталось 2 столбца моделей, диалог открыт', afterRemove.colCount === 3 && afterRemoveDlg.open === true && afterRemoveDlg.inCompare === true, JSON.stringify({ colCount: afterRemove.colCount, active: afterRemoveDlg.active, inCompare: afterRemoveDlg.inCompare }))
  check('Удаление модели: фокус возвращён в диалог (не потерян на body)', afterRemoveDlg.inCompare === true, `активен: ${afterRemoveDlg.active}`)
  check('Удаление модели: трей показывает 2/3', (await page.text('.compare-tray'))?.includes('Выбрано: 2/3'))
  check('Удаление модели: счётчик отличий пересчитан', countOf(afterRemove.countText)?.differing === afterRemove.differing, `${afterRemove.countText}; фактически ${afterRemove.differing}`)
  checkEq('Удаление модели: в шапке осталось 2 кнопки «Убрать»', (await page.count('.compare-dialog-table thead th button')), 2)

  await page.click('.compare-dialog-table thead th button', { index: 1 })
  await page.waitFor("!!document.querySelector('.compare-empty')", { label: 'пустое состояние <2' })
  await page.sleep(150)
  const empty = await page.evaluate(`(() => ({
    text: document.querySelector('.compare-empty')?.innerText.replace(/\\s+/g, ' ').trim(),
    table: !!document.querySelector('.compare-dialog-table'),
    tray: document.querySelector('.compare-tray')?.innerText.replace(/\\s+/g, ' ').trim(),
    clearVisible: !!document.querySelector('.compare-clear'),
    backButton: Array.from(document.querySelectorAll('.compare-empty button')).map(el => el.innerText.trim()),
    activeInDialog: !!document.activeElement?.closest?.('.compare-dialog'),
  }))()`)
  checkEq('Пустое состояние <2: заголовок «Нужна ещё одна модель»', empty.text.startsWith('Нужна ещё одна модель'), true)
  checkContains('Пустое состояние: подсказка добавить вторую модель и название оставшейся', empty.text, edTitles[1] ?? '')
  check('Пустое состояние: таблица скрыта, «Очистить всё» доступно', empty.table === false && empty.clearVisible === true, JSON.stringify({ table: empty.table, clear: empty.clearVisible }))
  checkEq('Пустое состояние: кнопка «Вернуться в каталог»', empty.backButton, ['Вернуться в каталог'])
  check('Пустое состояние: трей показывает 1/3', empty.tray.includes('Выбрано: 1/3'), empty.tray)
  await shot('compare-empty-1440-winter')

  await page.clickText('.compare-empty button', 'Вернуться в каталог')
  await page.waitForGone('.compare-dialog', { timeout: 4000, label: 'диалог закрыт из пустого состояния' })
  await page.sleep(300)
  const focusAfterEmpty = await page.evaluate("({ active: document.activeElement?.getAttribute('type') ?? document.activeElement?.tagName, inCatalogSearch: document.activeElement === document.querySelector('.catalog-search input'), tray: !!document.querySelector('.compare-tray'), trayOpenDisabled: document.querySelector('.tray-open')?.disabled })")
  check('Закрытие из пустого состояния: фокус на поиске каталога (кнопка «Сравнить» недоступна)', focusAfterEmpty.inCatalogSearch === true && focusAfterEmpty.trayOpenDisabled === true, JSON.stringify(focusAfterEmpty))
  await clearTray()
  const clearedCards = await page.evaluate("({ pressed: Array.from(document.querySelectorAll('.editorial-card .card-action')).map(el => el.getAttribute('aria-pressed')), bodyClass: document.body.classList.contains('has-compare-tray'), footerPad: getComputedStyle(document.querySelector('.site-footer')).paddingBottom })")
  check('«Очистить» в трее: выбор снят, трей скрыт, футер вернулся к обычному отступу', clearedCards.pressed.every(value => value === 'false') && clearedCards.bodyClass === false && parseFloat(clearedCards.footerPad) < 170, JSON.stringify(clearedCards))

  // ================= 6. Escape / фон / «Очистить всё» / фокус-трап =================
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.editorial-card .card-action', 1, 2)
  await openDialog()
  // блокировка скролла колесом
  const wheelBefore = await page.scrollY()
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 6, y: 450, deltaX: 0, deltaY: 600 })
  await page.sleep(280)
  check('Диалог: колесо над фоном не прокручивает страницу', Math.abs((await page.scrollY()) - wheelBefore) <= 1, `было ${wheelBefore}, стало ${await page.scrollY()}`)
  // фокус-трап
  await page.focus('.compare-dialog-head-actions button[aria-label="Закрыть сравнение"]')
  let trapped = true
  const trail = []
  for (let i = 0; i < 14; i += 1) {
    await page.press('Tab', { settle: 25 })
    const active = await page.active()
    trail.push(active.text || active.label || active.id || active.tag)
    if (!active.inCompare) { trapped = false; break }
  }
  check('Фокус-трап: 14 нажатий Tab не выводят фокус из диалога сравнения', trapped, JSON.stringify(trail))
  await page.press('Tab', { shift: true, settle: 40 })
  check('Фокус-трап: Shift+Tab с первого элемента остаётся в диалоге', (await page.active()).inCompare === true)
  // Escape
  const activeBeforeClose = await page.evaluate("document.activeElement?.getAttribute('aria-label') || document.activeElement?.className || document.activeElement?.tagName")
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.compare-dialog', { timeout: 4000, label: 'Escape закрыл диалог' })
  await page.sleep(300)
  const afterEscape = await page.evaluate("({ overflowBody: document.body.style.overflow, overflowHtml: document.documentElement.style.overflow, activeClass: document.activeElement?.className, activeText: document.activeElement?.innerText?.trim(), trayOpen: document.querySelector('.tray-open') === document.activeElement, tray: document.querySelector('.compare-tray')?.innerText.replace(/\\s+/g, ' ').trim() })")
  check('Escape закрывает диалог, фокус возвращается на кнопку «Сравнить» в трее', afterEscape.trayOpen === true, JSON.stringify({ activeClass: afterEscape.activeClass, activeText: afterEscape.activeText, activeBeforeClose }))
  check('Escape: блокировка прокрутки снята', afterEscape.overflowBody === '' && afterEscape.overflowHtml === '', JSON.stringify(afterEscape))
  check('Escape: трей и выбранные модели сохраняются', afterEscape.tray.includes('Выбрано: 2/3'), afterEscape.tray)

  // фон
  await openDialog()
  await closeDialog('backdrop')
  const afterBackdrop = await page.evaluate("({ dialog: !!document.querySelector('.compare-dialog'), trayOpen: document.querySelector('.tray-open') === document.activeElement, overflow: document.body.style.overflow })")
  check('Клик по фону закрывает диалог и возвращает фокус в трей', afterBackdrop.dialog === false && afterBackdrop.trayOpen === true && afterBackdrop.overflow === '', JSON.stringify(afterBackdrop))

  // «Очистить всё»
  await openDialog()
  await closeDialog('clear')
  await page.sleep(200)
  const afterClear = await page.evaluate("({ tray: !!document.querySelector('.compare-tray'), bodyClass: document.body.classList.contains('has-compare-tray'), inCatalogSearch: document.activeElement === document.querySelector('.catalog-search input'), pressed: Array.from(document.querySelectorAll('.editorial-card .card-action')).map(el => el.getAttribute('aria-pressed')), overflow: document.body.style.overflow })")
  check('«Очистить всё»: диалог закрыт, трей скрыт, выбор снят', afterClear.tray === false && afterClear.bodyClass === false && afterClear.pressed.every(value => value === 'false'), JSON.stringify(afterClear))
  check('«Очистить всё»: фокус переведён на поиск каталога', afterClear.inCatalogSearch === true, JSON.stringify(afterClear))
  check('«Очистить всё»: блокировка прокрутки снята', afterClear.overflow === '')

  // ================= 7. Смешанная пара: редакционная + онлайн =================
  const onlineRepos = await page.texts('.online-card .online-card-repo')
  check('На первой странице каталога есть онлайн-карточки для смешанной пары', onlineRepos.length > 0, JSON.stringify(onlineRepos.slice(0, 2)))
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.online-card .card-action', 0, 2)
  await openDialog()
  const mixedTable = await tableState()
  const mixedTray = await page.text('.compare-tray')
  const mixedTrayNames = await page.texts('.tray-names button')
  checkEq('Смешанная пара: 2 столбца моделей', mixedTable.colCount, 3)
  check('Смешанная пара: в трее редакционная и онлайн-модель', mixedTray.includes('Выбрано: 2/3') && mixedTrayNames.length === 2 && edTitles[0].includes(mixedTrayNames[0]) && onlineRepos[0].endsWith(mixedTrayNames[1]), JSON.stringify({ names: mixedTrayNames, tray: mixedTray }))
  check('Смешанная пара: балл редакционной — число, у онлайн — «Нет данных»', /^\d+$/.test(mixedTable.byLabel['Итоговый балл'].cells[0]) && mixedTable.byLabel['Итоговый балл'].cells[1] === 'Нет данных', JSON.stringify(mixedTable.byLabel['Итоговый балл']))
  check('Смешанная пара: оценки редакционной заполнены, у онлайн — «Нет данных»', /^\d+\.\d$/.test(mixedTable.byLabel['Интеллект'].cells[0]) && mixedTable.byLabel['Интеллект'].cells[1] === 'Нет данных', JSON.stringify(mixedTable.byLabel['Интеллект']))
  for (const label of ['Цена доступа', 'Контекст', 'Локально', 'Лучше всего']) {
    check(`Смешанная пара: «${label}» — у редакционной данные, у онлайн «Нет данных»`, mixedTable.byLabel[label].cells[0] !== 'Нет данных' && mixedTable.byLabel[label].cells[1] === 'Нет данных', JSON.stringify(mixedTable.byLabel[label]))
  }
  check('Смешанная пара: «Задачи» заполнены у обеих моделей', mixedTable.byLabel['Задачи'].cells.every(cell => cell.length > 2 && cell !== 'Нет данных'), JSON.stringify(mixedTable.byLabel['Задачи']))
  check('Смешанная пара: «Бенчмарк» — у редакционной «Нет данных», у онлайн есть результат или «Нет данных»', mixedTable.byLabel['Бенчмарк'].cells[0] === 'Нет данных' && (mixedTable.byLabel['Бенчмарк'].cells[1] === 'Нет данных' || /%|№/.test(mixedTable.byLabel['Бенчмарк'].cells[1])), JSON.stringify(mixedTable.byLabel['Бенчмарк']))
  check('Смешанная пара: «Дата появления» — у редакционной «Нет данных», у онлайн дата ДД.ММ.ГГГГ', mixedTable.byLabel['Дата появления'].cells[0] === 'Нет данных' && /^\d{2}\.\d{2}\.\d{4}$/.test(mixedTable.byLabel['Дата появления'].cells[1]), JSON.stringify(mixedTable.byLabel['Дата появления']))
  check('Смешанная пара: «Первоисточник» — ссылка редакционной и HF-ссылка онлайн', mixedTable.byLabel['Первоисточник'].links.length === 2 && mixedTable.byLabel['Первоисточник'].links[0].startsWith('http') && mixedTable.byLabel['Первоисточник'].links[1] === `https://huggingface.co/${onlineRepos[0]}`, JSON.stringify(mixedTable.byLabel['Первоисточник']))
  const mixedCount = countOf(mixedTable.countText)
  check('Смешанная пара: счётчик «Отличий: N из 16» совпадает с фактическими различиями', mixedCount?.total === 16 && mixedCount?.differing === mixedTable.differing, `${mixedTable.countText}; фактически ${mixedTable.differing} из ${mixedTable.total}`)
  await shot('compare-mixed-1440-winter')

  await page.click('.compare-diff-toggle')
  await page.waitFor("document.querySelector('.compare-diff-toggle')?.getAttribute('aria-pressed') === 'true'", { label: 'различия в смешанной паре' })
  await page.sleep(180)
  const mixedDiff = await diffState()
  check('Смешанная пара: «Только различия» показывает только различающиеся строки', mixedDiff.visible === mixedTable.differing && mixedDiff.differing === mixedDiff.visible, JSON.stringify({ visible: mixedDiff.visible, differing: mixedDiff.differing, expected: mixedTable.differing }))
  check('Смешанная пара: «Только различия» исключает совпадающие «Нет данных»', mixedDiff.labels.every(label => !['Бенчмарк'].includes(label) || mixedTable.byLabel['Бенчмарк'].cells[1] !== 'Нет данных') && mixedDiff.labels.includes('Цена доступа'), JSON.stringify(mixedDiff.labels))
  await page.click('.compare-diff-toggle')
  await page.waitFor("document.querySelector('.compare-diff-toggle')?.getAttribute('aria-pressed') === 'false'", { label: 'выключение различий' })
  await closeDialog('clear')
  await page.waitForGone('.compare-tray', { timeout: 3000, label: 'трей очищен после смешанной пары' })

  // ================= 8. Три модели: 1 редакционная + 2 онлайн, пары =================
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.online-card .card-action', 0, 2)
  await selectCard('.online-card .card-action', 1, 3)
  await openDialog()
  const mixed3 = await tableState()
  const mixed3Pairs = await page.evaluate("Array.from(document.querySelectorAll('.compare-pair-switch button')).map(el => el.innerText.trim())")
  checkEq('Смешанные три: 4 столбца и переключатель из 4 кнопок', [mixed3.colCount, mixed3Pairs.length], [4, 4])
  check('Смешанные три: пары включают две онлайн-модели', mixed3Pairs.some(text => text.includes(onlineRepos[0]) && text.includes(onlineRepos[1])), JSON.stringify(mixed3Pairs))
  // пара из двух онлайн-моделей
  const onlinePairIndex = mixed3Pairs.findIndex(text => text.includes('×') && !text.includes('Fable') && text.includes(onlineRepos[0]) && text.includes(onlineRepos[1]))
  await page.click('.compare-pair-switch button', { index: onlinePairIndex })
  await page.waitFor(`document.querySelectorAll('.compare-pair-switch button')[${onlinePairIndex}]?.getAttribute('aria-pressed') === 'true'`, { label: 'пара из двух онлайн-моделей' })
  await page.sleep(220)
  const onlinePair = await tableState()
  check('Пара двух онлайн-моделей: 2 столбца, балл и оценки — «Нет данных»', onlinePair.colCount === 3 && onlinePair.byLabel['Итоговый балл'].cells.every(cell => cell === 'Нет данных') && onlinePair.byLabel['Интеллект'].cells.every(cell => cell === 'Нет данных'), JSON.stringify({ colCount: onlinePair.colCount, total: onlinePair.byLabel['Итоговый балл'] }))
  check('Пара двух онлайн-моделей: «Задачи», «Бенчмарк», «Дата появления» и HF-ссылки присутствуют', onlinePair.byLabel['Задачи'].cells.every(cell => cell !== 'Нет данных') && onlinePair.byLabel['Дата появления'].cells.every(cell => /^\d{2}\.\d{2}\.\d{4}$/.test(cell)) && onlinePair.byLabel['Первоисточник'].links.every(href => href?.startsWith('https://huggingface.co/')), JSON.stringify({ tasks: onlinePair.byLabel['Задачи'].cells, dates: onlinePair.byLabel['Дата появления'].cells, links: onlinePair.byLabel['Первоисточник'].links }))
  const onlinePairCount = countOf(onlinePair.countText)
  check('Пара двух онлайн-моделей: счётчик отличий совпадает', onlinePairCount?.differing === onlinePair.differing && onlinePairCount?.total === 16, `${onlinePair.countText}; фактически ${onlinePair.differing}`)
  await shot('compare-online-pair-1440-winter')
  // пара редакционная × онлайн
  await page.click('.compare-pair-switch button', { index: 1 })
  await page.waitFor("document.querySelectorAll('.compare-pair-switch button')[1]?.getAttribute('aria-pressed') === 'true'", { label: 'смешанная пара в тройке' })
  await page.sleep(220)
  const mixedPair = await tableState()
  check('Пара редакционная × онлайн в тройке: 2 столбца, смешанные значения', mixedPair.colCount === 3 && /^\d+$/.test(mixedPair.byLabel['Итоговый балл'].cells[0]) && mixedPair.byLabel['Итоговый балл'].cells[1] === 'Нет данных', JSON.stringify({ colCount: mixedPair.colCount, total: mixedPair.byLabel['Итоговый балл'] }))
  await page.clickText('.compare-pair-switch button', 'Все три')
  await page.waitFor("document.querySelectorAll('.compare-pair-switch button')[0]?.getAttribute('aria-pressed') === 'true'", { label: 'все три в смешанной тройке' })
  await page.sleep(220)
  checkEq('Смешанные три: возврат «Все три» — 4 столбца', (await tableState()).colCount, 4)
  await closeDialog('Escape')
  check('Смешанные три: после Escape выбранные сохранены в трее (3/3)', (await page.text('.compare-tray'))?.includes('Выбрано: 3/3'))
  await clearTray()

  // ================= 9. 768: sticky первого столбца и горизонтальный скролл =================
  await openCatalog('', { viewport: VIEWPORTS.w768 })
  await page.waitForCount('.editorial-card', 15)
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.editorial-card .card-action', 1, 2)
  await selectCard('.editorial-card .card-action', 2, 3)
  await openDialog()
  const tab768 = await dialogState()
  const beforeHScroll = await page.evaluate("(() => { const sc = document.querySelector('.compare-scroll'); return { sw: sc.scrollWidth, cw: sc.clientWidth } })()")
  await page.evaluate("(() => { const sc = document.querySelector('.compare-scroll'); sc.scrollLeft = 180; return sc.scrollLeft })()")
  await page.sleep(200)
  const stickyCol = await page.evaluate("(() => { const sc = document.querySelector('.compare-scroll'); const sr = sc.getBoundingClientRect(); const bodyTh = document.querySelectorAll('.compare-dialog-table tbody th')[2]; const headTh = document.querySelector('.compare-dialog-table thead th'); const br = bodyTh.getBoundingClientRect(); const hr = headTh.getBoundingClientRect(); return { scrollLeft: sc.scrollLeft, sw: sc.scrollWidth, cw: sc.clientWidth, bodyGap: +(br.left - sr.left).toFixed(1), headGap: +(hr.left - sr.left).toFixed(1) } })()")
  check('768px: таблица сравнения прокручивается по горизонтали', beforeHScroll.sw > beforeHScroll.cw + 20 && stickyCol.scrollLeft > 50, JSON.stringify({ beforeHScroll, stickyCol }))
  check('768px: первый столбец («Критерий») закреплён при горизонтальном скролле', Math.abs(stickyCol.bodyGap) <= 3 && Math.abs(stickyCol.headGap) <= 3, `bodyGap=${stickyCol.bodyGap}, headGap=${stickyCol.headGap}`)
  check('768px: диалог помещается в экран', tab768.rect && tab768.rect.left >= 0 && tab768.rect.right <= 768 && tab768.rect.width <= 768, JSON.stringify(tab768.rect))
  await closeDialog('Escape')
  await clearTray()

  // ================= 10. 360px: трей с «Очистить», диалог, пары, различия =================
  await openCatalog('', { viewport: VIEWPORTS.w360 })
  await page.waitForCount('.editorial-card', 15)
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.editorial-card .card-action', 1, 2)
  await selectCard('.editorial-card .card-action', 2, 3)
  await page.sleep(200)
  const tray360 = await page.evaluate(`(() => {
    const tray = document.querySelector('.compare-tray');
    const r = tray.getBoundingClientRect();
    const clear = document.querySelector('.tray-clear');
    const cr = clear?.getBoundingClientRect();
    const openBtn = document.querySelector('.tray-open');
    return {
      text: tray.innerText.replace(/\\s+/g, ' ').trim(),
      rect: { left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom), height: Math.round(r.height) },
      clearText: clear?.innerText.trim(), clearVisible: !!cr && cr.width > 0 && cr.left >= 0 && cr.right <= 360 && cr.top >= 0 && cr.bottom <= 780,
      clearHeight: cr ? Math.round(cr.height) : 0,
      namesHidden: getComputedStyle(document.querySelector('.tray-names')).display === 'none',
      openText: openBtn.innerText.trim(), openDisabled: openBtn.disabled,
      footerPad: getComputedStyle(document.querySelector('.site-footer')).paddingBottom,
      scrollWidth: document.documentElement.scrollWidth,
    };
  })()`)
  check('360px: трей вписывается в экран и не перекрывает контент', tray360.rect.left >= 0 && tray360.rect.right <= 360 && tray360.scrollWidth <= 361 && parseFloat(tray360.footerPad) >= 170, JSON.stringify(tray360))
  check('360px: в трее видна кнопка «Очистить» (≥44px) и «Сравнить»', tray360.clearText === 'Очистить' && tray360.clearVisible && tray360.clearHeight >= 44 && tray360.openText === 'Сравнить' && tray360.openDisabled === false, JSON.stringify({ clearText: tray360.clearText, visible: tray360.clearVisible, height: tray360.clearHeight, open: tray360.openText }))
  check('360px: имена моделей в трее скрыты, счётчик «Выбрано: 3/3» виден', tray360.namesHidden === true && tray360.text.includes('Выбрано: 3/3'), tray360.text)
  await shot('compare-360-tray')
  await page.click('.tray-open')
  await page.waitFor("!!document.querySelector('.compare-dialog')", { label: 'диалог на 360' })
  await page.sleep(300)
  const dlg360 = await dialogState()
  check('360px: диалог помещается в экран без горизонтальной прокрутки страницы', dlg360.rect && dlg360.rect.left >= 0 && dlg360.rect.right <= 360 && dlg360.pageScrollWidth <= 361, JSON.stringify({ rect: dlg360.rect, sw: dlg360.pageScrollWidth }))
  check('360px: в шапке диалога видны «Очистить всё» и «Закрыть»', dlg360.headerButtons.filter(button => !button.hidden && (button.text === 'Очистить всё' || button.aria === 'Закрыть сравнение')).length === 2, JSON.stringify(dlg360.headerButtons))
  check('360px: таблица сравнения прокручивается горизонтально', dlg360.tblScrollWidth > dlg360.tblClientWidth + 20, JSON.stringify({ sw: dlg360.tblScrollWidth, cw: dlg360.tblClientWidth }))
  const pairs360 = await page.evaluate("Array.from(document.querySelectorAll('.compare-pair-switch button')).map(el => el.innerText.trim())")
  check('360px: доступны пары из трёх', pairs360.length === 4, JSON.stringify(pairs360))
  await page.click('.compare-diff-toggle')
  await page.waitFor("document.querySelector('.compare-diff-toggle')?.getAttribute('aria-pressed') === 'true'", { label: '«Только различия» на 360' })
  await page.sleep(180)
  const diff360 = await diffState()
  check('360px: «Только различия» работает и показывает счётчик', diff360.visible === diff360.differing && /Показано отличий/.test(diff360.countText), JSON.stringify({ visible: diff360.visible, count: diff360.countText }))
  await shot('compare-360-dialog')
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.compare-dialog', { timeout: 4000, label: 'диалог закрыт на 360' })
  await page.sleep(300)
  check('360px: после Escape фокус на «Сравнить» в трее', await page.evaluate("document.activeElement === document.querySelector('.tray-open')"))
  await page.click('.tray-clear')
  await page.waitForGone('.compare-tray', { timeout: 3000, label: '«Очистить» на 360' })
  check('360px: «Очистить» в трее снимает выбор и скрывает трей', (await page.evaluate("Array.from(document.querySelectorAll('.editorial-card .card-action')).filter(el => el.getAttribute('aria-pressed') === 'true').length")) === 0)

  // ================= 11. Обе темы и reduced-motion для сравнения =================
  await page.open('/models', { viewport: VIEWPORTS.w1440, theme: 'classic', waitFor: "document.querySelectorAll('.model-card').length === 24" })
  await page.sleep(350)
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.editorial-card .card-action', 1, 2)
  await openDialog()
  const themeDialog = await page.evaluate("({ theme: document.documentElement.dataset.theme, dialogBg: getComputedStyle(document.querySelector('.compare-dialog')).backgroundColor, dialogColor: getComputedStyle(document.querySelector('.compare-dialog')).color, backdropBg: getComputedStyle(document.querySelector('.dialog-backdrop')).backgroundColor })")
  checkEq('Светлая тема: диалог сравнения открывается в classic', themeDialog.theme, 'classic')
  check('Светлая тема: фон диалога светлый, текст тёмный', themeDialog.dialogBg !== 'rgb(12, 36, 31)' && themeDialog.dialogColor !== 'rgb(244, 241, 234)', JSON.stringify(themeDialog))
  await shot('compare-1440-light')
  await closeDialog('Escape')
  await clearTray()

  await page.open('/models', { viewport: VIEWPORTS.w1440, theme: 'winter', reducedMotion: true, waitFor: "document.querySelectorAll('.model-card').length === 24" })
  await page.sleep(350)
  const reducedMatch = await page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
  check('Сравнение при reduced-motion: эмуляция reduce активна', reducedMatch === true)
  await selectCard('.editorial-card .card-action', 0, 1)
  await selectCard('.editorial-card .card-action', 1, 2)
  await page.click('.tray-open')
  await page.waitFor("!!document.querySelector('.compare-dialog')", { label: 'диалог при reduced-motion' })
  await page.sleep(120)
  const reducedDialog = await page.evaluate("({ dialogAnim: getComputedStyle(document.querySelector('.compare-dialog')).animationName, backdropAnim: getComputedStyle(document.querySelector('.dialog-backdrop')).animationName, dialogAnims: document.querySelector('.compare-dialog')?.getAnimations().length ?? null, backdropAnims: document.querySelector('.dialog-backdrop')?.getAnimations().length ?? null })")
  check('Reduced-motion: диалог и фон открываются без анимаций', reducedDialog.dialogAnim === 'none' && reducedDialog.backdropAnim === 'none' && reducedDialog.dialogAnims === 0 && reducedDialog.backdropAnims === 0, JSON.stringify(reducedDialog))
  const closeStart = Date.now()
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.compare-dialog', { timeout: 1800, label: 'закрытие при reduced-motion' })
  const closeMs = Date.now() - closeStart
  check('Reduced-motion: закрытие мгновенное (быстрее 800 мс)', closeMs < 800, `закрытие заняло ${closeMs} мс`)
  await clearTray()

  // ================= 12. Safe-area в собранных стилях =================
  const assetsDir = join(appRoot, 'dist', 'assets')
  const cssFile = readdirSync(assetsDir).find(name => name.endsWith('.css'))
  const css = cssFile ? readFileSync(join(assetsDir, cssFile), 'utf8') : ''
  check('Safe-area: трей сравнения учитывает env(safe-area-inset-bottom)', /\.compare-tray\{[^}]*env\(safe-area-inset-bottom\)/.test(css), 'правило .compare-tray с env(safe-area-inset-bottom) не найдено в собранном CSS')
  check('Safe-area: футер при видимом трее учитывает env(safe-area-inset-bottom)', /body\.has-compare-tray \.site-footer\{[^}]*env\(safe-area-inset-bottom\)/.test(css), 'правило body.has-compare-tray .site-footer не найдено в собранном CSS')
  check('Safe-area: выдвижная панель фильтров учитывает env(safe-area-inset-bottom)', /\.filter-drawer-panel\{[^}]*env\(safe-area-inset-bottom\)/.test(css), 'правило .filter-drawer-panel с env(safe-area-inset-bottom) не найдено в собранном CSS')
}
