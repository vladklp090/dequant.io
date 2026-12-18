// §1/§8: главная — ровно два элемента в hero, поиск с доступным именем,
// примеры при фокусе, категории, ссылки на локальный калькулятор/подборки/руководства,
// отсутствие фото и декора в hero, обе темы, мобильная ширина.
export default async function homeScenario(ctx) {
  const { page, check, checkEq, checkContains, checkNotContains, shot, VIEWPORTS } = ctx
  // HashRouter рендерит ссылки как href="#/models?..."; для проверок сравниваем
  // маршрут без ведущего «#» (он же используется в location.hash).
  const route = href => String(href ?? '').replace(/^#/, '')

  await page.open('/', {
    viewport: VIEWPORTS.w1440,
    theme: 'winter',
    waitFor: "document.querySelectorAll('.landing-task').length === 9 && document.querySelectorAll('.landing-article').length === 3",
  })

  // --- hero ---
  const h1 = await page.text('h1')
  checkEq('Заголовок hero: «Выберите ИИ под свою задачу»', h1, 'Выберите ИИ под свою задачу')
  const heroChildren = await page.evaluate("Array.from(document.querySelector('.landing-hero-content').children).map(el => el.tagName + '.' + el.className)")
  checkEq('В hero ровно два элемента: заголовок и строка поиска', heroChildren, ['H1.', 'DIV.smart-search'])
  check('В hero нет изображений/фото/видео/декора', (await page.count('.landing-hero img, .landing-hero picture, .landing-hero video, .landing-hero canvas, .landing-hero figure')) === 0, `найдено: ${await page.count('.landing-hero img, .landing-hero picture, .landing-hero video, .landing-hero canvas, .landing-hero figure')}`)
  check('В hero нет отдельных ссылок и кнопок кроме поиска', (await page.count('.landing-hero a')) === 0 && (await page.count('.landing-hero button')) === 1, `a=${await page.count('.landing-hero a')}, button=${await page.count('.landing-hero button')}`)
  checkNotContains('В hero нет подзаголовка/подписи про накопители', await page.text('.landing-hero'), 'накопител')
  const heroBox = await page.evaluate("(() => { const el = document.querySelector('.landing-hero-content'); const r = el.getBoundingClientRect(); return { height: r.height, top: r.top, width: r.width } })()")
  check('Hero компактный: контент занимает меньше 60% высоты первого экрана', heroBox.height < VIEWPORTS.w1440.height * 0.6, JSON.stringify(heroBox))

  // --- поиск: доступное имя, подсказка, примеры при фокусе ---
  const searchInfo = await page.evaluate(`(() => {
    const input = document.querySelector('#smart-search-input');
    if (!input) return null;
    const label = input.labels && input.labels[0];
    return {
      tag: input.tagName, type: input.type, placeholder: input.placeholder,
      labelText: label ? label.innerText.trim() : '',
      id: input.id,
      submitLabel: document.querySelector('.smart-search-submit')?.getAttribute('aria-label') ?? '',
      formRole: document.querySelector('.smart-search form')?.getAttribute('role') ?? '',
    };
  })()`)
  check('Поле поиска — input[type=search] с постоянным id', searchInfo?.tag === 'INPUT' && searchInfo?.type === 'search' && searchInfo?.id === 'smart-search-input', JSON.stringify(searchInfo))
  checkEq('Доступное имя поля: «Что вы хотите сделать?»', searchInfo?.labelText, 'Что вы хотите сделать?')
  checkEq('Подсказка (placeholder): «Что вы хотите сделать?»', searchInfo?.placeholder, 'Что вы хотите сделать?')
  checkEq('У кнопки отправки есть доступное имя «Найти»', searchInfo?.submitLabel, 'Найти')
  checkEq('Форма поиска имеет роль search', searchInfo?.formRole, 'search')

  check('До фокуса примеры скрыты', (await page.count('.smart-search-examples')) === 0)
  await page.click('#smart-search-input')
  await page.waitForCount('.smart-search-examples button', 5, { label: 'примеры запросов при фокусе' })
  const examples = await page.texts('.smart-search-examples button')
  check('При фокусе показаны 5 примеров запросов', examples.length === 5, JSON.stringify(examples))
  checkContains('Среди примеров есть запрос про расшифровку встречи', examples.join(' | '), 'расшифровать встречу на русском бесплатно')
  const searchHint = await page.text('.smart-search-examples')
  check('Подсказка поиска сообщает, что запрос не уходит наружу (без ИИ / помощник только по кнопке)', /Без ИИ и без отправки запроса наружу|не отправляет запрос наружу/.test(searchHint ?? ''), searchHint)
  await shot('home-1440-winter-focus')

  // --- категории задач ---
  const tasks = await page.evaluate("Array.from(document.querySelectorAll('.landing-task')).map(el => ({ text: el.innerText.trim(), href: el.getAttribute('href') }))")
  checkEq('Категории задач: 9 ссылок', tasks.length, 9)
  check('Категории ведут в каталог с фильтром task', tasks.every(item => /^\/models\?task=[a-z0-9]+$/.test(route(item.href))), JSON.stringify(tasks.map(item => item.href)))
  checkContains('Категория речи называется «Расшифровка речи»', tasks.map(item => item.text).join(' | '), 'Расшифровка речи')
  checkContains('Категория кода называется «Код и агенты»', tasks.map(item => item.text).join(' | '), 'Код и агенты')
  check('Ссылка «Весь каталог» ведёт на /models', route(await page.attr('.landing-section-head a.landing-inline', 'href')) === '/models')

  // --- локальный калькулятор, локальный раздел, статья о форматах ---
  const allLinks = (await page.evaluate("Array.from(document.querySelectorAll('a')).map(el => el.getAttribute('href') ?? '')")).map(route)
  check('На главной есть ссылка на локальный калькулятор (/calculator)', allLinks.some(href => href === '/calculator' || href.startsWith('/calculator?')), `ссылки: ${allLinks.filter(href => href.includes('local') || href.includes('calc')).join(', ')}`)
  check('Ссылка на калькулятор есть в блоке «Локальный запуск»', (await page.evaluate("Array.from(document.querySelectorAll('.landing-local a')).map(el => el.getAttribute('href'))")).some(href => href === '#/calculator' || href === '/calculator'), JSON.stringify(await page.evaluate("Array.from(document.querySelectorAll('.landing-local a')).map(el => el.getAttribute('href'))")))
  const footerLinks = (await page.evaluate("Array.from(document.querySelectorAll('.site-footer a')).map(el => ({ href: el.getAttribute('href'), text: el.innerText.trim() }))")).map(item => ({ ...item, href: route(item.href) }))
  check('Ссылка на калькулятор есть в футере', footerLinks.some(item => item.href === '/calculator' && /калькулятор/i.test(item.text)), JSON.stringify(footerLinks))
  check('На главной есть ссылка на локальный раздел (/learn/local)', allLinks.includes('/learn/local'))
  check('На главной сохранена ссылка на статью о форматах', allLinks.includes('/learn/articles/local-model-formats'), 'ссылка /learn/articles/local-model-formats не найдена')
  check('На главной есть ссылка на «Локальный запуск» с понятной подписью', await page.count('.landing-local a.landing-inline') >= 2, `найдено ссылок: ${await page.count('.landing-local a.landing-inline')}`)

  // --- подборки и руководства ---
  const articles = await page.evaluate("Array.from(document.querySelectorAll('.landing-article')).map(el => ({ href: el.getAttribute('href'), title: el.querySelector('h3')?.innerText.trim() }))")
  checkEq('Практические руководства: 3 карточки', articles.length, 3)
  check('Карточки руководств ведут в базу знаний', articles.every(item => route(item.href).startsWith('/learn/articles/')), JSON.stringify(articles))
  check('У руководств есть заголовки', articles.every(item => item.title && item.title.length > 3), JSON.stringify(articles))
  check('Ссылка «Все статьи» ведёт на /learn/articles', (await page.attrAll('.landing-section-head a.landing-inline', 'href')).map(route).includes('/learn/articles'), JSON.stringify((await page.attrAll('.landing-section-head a.landing-inline', 'href')).map(route)))
  const leaders = await page.evaluate("Array.from(document.querySelectorAll('.landing-leader-list li a')).map(el => el.getAttribute('href'))")
  checkEq('В блоке рейтинга три лидера', leaders.length, 3)
  check('Лидеры ведут на карточки моделей /models?model=...', leaders.map(route).every(href => href.startsWith('/models?model=')), JSON.stringify(leaders))
  const leadersLink = await page.evaluate("Array.from(document.querySelectorAll('.landing-ranking a')).map(el => el.getAttribute('href')).find(href => href?.includes('#editorial-models')) ?? null")
  checkEq('Ссылка «Настроить рейтинг» ведёт на /models#editorial-models', route(leadersLink), '/models#editorial-models')

  // --- тема: winter по умолчанию, переключение на light и сохранение ---
  const themeState = await page.evaluate("({ theme: document.documentElement.dataset.theme, colorScheme: document.documentElement.style.colorScheme, stored: localStorage.getItem('aitbc-theme'), decor: !!document.querySelector('.winter-decor') })")
  checkEq('Тема по умолчанию — winter (тёмная)', themeState.theme, 'winter')
  checkEq('color-scheme для winter — dark', themeState.colorScheme, 'dark')
  checkEq('Тема сохранена в localStorage', themeState.stored, 'winter')
  check('На главной зимний декор допустим (не рабочая область)', themeState.decor === true)
  await shot('home-1440-winter')

  await page.click('.theme-toggle')
  await page.waitFor("document.documentElement.dataset.theme === 'classic'", { label: 'переключение на светлую тему' })
  await page.waitForCount('.winter-decor', 0, { label: 'зимний декор скрыт в светлой теме' })
  const lightState = await page.evaluate("({ theme: document.documentElement.dataset.theme, colorScheme: document.documentElement.style.colorScheme, stored: localStorage.getItem('aitbc-theme'), bg: getComputedStyle(document.body).backgroundColor })")
  checkEq('Кнопка темы включает classic (light)', lightState.theme, 'classic')
  checkEq('color-scheme для classic — light', lightState.colorScheme, 'light')
  checkEq('Светлая тема сохранена в localStorage', lightState.stored, 'classic')
  check('Фон в светлой теме отличается от тёмной', lightState.bg !== 'rgb(12, 36, 31)', `bg=${lightState.bg}`)
  await shot('home-1440-light')

  await page.reload()
  await page.waitFor("document.querySelectorAll('.landing-task').length === 9", { label: 'главная после перезагрузки' })
  const afterReload = await page.evaluate("({ theme: document.documentElement.dataset.theme, stored: localStorage.getItem('aitbc-theme') })")
  checkEq('Светлая тема сохраняется после перезагрузки', afterReload.theme, 'classic')
  checkEq('localStorage хранит classic после перезагрузки', afterReload.stored, 'classic')

  // --- мобильная главная 390 ---
  await page.open('/', {
    viewport: VIEWPORTS.w390,
    theme: 'winter',
    waitFor: "document.querySelectorAll('.landing-task').length === 9",
  })
  const mobile = await page.evaluate(`(() => {
    const h1 = document.querySelector('h1');
    const input = document.querySelector('#smart-search-input');
    const r = input?.getBoundingClientRect();
    return {
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      h1Font: h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0,
      h1Text: h1?.innerText.trim(),
      inputWidth: r?.width ?? 0, inputHeight: r?.height ?? 0,
      inputTop: r?.top ?? -1,
      overflowX: getComputedStyle(document.body).overflowX,
    };
  })()`)
  check('390px: нет горизонтальной прокрутки на главной', mobile.scrollWidth <= mobile.width + 1, JSON.stringify(mobile))
  check('390px: заголовок и поле поиска видны в первом экране', mobile.h1Text === 'Выберите ИИ под свою задачу' && mobile.inputWidth > 250 && mobile.inputTop > 0 && mobile.inputTop < 500, JSON.stringify(mobile))
  check('390px: поле поиска достаточно высокое для касания (≥44px)', mobile.inputHeight >= 44, `height=${mobile.inputHeight}`)
  await page.click('#smart-search-input')
  await page.waitForCount('.smart-search-examples button', 5)
  const mobileExamples = await page.evaluate("(() => { const p = document.querySelector('.smart-search-panel'); const r = p.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth } })()")
  check('390px: панель примеров не выходит за экран', mobileExamples.left >= 0 && mobileExamples.right <= mobileExamples.width + 1, JSON.stringify(mobileExamples))
  await shot('home-390-winter')

  // Возвращаем тему по умолчанию для следующих сценариев (каждый open всё равно чистит storage).
  await page.click('.theme-toggle').catch(() => {})
}
