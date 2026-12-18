// §3/§8: карточка модели — overlay с морфингом из исходной карточки и
// standalone по прямой ссылке; действия сравнения/избранного не раскрывают
// карточку; Escape/фон/back/кнопка закрытия; возврат фокуса, скролла и фильтров;
// фокус-трап; блокировка прокрутки; reduced-motion; непрозрачный fallback.
export default async function cardScenario(ctx) {
  const { page, check, checkEq, checkContains, shot, VIEWPORTS } = ctx
  const route = href => String(href ?? '').replace(/^#/, '')
  const openCatalog = (query = '', options = {}) => page.open(`/models${query}`, {
    viewport: VIEWPORTS.w1440,
    theme: 'winter',
    waitFor: "(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('Найдено:') && !!document.querySelector('.model-card')",
    ...options,
  })
  const scrollToCard = async (selector, index = 0) => {
    await page.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; el?.scrollIntoView({ block: 'center', behavior: 'instant' }); return !!el })()`)
    await page.sleep(180)
    return page.scrollY()
  }
  const overlayState = () => page.evaluate(`(() => {
    const panel = document.querySelector('.model-modal-panel');
    const root = document.querySelector('.model-modal-root');
    return {
      overlay: !!panel,
      opaque: !!root?.classList.contains('is-opaque'),
      title: document.querySelector('.model-detail-title')?.innerText.trim(),
      active: document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName,
      bodyOverflow: document.body.style.overflow,
      htmlOverflow: document.documentElement.style.overflow,
      hash: location.hash,
      scrollY: Math.round(scrollY),
    };
  })()`)

  // ================= A. Editorial overlay: открытие, морфинг, фокус, закрытие =================
  await openCatalog()
  await page.waitForCount('.editorial-card', 15)
  await page.sleep(350)

  // Действия внутри карточки не раскрывают её
  await page.click('.editorial-card .card-action')
  await page.waitFor("!!document.querySelector('.compare-tray')", { label: 'трей сравнения появился' })
  const afterCompareClick = await overlayState()
  check('Кнопка «Сравнить» в карточке не раскрывает карточку', afterCompareClick.overlay === false && !afterCompareClick.hash.includes('model='), JSON.stringify(afterCompareClick))
  checkContains('Кнопка «Сравнить» добавляет модель в трей', await page.text('.compare-tray'), 'Выбрано: 1/3')
  checkEq('Кнопка «Сравнить» получает aria-pressed=true', await page.attr('.editorial-card .card-action', 'aria-pressed'), 'true')
  await page.click('.editorial-card .card-icon-action')
  await page.waitFor("document.querySelector('.editorial-card .card-icon-action')?.getAttribute('aria-pressed') === 'true'", { label: 'избранное добавлено' })
  const afterFavClick = await overlayState()
  check('Кнопка избранного в карточке не раскрывает карточку', afterFavClick.overlay === false && !afterFavClick.hash.includes('model='), JSON.stringify(afterFavClick))
  // Снимаем выбор из сравнения, чтобы не мешал замерам ниже
  await page.click('.editorial-card .card-action')
  await page.waitForGone('.compare-tray', { label: 'трей скрыт после снятия выбора' })

  // Прокручиваем к 4-й редакционной карточке и открываем её кликом по телу карточки
  const scrollBefore = await scrollToCard('.editorial-card', 3)
  check('Перед открытием карточки страница прокручена (скролл для проверки возврата)', scrollBefore > 100, `scrollY=${scrollBefore}`)
  const expectedEditorialTitle = await page.text('.editorial-card .model-card-title', { index: 3 })
  const expectedEditorialUid = await page.attr('.editorial-card', 'data-uid', { index: 3 })
  const triggerId = await page.attr('.editorial-card .model-card-title', 'id', { index: 3 })
  await page.click('.editorial-card .model-card-purpose', { index: 3, settle: 40 })
  await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'overlay карточки открыт' })
  const anims = await page.evaluate("Array.from(document.querySelector('.model-modal-panel')?.getAnimations() ?? []).map(a => { const timing = a.effect?.getTiming?.() ?? {}; return { duration: timing.duration, state: a.playState, keys: (a.effect?.getKeyframes?.() ?? []).map(k => Object.keys(k)) } })")
  const morph = anims.find(item => item.duration === 360 && item.keys.some(keys => keys.includes('transform')))
  check('Морфинг: при открытии запущена анимация панели из координат карточки (360 мс, transform)', Boolean(morph), JSON.stringify(anims))
  const openState = await overlayState()
  check('Overlay открыт как модальный диалог', (await page.attr('.model-modal-panel', 'role')) === 'dialog' && (await page.attr('.model-modal-panel', 'aria-modal')) === 'true' && (await page.attr('.model-modal-panel', 'aria-labelledby')) === 'model-detail-title')
  checkEq('В overlay — заголовок выбранной модели', openState.title, expectedEditorialTitle)
  check('При открытии фокус внутри overlay (кнопка закрытия)', openState.active === 'model-modal-close' || (await page.active()).inOverlay, JSON.stringify(await page.active()))
  check('Блокировка прокрутки фона: overflow hidden на body и html', openState.bodyOverflow === 'hidden' && openState.htmlOverflow === 'hidden', JSON.stringify(openState))
  check('URL добавляет model=<uid выбранной карточки>', openState.hash.includes(`model=${encodeURIComponent(expectedEditorialUid)}`), `${openState.hash} (uid=${expectedEditorialUid})`)

  // Содержимое раскрытой карточки
  const detailText = await page.text('.model-modal-panel')
  checkContains('Раскрытая карточка: сильные стороны', detailText, 'Сильные стороны')
  checkContains('Раскрытая карточка: ограничения', detailText, 'Ограничения и оговорки')
  checkContains('Раскрытая карточка: оценки редакции', detailText, 'Оценки редакции')
  checkContains('Раскрытая карточка: запуск, тариф и требования', detailText, 'Запуск, тариф и требования')
  checkContains('Раскрытая карточка: источники', detailText, 'Источники')
  checkContains('Раскрытая карточка: похожие модели', detailText, 'Похожие модели')
  checkContains('Раскрытая карточка: связанные руководства', detailText, 'Связанные руководства')
  checkContains('Раскрытая карточка: дата проверки в формате ДД.ММ.ГГГГ', detailText, '11.12.2026')
  checkContains('Раскрытая карточка: честно указано «Нет данных» о требованиях к оборудованию', detailText, 'Нет данных')
  check('Overlay использует стеклянную панель с blur и скруглением', /blur/.test(await page.style('.model-modal-panel', 'backdropFilter')) && (await page.count('.model-modal-panel')) === 1, await page.style('.model-modal-panel', 'backdropFilter'))
  check('Страница под overlay затемнена/размыта (backdrop)', /blur/.test(await page.style('.model-modal-backdrop', 'backdropFilter')), await page.style('.model-modal-backdrop', 'backdropFilter'))

  // Колесо мыши над затемнённой областью не прокручивает фон
  const wheelBefore = await page.scrollY()
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 8, y: 450, deltaX: 0, deltaY: 600 })
  await page.sleep(300)
  const wheelAfter = await page.scrollY()
  check('Прокрутка колесом над фоном не двигает страницу под overlay', Math.abs(wheelAfter - wheelBefore) <= 1, `было ${wheelBefore}, стало ${wheelAfter}`)

  // Действия внутри overlay: «Сравнить» не закрывает карточку
  await page.clickText('.model-detail-actions .card-action', 'Сравнить')
  await page.waitFor("!!document.querySelector('.compare-tray')", { label: 'трей появился из overlay' })
  check('«Сравнить» внутри раскрытой карточки не закрывает её', (await page.count('.model-modal-panel')) === 1 && (await page.count('.compare-tray')) === 1)
  checkEq('«Сравнить» внутри карточки переключает модель в трей', await page.text('.compare-tray').then(text => text.includes('Выбрано: 1/3')), true)
  await page.clickText('.model-detail-actions .card-action', 'В сравнении')
  await page.waitForGone('.compare-tray', { label: 'выбор снят из overlay' })

  // Фокус-трап: Tab не выходит из диалога
  await page.focus('.model-modal-close')
  let trapped = true
  const trail = []
  for (let i = 0; i < 9; i += 1) {
    await page.press('Tab', { settle: 30 })
    const active = await page.active()
    trail.push(active.id || active.cls || active.tag)
    if (!active.inOverlay) { trapped = false; break }
  }
  check('Фокус-трап: 9 нажатий Tab не выводят фокус из overlay', trapped, JSON.stringify(trail))
  await page.press('Tab', { shift: true, settle: 40 })
  check('Фокус-трап: Shift+Tab с первого элемента остаётся в overlay', (await page.active()).inOverlay)

  // Escape закрывает и возвращает фокус/скролл/URL
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.model-modal-panel', { timeout: 4000, label: 'overlay закрыт по Escape' })
  await page.sleep(260)
  const closed = await overlayState()
  const activeAfter = await page.active()
  check('Escape закрывает overlay', closed.overlay === false)
  check('Закрытие: URL очищен от model=, фильтры/каталог на месте', !closed.hash.includes('model=') && (await page.count('.model-card')) > 0, closed.hash)
  check('Закрытие: фокус возвращён на исходную карточку', activeAfter.id === triggerId, `ожидался ${triggerId}, активен ${JSON.stringify(activeAfter)}`)
  check('Закрытие: прокрутка сохранена', Math.abs(closed.scrollY - openState.scrollY) <= 3, `при открытии ${openState.scrollY}, после закрытия ${closed.scrollY}`)
  check('Закрытие: блокировка прокрутки снята', closed.bodyOverflow === '' && closed.htmlOverflow === '', JSON.stringify({ body: closed.bodyOverflow, html: closed.htmlOverflow }))

  // ================= B. Закрытие по фону =================
  await page.click('.editorial-card .model-card-purpose', { index: 2 })
  await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'overlay открыт (фон)' })
  await page.sleep(250)
  await page.clickAt(8, 450)
  await page.waitForGone('.model-modal-panel', { timeout: 4000, label: 'overlay закрыт кликом по фону' })
  check('Клик по затемнённому фону закрывает overlay', (await page.count('.model-modal-panel')) === 0 && !(await page.currentHash()).includes('model='))

  // ================= C. Закрытие кнопкой =================
  await page.click('.editorial-card .model-card-purpose', { index: 2 })
  await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'overlay открыт (кнопка)' })
  await page.sleep(250)
  await page.click('.model-modal-close')
  await page.waitForGone('.model-modal-panel', { timeout: 4000, label: 'overlay закрыт кнопкой' })
  check('Кнопка «Закрыть карточку модели» закрывает overlay', !(await page.currentHash()).includes('model='))

  // ================= D. Системный «назад» =================
  await page.click('.editorial-card .model-card-purpose', { index: 2 })
  await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'overlay открыт (back)' })
  await page.sleep(250)
  await page.back()
  await page.waitForGone('.model-modal-panel', { timeout: 4000, label: 'overlay закрыт кнопкой «назад»' })
  await page.sleep(200)
  check('Системный «назад» закрывает overlay и возвращает каталог', !(await page.currentHash()).includes('model=') && (await page.count('.model-card')) > 0, await page.currentHash())

  // ================= E. Онлайн-карточка overlay + фильтры/скролл/фокус =================
  await page.open('/models?task=speech', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.online-card').length > 0 && (document.querySelector('.catalog-result-count')?.innerText ?? '').includes('42')" })
  await scrollToCard('.online-card', 2)
  const onlineTriggerId = await page.attr('.online-card .model-card-title', 'id', { index: 2 })
  const onlineTitle = await page.text('.online-card .model-card-title', { index: 2 })
  await page.click('.online-card .online-card-repo', { index: 2 })
  await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'онлайн-overlay открыт' })
  await page.sleep(200)
  const onlineOverlay = await overlayState()
  check('Онлайн-карточка открывается в overlay с сохранением фильтра task=speech', onlineOverlay.overlay && onlineOverlay.hash.includes('task=speech') && onlineOverlay.hash.includes('model=online'), onlineOverlay.hash)
  checkEq('Онлайн-overlay: заголовок модели', onlineOverlay.title, onlineTitle)
  check('Онлайн-overlay: есть кнопка «Сравнить»', (await page.texts('.model-detail-actions .card-action')).some(text => text === 'Сравнить'), JSON.stringify(await page.texts('.model-detail-actions .card-action')))
  checkContains('Онлайн-overlay: перечислены «Нет данных» (языки, память, стоимость, диаризация)', await page.text('.model-detail-missing'), 'Нет данных')
  checkContains('Онлайн-overlay: задачи модели', (await page.text('.model-modal-panel')).toLowerCase(), 'задачи')
  await shot('card-overlay-online-1440')
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.model-modal-panel', { timeout: 4000, label: 'онлайн-overlay закрыт' })
  await page.sleep(300)
  const afterOnlineClose = await overlayState()
  check('Возврат из онлайн-карточки: фильтр «Расшифровка речи» и URL сохранены', afterOnlineClose.hash === '#/models?task=speech' && (await page.texts('.active-filter-chip')).some(text => text.includes('Расшифровка речи')), afterOnlineClose.hash)
  check('Возврат из онлайн-карточки: выдача 42 модели сохранена', (await page.text('.catalog-result-count'))?.includes('42'), await page.text('.catalog-result-count'))
  check('Возврат из онлайн-карточки: скролл сохранён', Math.abs(afterOnlineClose.scrollY - onlineOverlay.scrollY) <= 3, `при открытии ${onlineOverlay.scrollY}, после закрытия ${afterOnlineClose.scrollY}`)
  check('Возврат из онлайн-карточки: фокус на исходной карточке', (await page.active()).id === onlineTriggerId, `ожидался ${onlineTriggerId}, активен ${JSON.stringify(await page.active())}`)

  // ================= F. Standalone по прямой ссылке и возврат с фильтром =================
  await page.open('/models?task=speech&model=online%3Apyannote%2Fspeaker-diarization-3.1', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('.model-standalone')" })
  check('Прямая ссылка: самостоятельная страница модели, без overlay', (await page.count('.model-standalone')) === 1 && (await page.count('.model-modal-panel')) === 0)
  checkEq('Standalone: заголовок модели', await page.text('.model-detail-title'), 'speaker-diarization-3.1')
  const backHref = route(await page.attr('.model-back-link', 'href'))
  checkEq('Standalone: ссылка «Ко всем моделям» сохраняет фильтр task=speech', backHref, '/models?task=speech')
  await page.clickText('.model-detail-actions .card-action', 'Сравнить')
  await page.waitFor("!!document.querySelector('.compare-tray')", { label: 'трей на standalone' })
  check('Standalone: «Сравнить» добавляет онлайн-модель в трей', (await page.text('.compare-tray'))?.includes('Выбрано: 1/3'))
  await shot('card-standalone-online-1440')
  await page.click('.model-back-link')
  await page.waitFor("location.hash === '#/models?task=speech'", { label: 'возврат в отфильтрованный каталог' })
  await page.waitFor("document.querySelectorAll('.online-card').length > 0", { label: 'карточки каталога' })
  check('Возврат из standalone: фильтр task=speech сохранён в URL и метке', (await page.texts('.active-filter-chip')).some(text => text.includes('Расшифровка речи')) && (await page.text('.catalog-result-count'))?.includes('42'), await page.text('.catalog-result-count'))
  check('Возврат из standalone: выбранная модель осталась в трее', (await page.text('.compare-tray'))?.includes('Выбрано: 1/3'))
  await page.click('.tray-clear')
  await page.waitForGone('.compare-tray', { label: 'трей очищен' })

  // ================= G. Непрозрачный fallback для слабых устройств =================
  let hardwareOverride = false
  try {
    await page.send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: 2 })
    hardwareOverride = true
  } catch { /* метод может быть недоступен в старом Chrome */ }
  if (hardwareOverride) {
    await page.open('/models?task=speech', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.online-card').length > 0" })
    await page.click('.online-card .online-card-repo')
    await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'overlay на слабом устройстве' })
    await page.sleep(250)
    const opaqueState = await overlayState()
    check('Слабое устройство (≤2 ядра): включается непрозрачная панель is-opaque', opaqueState.opaque === true, JSON.stringify(opaqueState))
    check('Непрозрачный fallback: backdrop-filter отключён у панели', (await page.style('.model-modal-panel', 'backdropFilter')) === 'none', await page.style('.model-modal-panel', 'backdropFilter'))
    await shot('card-overlay-opaque-1440')
    await page.press('Escape', { settle: 0 })
    await page.waitForGone('.model-modal-panel', { timeout: 4000, label: 'закрытие opaque overlay' })
    await page.send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: 8 }).catch(() => {})
  } else {
    check('Слабое устройство: эмуляция hardwareConcurrency доступна в Chrome', false, 'Emulation.setHardwareConcurrencyOverride не поддерживается')
  }

  // ================= H. Reduced-motion =================
  await page.open('/models?task=speech', { viewport: VIEWPORTS.w1440, theme: 'winter', reducedMotion: true, waitFor: "document.querySelectorAll('.online-card').length > 0" })
  const reducedMatch = await page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
  check('Эмуляция prefers-reduced-motion: reduce активна', reducedMatch === true)
  await page.click('.online-card .online-card-repo')
  await page.waitFor("!!document.querySelector('.model-modal-panel')", { label: 'overlay при reduced-motion' })
  await page.sleep(120)
  const reducedAnims = await page.evaluate("Array.from(document.querySelector('.model-modal-panel')?.getAnimations() ?? []).length")
  const reducedCss = await page.evaluate("({ panel: getComputedStyle(document.querySelector('.model-modal-panel')).animationName, backdrop: getComputedStyle(document.querySelector('.model-modal-backdrop')).animationName, scroll: getComputedStyle(document.querySelector('.model-modal-scroll')).animationName })")
  check('Reduced-motion: карточка открывается мгновенно, без анимаций (JS и CSS)', reducedAnims === 0 && reducedCss.panel === 'none' && reducedCss.backdrop === 'none' && reducedCss.scroll === 'none', JSON.stringify({ reducedAnims, reducedCss }))
  const reducedOpenAt = Date.now()
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.model-modal-panel', { timeout: 1800, label: 'закрытие при reduced-motion' })
  const reducedCloseMs = Date.now() - reducedOpenAt
  check('Reduced-motion: закрытие без обратной анимации (быстрее 800 мс)', reducedCloseMs < 800, `закрытие заняло ${reducedCloseMs} мс`)
  await shot('card-reduced-motion-1440')

  // Секция каталога «Редакционный рейтинг»: якорь и рейтинг проверяются в catalog-сценарии.
}
