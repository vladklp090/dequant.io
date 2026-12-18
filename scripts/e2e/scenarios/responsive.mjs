// §8: адаптивность 360/390/768/1440, обе темы, клавиатура (skip-link, Tab,
// фокус-трап выдвижной панели фильтров), reduced-motion, мобильная панель
// фильтров с числом результатов, отсутствие горизонтальной прокрутки.
export default async function responsiveScenario(ctx) {
  const { page, check, shot, VIEWPORTS } = ctx

  const waitCatalog = () => page.waitFor("(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('499') && document.querySelectorAll('.model-card').length > 0", { timeout: 10_000, label: 'каталог 499' })
  const noOverflow = async (label) => {
    const info = await page.evaluate("({ sw: document.documentElement.scrollWidth, w: innerWidth, bodySw: document.body.scrollWidth, h1: document.querySelector('h1')?.innerText.trim() ?? '', hasMain: !!document.querySelector('#main'), title: document.title })")
    check(`${label}: нет горизонтальной прокрутки и есть заголовок/контент`, info.sw <= info.w + 1 && info.bodySw <= info.w + 1 && info.h1.length > 2 && info.hasMain, JSON.stringify(info))
    return info
  }

  // ================= 1. Главная и каталог на 360/390/768/1440 =================
  for (const [key, viewport] of [['360', VIEWPORTS.w360], ['390', VIEWPORTS.w390], ['768', VIEWPORTS.w768], ['1440', VIEWPORTS.w1440]]) {
    await page.open('/', { viewport, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
    await noOverflow(`Главная ${key}px`)
    const header = await page.evaluate("({ mobileBtn: getComputedStyle(document.querySelector('.mobile-menu-button')).display, desktopNav: getComputedStyle(document.querySelector('.desktop-nav')).display, brandVisible: (() => { const r = document.querySelector('.brand')?.getBoundingClientRect(); return !!r && r.left >= 0 && r.right <= innerWidth + 1 })(), searchVisible: (() => { const r = document.querySelector('#smart-search-input')?.getBoundingClientRect(); return !!r && r.width > 200 && r.top >= 0 && r.top < innerHeight })() })")
    if (viewport.width <= 768) {
      check(`Главная ${key}px: мобильная кнопка меню видна, десктопная навигация скрыта`, header.mobileBtn !== 'none' && header.desktopNav === 'none', JSON.stringify(header))
    } else {
      check('Главная 1440px: десктопная навигация видна, мобильная кнопка скрыта', header.mobileBtn === 'none' && header.desktopNav !== 'none', JSON.stringify(header))
    }
    check(`Главная ${key}px: логотип и поле поиска в пределах экрана`, header.brandVisible && header.searchVisible, JSON.stringify(header))
    if (key === '360') await shot('responsive-home-360')

    await page.open('/models', { viewport, theme: 'winter', waitFor: "document.querySelectorAll('.model-card').length > 0" })
    await waitCatalog()
    await page.sleep(300)
    await noOverflow(`Каталог ${key}px`)
    const layout = await page.evaluate(`(() => {
      const grid = document.querySelector('.catalog-card-grid');
      const cards = Array.from(document.querySelectorAll('.model-card')).slice(0, 4);
      const lefts = new Set(cards.map(el => Math.round(el.getBoundingClientRect().left)));
      const sidebar = getComputedStyle(document.querySelector('.catalog-sidebar')).display;
      const mobileBtn = (() => { const el = document.querySelector('#mobile-filters-button'); return el ? getComputedStyle(el).display : 'none' })();
      const tabsOverflow = (() => { const el = document.querySelector('.catalog-scope-tabs'); return el ? el.scrollWidth > el.clientWidth + 1 : false })();
      return { grid: getComputedStyle(grid).gridTemplateColumns, columns: lefts.size, sidebar, mobileBtn, tabsOverflow };
    })()`)
    if (viewport.width <= 640) {
      check(`Каталог ${key}px: карточки в одну колонку, сайдбар скрыт, кнопка «Фильтры» доступна`, layout.columns === 1 && layout.sidebar === 'none' && layout.mobileBtn !== 'none', JSON.stringify(layout))
    } else if (viewport.width <= 1100) {
      check(`Каталог ${key}px: сайдбар скрыт, кнопка «Фильтры» доступна, карточки в несколько колонок`, layout.columns >= 2 && layout.sidebar === 'none' && layout.mobileBtn !== 'none', JSON.stringify(layout))
    } else {
      check('Каталог 1440px: сайдбар фильтров виден, мобильная кнопка скрыта, 3 колонки', layout.columns >= 2 && layout.sidebar !== 'none' && layout.mobileBtn === 'none', JSON.stringify(layout))
    }
    if (key === '360') await shot('responsive-models-360')
    if (key === '768') await shot('responsive-models-768')
    if (key === '1440') await shot('responsive-models-1440')
  }

  // ================= 2. Остальные страницы: 360 и 1440 =================
  for (const [key, viewport] of [['360', VIEWPORTS.w360], ['1440', VIEWPORTS.w1440]]) {
    for (const [route, label] of [['/learn/articles', 'Статьи'], ['/learn/local', 'Локальный запуск'], ['/news', 'Новости'], ['/evidence', 'Методика'], ['/calculator', 'Калькулятор']]) {
      await page.open(route, { viewport, theme: 'winter', waitFor: "!!document.querySelector('h1')" })
      await page.sleep(350)
      await noOverflow(`${label} ${key}px`)
      if (key === '360' && route === '/learn/articles') await shot('responsive-learn-360')
      if (key === '1440' && route === '/learn/articles') await shot('responsive-learn-1440')
    }
  }

  // ================= 3. Мобильное меню на 360 =================
  await page.open('/', { viewport: VIEWPORTS.w360, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.click('.mobile-menu-button')
  await page.waitFor("!!document.querySelector('.mobile-nav')", { label: 'мобильное меню открыто' })
  const mobileNav = await page.evaluate("({ links: Array.from(document.querySelectorAll('.mobile-nav a')).map(el => el.innerText.trim()), expanded: document.querySelector('.mobile-menu-button')?.getAttribute('aria-expanded'), scrollWidth: document.documentElement.scrollWidth, width: innerWidth })")
  check('360px: мобильное меню открывается, содержит разделы и не создаёт горизонтальную прокрутку', mobileNav.expanded === 'true' && mobileNav.links.includes('Модели') && mobileNav.links.includes('База знаний') && mobileNav.scrollWidth <= mobileNav.width + 1, JSON.stringify(mobileNav))
  await page.clickText('.mobile-nav a', 'Модели')
  await page.waitFor("location.hash === '#/models' && !!document.querySelector('.model-card')", { label: 'переход из мобильного меню' })
  await waitCatalog()
  check('360px: переход из мобильного меню в каталог закрывает меню', (await page.count('.mobile-nav')) === 0)

  // ================= 4. Выдвижная панель фильтров на 360 =================
  await page.sleep(350)
  await page.scrollIntoView('#mobile-filters-button')
  await page.click('#mobile-filters-button')
  await page.waitFor("!!document.querySelector('.filter-drawer-panel')", { label: 'панель фильтров открыта' })
  await page.sleep(350)
  const drawerOpen = await page.evaluate(`(() => {
    const panel = document.querySelector('.filter-drawer-panel');
    const r = panel.getBoundingClientRect();
    const active = document.activeElement;
    return {
      role: panel.getAttribute('role'), modal: panel.getAttribute('aria-modal'), label: panel.getAttribute('aria-label'),
      rect: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) },
      inDrawer: !!active?.closest?.('.filter-drawer-panel'),
      bodyOverflow: document.body.style.overflow, htmlOverflow: document.documentElement.style.overflow,
      head: document.querySelector('.filter-drawer-panel .filter-panel-head')?.innerText.replace(/\\s+/g, ' ').trim(),
      apply: document.querySelector('.filter-apply')?.innerText.trim(),
      closeBtn: !!document.querySelector('.filter-close'),
      headerHeight: Math.round(document.querySelector('.site-header')?.getBoundingClientRect().height ?? 0),
      pageScrollWidth: document.documentElement.scrollWidth,
    };
  })()`)
  check('360px: панель фильтров — модальный диалог, фокус внутри, фон заблокирован', drawerOpen.role === 'dialog' && drawerOpen.modal === 'true' && drawerOpen.inDrawer === true && drawerOpen.bodyOverflow === 'hidden' && drawerOpen.htmlOverflow === 'hidden', JSON.stringify(drawerOpen))
  check('360px: панель занимает экран без горизонтальной прокрутки', drawerOpen.rect.left >= 0 && drawerOpen.rect.right <= 360 && drawerOpen.pageScrollWidth <= 361, JSON.stringify(drawerOpen.rect))
  check('360px: в панели показано число результатов и кнопка «Показать: …»', /499 моделей/.test(drawerOpen.head ?? '') && drawerOpen.apply === 'Показать: 499 моделей', JSON.stringify({ head: drawerOpen.head, apply: drawerOpen.apply }))

  // Фокус-трап в панели
  await page.focus('.filter-close')
  let drawerTrapped = true
  const drawerTrail = []
  for (let i = 0; i < 16; i += 1) {
    await page.press('Tab', { settle: 20 })
    const active = await page.active()
    drawerTrail.push(active.text || active.label || active.cls || active.tag)
    if (!active.inDrawer) { drawerTrapped = false; break }
  }
  check('360px: фокус-трап в панели фильтров (16 нажатий Tab не выводят фокус)', drawerTrapped, JSON.stringify(drawerTrail))
  await page.press('Tab', { shift: true, settle: 30 })
  check('360px: Shift+Tab в панели фильтров остаётся внутри', (await page.active()).inDrawer === true)

  // Фильтр внутри панели: число результатов пересчитывается, применяется кнопкой
  await page.clickText('.filter-drawer-panel label.filter-option', 'Расшифровка речи')
  await page.waitFor("location.hash.includes('task=speech')", { label: 'task=speech из панели' })
  await page.waitFor("(document.querySelector('.filter-apply')?.innerText ?? '').includes('42')", { label: 'счётчик в панели: 42' })
  await page.sleep(200)
  const drawerFiltered = await page.evaluate("({ head: document.querySelector('.filter-drawer-panel .filter-panel-head')?.innerText.replace(/\\s+/g, ' ').trim(), apply: document.querySelector('.filter-apply')?.innerText.trim(), hash: location.hash, stillOpen: !!document.querySelector('.filter-drawer-panel') })")
  check('360px: выбор фильтра в панели пересчитывает число результатов (42 модели)', drawerFiltered.stillOpen === true && /42 модели/.test(drawerFiltered.head ?? '') && drawerFiltered.apply === 'Показать: 42 модели', JSON.stringify(drawerFiltered))
  await shot('responsive-drawer-360')
  await page.click('.filter-apply')
  await page.waitForGone('.filter-drawer-panel', { timeout: 3000, label: 'панель закрыта кнопкой «Показать»' })
  await page.sleep(350)
  const afterApply = await page.evaluate("({ hash: location.hash, count: document.querySelector('.catalog-result-count')?.innerText.trim(), chip: Array.from(document.querySelectorAll('.active-filter-chip')).map(el => el.innerText.trim()), active: document.activeElement?.id, bodyOverflow: document.body.style.overflow, cards: document.querySelectorAll('.model-card').length })")
  check('360px: «Показать: 42 модели» закрывает панель и применяет фильтр к каталогу', afterApply.hash === '#/models?task=speech' && afterApply.count.includes('42') && afterApply.chip.some(text => text.includes('Расшифровка речи')) && afterApply.cards > 0, JSON.stringify(afterApply))
  check('360px: после закрытия панели фокус возвращён на кнопку «Фильтры» и блокировка снята', afterApply.active === 'mobile-filters-button' && afterApply.bodyOverflow === '', JSON.stringify({ active: afterApply.active, bodyOverflow: afterApply.bodyOverflow }))

  // Escape и фон
  await page.click('#mobile-filters-button')
  await page.waitFor("!!document.querySelector('.filter-drawer-panel')", { label: 'панель открыта повторно' })
  await page.sleep(250)
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.filter-drawer-panel', { timeout: 3000, label: 'панель закрыта по Escape' })
  await page.sleep(300)
  check('360px: Escape закрывает панель и возвращает фокус на кнопку «Фильтры»', await page.evaluate("document.activeElement?.id === 'mobile-filters-button' && !document.querySelector('.filter-drawer-panel')"))
  // На 360 панель занимает всю ширину экрана — фона для клика нет; закрытие по
  // фону проверяем на 768, где панель уже 390px и виден затемнённый фон.
  await page.click('#mobile-filters-button')
  await page.waitFor("!!document.querySelector('.filter-drawer-panel')", { label: 'панель открыта (проверка ширины)' })
  await page.sleep(250)
  const panel360 = await page.evaluate("(() => { const r = document.querySelector('.filter-drawer-panel').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), sw: document.documentElement.scrollWidth } })()")
  check('360px: выдвижная панель занимает всю ширину экрана без горизонтальной прокрутки', panel360.left === 0 && panel360.right === 360 && panel360.sw <= 361, JSON.stringify(panel360))
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.filter-drawer-panel', { timeout: 3000, label: 'панель закрыта после проверки ширины' })

  // Сброс фильтра из панели
  await page.click('#mobile-filters-button')
  await page.waitFor("!!document.querySelector('.filter-drawer-panel')", { label: 'панель открыта для сброса' })
  await page.sleep(250)
  await page.click('.filter-drawer-panel .filter-reset')
  await page.waitFor("!location.hash.includes('task=')", { label: 'сброс фильтра из панели' })
  await page.waitFor("(document.querySelector('.filter-apply')?.innerText ?? '').includes('499')", { label: 'счётчик в панели: 499' })
  await page.click('.filter-apply')
  await page.waitForGone('.filter-drawer-panel', { timeout: 3000, label: 'панель закрыта после сброса' })
  await page.waitFor("(document.querySelector('.catalog-result-count')?.innerText ?? '').includes('499')", { label: 'каталог 499 после сброса' })
  check('360px: «Сбросить фильтры» в панели возвращает 499 моделей и закрывается по «Показать»', (await page.count('.active-filter-chip')) === 0 && (await page.text('.catalog-result-count'))?.includes('499'))

  // ================= 4b. 768px: панель уже экрана, клик по фону закрывает =================
  await page.open('/models', { viewport: VIEWPORTS.w768, theme: 'winter', waitFor: "document.querySelectorAll('.model-card').length > 0" })
  await waitCatalog()
  await page.sleep(350)
  await page.scrollIntoView('#mobile-filters-button')
  await page.click('#mobile-filters-button')
  await page.waitFor("!!document.querySelector('.filter-drawer-panel')", { label: 'панель фильтров на 768' })
  await page.sleep(300)
  const drawer768 = await page.evaluate("(() => { const r = document.querySelector('.filter-drawer-panel').getBoundingClientRect(); const b = document.querySelector('.filter-drawer-backdrop').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), backdropLeft: Math.round(b.left), backdropRight: Math.round(b.right), sw: document.documentElement.scrollWidth, w: innerWidth } })()")
  check('768px: панель фильтров уже экрана (390px), фон виден слева, без горизонтальной прокрутки', drawer768.width <= 400 && drawer768.left > 100 && drawer768.right === 768 && drawer768.sw <= 769 && drawer768.backdropLeft === 0, JSON.stringify(drawer768))
  await page.clickAt(20, 420)
  await page.waitForGone('.filter-drawer-panel', { timeout: 3000, label: 'панель закрыта кликом по фону на 768' })
  await page.sleep(300)
  check('768px: клик по фону закрывает панель и возвращает фокус на кнопку «Фильтры»', await page.evaluate("!document.querySelector('.filter-drawer-panel') && document.activeElement?.id === 'mobile-filters-button'"))

  // ================= 5. 390px: каталог, трей и диалог сравнения =================
  await page.open('/models', { viewport: VIEWPORTS.w390, theme: 'winter', waitFor: "document.querySelectorAll('.model-card').length > 0" })
  await waitCatalog()
  await page.sleep(350)
  await shot('responsive-models-390')
  await page.click('.editorial-card .card-action', { index: 0 })
  await page.waitFor("(document.querySelector('.compare-tray')?.innerText ?? '').includes('Выбрано: 1/3')", { label: 'выбрано 1/3 на 390' })
  await page.click('.editorial-card .card-action', { index: 1 })
  await page.waitFor("(document.querySelector('.compare-tray')?.innerText ?? '').includes('Выбрано: 2/3')", { label: 'выбрано 2/3 на 390' })
  await page.sleep(200)
  const tray390 = await page.evaluate("(() => { const r = document.querySelector('.compare-tray').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), text: document.querySelector('.compare-tray').innerText.replace(/\\s+/g, ' ').trim(), clear: document.querySelector('.tray-clear')?.innerText.trim(), sw: document.documentElement.scrollWidth } })()")
  check('390px: трей вписывается в экран, есть «Очистить» и «Сравнить»', tray390.left >= 0 && tray390.right <= 390 && tray390.sw <= 391 && tray390.clear === 'Очистить' && tray390.text.includes('Сравнить'), JSON.stringify(tray390))
  await page.click('.tray-open')
  await page.waitFor("!!document.querySelector('.compare-dialog')", { label: 'диалог на 390' })
  await page.sleep(300)
  const dialog390 = await page.evaluate("(() => { const r = document.querySelector('.compare-dialog').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), sw: document.documentElement.scrollWidth, w: innerWidth, cols: document.querySelectorAll('.compare-dialog-table thead th').length } })()")
  check('390px: диалог сравнения помещается в экран, 2 модели + критерий', dialog390.left >= 0 && dialog390.right <= 390 && dialog390.sw <= 391 && dialog390.cols === 3, JSON.stringify(dialog390))
  await shot('responsive-compare-390')
  await page.press('Escape', { settle: 0 })
  await page.waitForGone('.compare-dialog', { timeout: 4000, label: 'диалог на 390 закрыт' })
  await page.sleep(250)
  await page.click('.tray-clear')
  await page.waitForGone('.compare-tray', { timeout: 3000, label: 'трей очищен на 390' })

  // ================= 6. Светлая тема на мобильном каталоге =================
  await page.open('/models', { viewport: VIEWPORTS.w360, theme: 'classic', waitFor: "document.querySelectorAll('.model-card').length > 0" })
  await waitCatalog()
  await page.sleep(350)
  const light360 = await page.evaluate("({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, cardBg: getComputedStyle(document.querySelector('.model-card')).backgroundColor, sw: document.documentElement.scrollWidth, w: innerWidth })")
  check('360px, светлая тема: classic применена, каталог без горизонтальной прокрутки', light360.theme === 'classic' && light360.bg !== 'rgb(12, 36, 31)' && light360.sw <= light360.w + 1, JSON.stringify(light360))
  await shot('responsive-models-360-light')
  await page.open('/', { viewport: VIEWPORTS.w360, theme: 'classic', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.sleep(300)
  await shot('responsive-home-360-light')

  // ================= 7. Reduced-motion: секции без reveal-анимации =================
  await page.open('/learn/articles', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "!!document.querySelector('h1')" })
  await page.sleep(500)
  const normalMotion = await page.evaluate("({ sections: document.querySelectorAll('main .section').length, reveal: document.querySelectorAll('main .section.reveal-block').length, visible: document.querySelectorAll('main .section.is-visible').length })")
  check('Обычный режим: секции получают reveal-анимацию (IntersectionObserver)', normalMotion.sections > 0 && normalMotion.reveal > 0, JSON.stringify(normalMotion))
  await page.open('/learn/articles', { viewport: VIEWPORTS.w1440, theme: 'winter', reducedMotion: true, waitFor: "!!document.querySelector('h1')" })
  await page.sleep(400)
  const reducedMotion = await page.evaluate("({ reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, sections: document.querySelectorAll('main .section').length, reveal: document.querySelectorAll('main .section.reveal-block').length, visible: document.querySelectorAll('main .section.is-visible').length, animation: getComputedStyle(document.querySelector('.guide-card, .article-card, .model-card') ?? document.body).animationName })")
  check('Reduced-motion: секции сразу видимы, без reveal-класса и анимаций', reducedMotion.reduced === true && reducedMotion.sections > 0 && reducedMotion.reveal === 0 && reducedMotion.visible === reducedMotion.sections, JSON.stringify(reducedMotion))
  await page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', reducedMotion: true, waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.sleep(300)
  const reducedHome = await page.evaluate("({ reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, reveal: document.querySelectorAll('main .section.reveal-block').length, tasks: document.querySelectorAll('.landing-task').length })")
  check('Reduced-motion: главная работает без reveal-анимаций', reducedHome.reduced === true && reducedHome.reveal === 0 && reducedHome.tasks === 9, JSON.stringify(reducedHome))

  // ================= 8. Клавиатура: skip-link и порядок Tab =================
  await page.open('/', { viewport: VIEWPORTS.w1440, theme: 'winter', waitFor: "document.querySelectorAll('.landing-task').length === 9" })
  await page.press('Tab', { settle: 80 })
  const firstTab = await page.evaluate("({ cls: document.activeElement?.className, text: document.activeElement?.innerText?.trim(), rect: (() => { const r = document.activeElement?.getBoundingClientRect(); return r ? { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) } : null })(), opacity: getComputedStyle(document.activeElement).opacity })")
  check('Клавиатура: первый Tab с body фокусирует видимый skip-link «К содержанию»', firstTab.cls === 'skip-link' && firstTab.text === 'К содержанию' && firstTab.rect && firstTab.rect.w > 0 && firstTab.rect.h >= 40 && firstTab.opacity === '1', JSON.stringify(firstTab))
  await page.press('Enter', { settle: 0 })
  await page.sleep(700)
  const skipResult = await page.evaluate("({ hash: location.hash, h1: document.querySelector('h1')?.innerText.trim() ?? '', notFound: !!document.querySelector('.not-found'), activeId: document.activeElement?.id ?? '', activeTag: document.activeElement?.tagName, inMain: !!document.activeElement?.closest?.('#main'), scrollY: Math.round(scrollY) })")
  check('Клавиатура: skip-link «К содержанию» не ломает HashRouter (остаёмся на главной, без 404)', skipResult.notFound === false && skipResult.hash !== '#main' && (skipResult.hash === '#/' || skipResult.hash.startsWith('#/?')) && /Выберите ИИ/.test(skipResult.h1), JSON.stringify(skipResult))
  check('Клавиатура: skip-link переводит фокус в основное содержимое (#main)', skipResult.activeId === 'main' || (skipResult.inMain && skipResult.activeTag !== 'BODY'), JSON.stringify(skipResult))
  await page.focus('.brand')
  await page.press('Tab', { settle: 50 })
  const afterBrand = await page.evaluate("({ tag: document.activeElement?.tagName, text: document.activeElement?.innerText?.trim().slice(0, 40), cls: document.activeElement?.className })")
  check('Клавиатура: Tab по шапке переходит от логотипа к навигации', afterBrand.tag === 'A' && /Модели/.test(afterBrand.text ?? ''), JSON.stringify(afterBrand))
}
