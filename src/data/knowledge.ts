import { articles, type GuideArticle } from './articles.ts'
import { models as editorialModels } from './models.ts'
import { localTools, type LocalTool } from './tools.ts'

export type KnowledgeSectionId = 'start' | 'how-ai-works' | 'local' | 'guides' | 'development' | 'glossary'

export interface KnowledgeStep {
  title: string
  text: string
}

export interface KnowledgeLink {
  label: string
  to: string
  description: string
}

export interface KnowledgeSection {
  id: KnowledgeSectionId
  route: string
  title: string
  shortTitle: string
  eyebrow: string
  description: string
  intro: string
  focus: string[]
  steps?: KnowledgeStep[]
  catalogLinks?: KnowledgeLink[]
}

export interface GlossaryLink {
  label: string
  href: string
  external?: boolean
}

export interface GlossaryTerm {
  id: string
  term: string
  definition: string
  example: string
  links: GlossaryLink[]
  sections: KnowledgeSectionId[]
}

export const knowledgeSections: KnowledgeSection[] = [
  {
    id: 'start',
    route: '/learn/start',
    title: 'С чего начать',
    shortTitle: 'С чего начать',
    eyebrow: 'Основы и первая модель',
    description: 'Основы работы с ИИ, выбор первой модели и понятия, без которых сложно читать карточки, тарифы и характеристики.',
    intro: 'Начните с задачи и доступного бюджета, затем проверьте ограничения. Ниже — короткий маршрут, объяснения и прямые переходы к каталогу, рейтингу и методике.',
    focus: ['Основы', 'Выбор первой модели', 'Понятия', 'Тарифы и доступ'],
    steps: [
      { title: 'Сформулируйте задачу', text: 'Текст, код, документы, изображения или локальный запуск? Сначала выберите тип задачи в каталоге.' },
      { title: 'Сравните доступ и стоимость', text: 'Подписка и API за токены устроены по-разному. Проверьте лимиты, квоты и условия в карточке модели.' },
      { title: 'Проверьте ограничения', text: 'Контекст, форматы входа и выхода, требования к памяти и лицензия важнее одного общего балла.' },
      { title: 'Проверьте на своих примерах', text: 'Соберите небольшую подборку реальных задач и сравните качество, время и итоговую стоимость.' },
    ],
    catalogLinks: [
      { label: 'Каталог моделей', to: '/models', description: 'Фильтры по задаче, доступу, локальному запуску и возможностям.' },
      { label: 'Редакционный рейтинг', to: '/models#editorial-models', description: 'Охват, критерии и настраиваемые веса оценок.' },
      { label: 'Методика и источники', to: '/evidence', description: 'Как редакционные оценки отделены от независимых индексов.' },
    ],
  },
  {
    id: 'how-ai-works',
    route: '/learn/how-ai-works',
    title: 'Как устроен ИИ',
    shortTitle: 'Как устроен ИИ',
    eyebrow: 'Архитектуры и измерения',
    description: 'Архитектуры, контекст, токены, квантование и бенчмарки — что именно стоит за числами в карточке модели.',
    intro: 'Характеристики модели измеряют разные вещи. Здесь собраны объяснения, которые помогают не путать размер чекпойнта с качеством, а процент в бенчмарке — с пригодностью для вашей задачи.',
    focus: ['Архитектуры', 'Контекст и токены', 'Квантование', 'Бенчмарки'],
    catalogLinks: [
      { label: 'Модели с контекстом 1M', to: '/models?source=editorial&context=1m', description: 'Редакционный срез: только заявленные в карточках значения.' },
      { label: 'Онлайн-каталог Hugging Face', to: '/models?source=online', description: 'Задачи, даты появления и результаты лидербордов Hub.' },
      { label: 'Доказательства и границы', to: '/evidence', description: 'Независимые индексы, редакционные баллы и оговорки.' },
    ],
  },
  {
    id: 'local',
    route: '/learn/local',
    title: 'Локальный ИИ',
    shortTitle: 'Локальный ИИ',
    eyebrow: 'Оборудование и запуск',
    description: 'Оборудование, форматы весов, установка и оптимизация локального запуска без обещаний запустить флагман на обычном ПК.',
    intro: 'Лицензия отвечает на вопрос «можно ли использовать», размер чекпоинта — «что скачать», а память и runtime — «будет ли это работать». Начните с проверки требований и выберите подходящий инструмент.',
    focus: ['Оборудование', 'Форматы', 'Установка', 'Оптимизация'],
  catalogLinks: [
    { label: 'Модели с открытыми весами', to: '/models?source=editorial&local=2', description: 'Вес доступен, но требования к памяти могут быть серверными.' },
    { label: 'Локальные альтернативы', to: '/models?source=editorial&local=3', description: 'Открытая меньшая модель вместо закрытого флагмана.' },
    { label: 'Локальный калькулятор', to: '/calculator', description: 'Проверьте память, квантование и узкое место до скачивания (оценка dequant-reference, не Magnitude).' },
  ],
  },
  {
    id: 'guides',
    route: '/learn/guides',
    title: 'Практические руководства',
    shortTitle: 'Практические руководства',
    eyebrow: 'Текст, документы, медиа и агенты',
    description: 'Практика по тексту, документам, изображениям, видео, автоматизации и агентам — с проверяемыми шагами и источниками.',
    intro: 'Руководства разбирают конкретные процессы: обработку корпуса документов, нодовые workflow для изображений и видео, навыки и агентские инструменты. Начните с задачи, а не с выбора фреймворка.',
    focus: ['Текст и документы', 'Изображения и видео', 'Автоматизация', 'Агенты'],
    catalogLinks: [
      { label: 'Текст и чат', to: '/models?task=llm', description: 'Языковые модели для работы с текстом и документами.' },
      { label: 'Изображения', to: '/models?task=image', description: 'Генерация и обработка изображений.' },
      { label: 'Видео', to: '/models?task=video', description: 'Генерация видео и видеомодели.' },
      { label: 'Код и агенты', to: '/models?task=code', description: 'Модели и инструменты для агентских сценариев.' },
    ],
  },
  {
    id: 'development',
    route: '/learn/programming',
    title: 'Разработка',
    shortTitle: 'Разработка',
    eyebrow: 'Python, JavaScript, TypeScript, API',
    description: 'Python, JavaScript, TypeScript, API и приложения: от базового языка до подключения моделей и инструментов.',
    intro: 'Сначала выберите язык и среду, затем переходите к API, локальным моделям, инструментам и дообучению. Внешние курсы дополняют редакционные руководства по MCP, оркестраторам и LoRA.',
    focus: ['Python', 'JavaScript', 'TypeScript', 'API', 'Приложения'],
    steps: [
      { title: 'Выберите язык', text: 'Python удобен для данных и моделей, JavaScript и TypeScript — для веб-приложений и интерфейсов.' },
      { title: 'Освойте API', text: 'Проверяйте запросы, ответы, ошибки, лимиты и стоимость на небольшом тестовом наборе.' },
      { title: 'Подключите инструменты', text: 'MCP и оркестраторы добавляют модели доступ к данным и действиям — ограничьте права и добавьте подтверждения.' },
      { title: 'Проверьте и измерьте', text: 'Тестируйте поведение на реальных примерах, сохраняйте версии и не храните секреты в клиентском коде.' },
    ],
    catalogLinks: [
      { label: 'Модели для кода и агентов', to: '/models?task=code', description: 'Редакционный срез и онлайн-каталог по задаче.' },
      { label: 'Ollama', to: '/learn/local#tool-ollama', description: 'Локальный запуск моделей и HTTP API.' },
      { label: 'LM Studio', to: '/learn/local#tool-lm-studio', description: 'Desktop-интерфейс и локальный сервер.' },
    ],
  },
  {
    id: 'glossary',
    route: '/learn/glossary',
    title: 'Словарь',
    shortTitle: 'Словарь',
    eyebrow: 'Термины с примерами',
    description: 'Термины с примерами и ссылками на статьи, инструменты и первоисточники — чтобы технические подписи были понятны.',
    intro: 'Короткие определения не заменяют руководства, но помогают читать карточки моделей, документацию и статьи. Термины связаны с разделами базы знаний и материалами сайта.',
    focus: ['Термины', 'Примеры', 'Ссылки'],
  },
]

export function getKnowledgeSection(id: KnowledgeSectionId | string | undefined) {
  return knowledgeSections.find(section => section.id === id)
}

export const glossaryTerms: GlossaryTerm[] = [
  {
    id: 'agent',
    term: 'Агент',
    definition: 'Модель или система, которая не только отвечает текстом, но и выполняет шаги: выбирает инструмент, читает результат, уточняет план и повторяет цикл до достижения цели.',
    example: 'Агент получает задачу «проверь релиз», открывает репозиторий и тесты, читает ошибку и предлагает исправление, а затем показывает результат человеку.',
    links: [
      { label: 'Оркестраторы ИИ', href: '/learn/articles/ai-orchestrators' },
      { label: 'MCP и инструменты', href: '/learn/articles/mcp-explained' },
      { label: 'Модели для кода и агентов', href: '/models?task=code' },
    ],
    sections: ['guides', 'development'],
  },
  {
    id: 'api-pricing',
    term: 'Цена за токены (API)',
    definition: 'Оплата API обычно считается отдельно за входные и выходные токены и указывается за миллион токенов. Это не то же самое, что фиксированная подписка на чат-интерфейс.',
    example: 'Если модель стоит $1 за 1M входных и $4 за 1M выходных токенов, длинный ответ обойдётся дороже короткого запроса при том же объёме входа.',
    links: [
      { label: 'Как выбрать первую модель', href: '/learn/articles/choose-first-model' },
      { label: 'Модели с API за токены', href: '/models?source=editorial&feature=api' },
      { label: 'Документы и токены', href: '/learn/articles/documents-token-budget' },
    ],
    sections: ['start', 'development'],
  },
  {
    id: 'benchmark',
    term: 'Бенчмарк',
    definition: 'Стандартизированный набор задач или датасет для сравнения моделей. Результат зависит от условий запуска, версии набора, промпта и выбранной метрики.',
    example: 'В онлайн-каталоге Hugging Face видны отдельные лидерборды HLE и SWE-bench Verified; это не универсальный рейтинг всех способностей модели.',
    links: [
      { label: 'Как читать характеристики модели', href: '/learn/articles/model-anatomy-context-benchmarks' },
      { label: 'Методика и доказательства', href: '/evidence' },
      { label: 'Онлайн-каталог', href: '/models?source=online' },
    ],
    sections: ['start', 'how-ai-works'],
  },
  {
    id: 'checkpoint',
    term: 'Чекпойнт',
    definition: 'Сохранённое состояние обученной модели: веса и связанные файлы конфигурации. Один чекпойнт может публиковаться в разных форматах и квантованиях.',
    example: 'Для одной модели могут отдельно лежать оригинальный safetensors-чекпойнт и несколько GGUF-файлов с разной степенью квантования.',
    links: [
      { label: 'Форматы локальных моделей', href: '/learn/articles/local-model-formats' },
      { label: 'Открытые модели, веса и датасеты', href: '/learn/articles/open-models-weights-datasets' },
    ],
    sections: ['local', 'how-ai-works'],
  },
  {
    id: 'context-window',
    term: 'Контекстное окно',
    definition: 'Максимальный объём контекста, который модель может учитывать за один запрос: инструкция, история, документы, промежуточные шаги и будущий ответ.',
    example: 'Если в карточке заявлен контекст 1M токенов, это не значит, что весь объём бесплатен и одинаково точен: стоимость, задержка и качество зависят от задачи.',
    links: [
      { label: 'Контекст, токены и бенчмарки', href: '/learn/articles/model-anatomy-context-benchmarks' },
      { label: 'Документы и токены', href: '/learn/articles/documents-token-budget' },
      { label: 'Модели с заявленным контекстом 1M', href: '/models?source=editorial&context=1m' },
    ],
    sections: ['start', 'how-ai-works'],
  },
  {
    id: 'embeddings',
    term: 'Эмбеддинги',
    definition: 'Векторные представления текста, изображений или других объектов. Близкие по смыслу объекты оказываются рядом в векторном пространстве, что помогает в поиске и кластеризации.',
    example: 'Индекс эмбеддингов находит фрагменты документа, близкие к вопросу пользователя, а затем языковая модель отвечает по найденным фрагментам.',
    links: [
      { label: 'Документы и токены', href: '/learn/articles/documents-token-budget' },
      { label: 'Модели для эмбеддингов', href: '/models?task=embeddings' },
    ],
    sections: ['guides', 'development', 'how-ai-works'],
  },
  {
    id: 'fine-tuning',
    term: 'Дообучение (fine-tuning)',
    definition: 'Дополнительное обучение модели на своих примерах, чтобы изменить формат, стиль или поведение. Требует данных, вычислений и отдельной проверки качества.',
    example: 'Компания дообучает модель на внутренних шаблонах отчётов, но сначала проверяет, что промпт и поиск по документам не решают задачу проще.',
    links: [
      { label: 'LoRA и QLoRA', href: '/learn/articles/lora-fine-tuning' },
      { label: 'Открытые модели и датасеты', href: '/learn/articles/open-models-weights-datasets' },
    ],
    sections: ['development', 'local'],
  },
  {
    id: 'gguf',
    term: 'GGUF',
    definition: 'Формат контейнера для весов и метаданных моделей, распространённый в экосистеме llama.cpp. В одном файле или наборе файлов хранятся тензоры, параметры архитектуры и данные токенизатора.',
    example: 'Для локального чата через llama.cpp или совместимый интерфейс выбирают GGUF-файл подходящего размера и квантования.',
    links: [
      { label: 'Форматы локальных моделей', href: '/learn/articles/local-model-formats' },
      { label: 'llama.cpp', href: '/learn/local#tool-llama-cpp' },
      { label: 'Спецификация GGUF', href: 'https://github.com/ggml-org/ggml/blob/master/docs/gguf.md', external: true },
    ],
    sections: ['local'],
  },
  {
    id: 'inference',
    term: 'Инференс (вывод)',
    definition: 'Режим работы обученной модели: она получает вход и генерирует ответ без изменения весов. Скорость и память инференса зависят от модели, квантования, контекста и runtime.',
    example: 'Запуск GGUF-модели в llama.cpp — это локальный инференс; обучение адаптера LoRA — уже другой процесс.',
    links: [
      { label: 'Форматы локальных моделей', href: '/learn/articles/local-model-formats' },
      { label: 'Открытые модели, веса и датасеты', href: '/learn/articles/open-models-weights-datasets' },
      { label: 'llama.cpp', href: '/learn/local#tool-llama-cpp' },
    ],
    sections: ['local', 'how-ai-works'],
  },
  {
    id: 'kv-cache',
    term: 'KV-кэш',
    definition: 'Кэш промежуточных представлений внимания для уже обработанных токенов. Он ускоряет генерацию, но занимает память, которая растёт с длиной контекста и размером модели.',
    example: 'Увеличение контекста с 8K до 128K токенов может заметно повысить расход памяти даже при том же размере файла весов.',
    links: [
      { label: 'Контекст, токены и бенчмарки', href: '/learn/articles/model-anatomy-context-benchmarks' },
      { label: 'Форматы локальных моделей', href: '/learn/articles/local-model-formats' },
      { label: 'Локальный ИИ', href: '/learn/local' },
      { label: 'Локальный калькулятор', href: '/calculator' },
    ],
    sections: ['how-ai-works', 'local'],
  },
  {
    id: 'lora',
    term: 'LoRA',
    definition: 'Метод параметрически эффективного дообучения: к части весов добавляются небольшие низкоранговые адаптеры, а базовая модель остаётся неизменной.',
    example: 'Адаптер LoRA можно хранить отдельно от базовой модели и подключать в совместимом runtime, если архитектура и версия базы совпадают.',
    links: [
      { label: 'LoRA и QLoRA', href: '/learn/articles/lora-fine-tuning' },
      { label: 'Unsloth', href: '/learn/local#tool-unsloth' },
      { label: 'Исходная статья LoRA', href: 'https://arxiv.org/abs/2106.09685', external: true },
    ],
    sections: ['development', 'local'],
  },
  {
    id: 'mcp',
    term: 'MCP',
    definition: 'Model Context Protocol — открытый протокол, через который приложение подключает модель к внешним инструментам, ресурсам и шаблонам промптов.',
    example: 'MCP-сервер может предоставлять поиск по базе знаний или чтение файлов в ограниченной папке; перед подключением проверяют права и код сервера.',
    links: [
      { label: 'Что такое MCP', href: '/learn/articles/mcp-explained' },
      { label: 'Документация MCP', href: 'https://modelcontextprotocol.io/docs/getting-started/intro', external: true },
      { label: 'Навыки ИИ', href: '/learn/articles/ai-skills' },
    ],
    sections: ['guides', 'development'],
  },
  {
    id: 'moe',
    term: 'MoE (Mixture of Experts)',
    definition: 'Архитектура, в которой на каждом шаге активируется только часть параметров модели. Поэтому общее число параметров и число активных параметров могут сильно различаться.',
    example: 'В названиях вроде «35B-A3B» часть после A обычно указывает на активные параметры; проверяйте точное значение в карточке конкретной модели.',
    links: [
      { label: 'Контекст, токены и бенчмарки', href: '/learn/articles/model-anatomy-context-benchmarks' },
      { label: 'Mixture of Experts Explained', href: 'https://huggingface.co/blog/moe', external: true },
    ],
    sections: ['how-ai-works'],
  },
  {
    id: 'open-weights',
    term: 'Открытые веса (open weights)',
    definition: 'Веса модели доступны для скачивания, но условия использования определяются лицензией. Это не обязательно то же самое, что открытый исходный код со всеми правами.',
    example: 'Модель может разрешать коммерческое использование с условиями атрибуции и отдельными ограничениями для очень крупных сервисов.',
    links: [
      { label: 'Открытые модели, веса и датасеты', href: '/learn/articles/open-models-weights-datasets' },
      { label: 'Как выбрать первую модель', href: '/learn/articles/choose-first-model' },
      { label: 'Модели с открытыми весами', href: '/models?source=editorial&local=2' },
    ],
    sections: ['start', 'local'],
  },
  {
    id: 'orchestrator',
    term: 'Оркестратор',
    definition: 'Компонент или фреймворк, который управляет последовательностью шагов ИИ-процесса: выбирает ветку, передаёт данные, вызывает инструменты, повторяет операции и останавливается по правилам.',
    example: 'Оркестратор сначала запускает поиск по документам, затем генерацию ответа, потом проверку цитат и только после этого показывает результат.',
    links: [
      { label: 'Оркестраторы ИИ', href: '/learn/articles/ai-orchestrators' },
      { label: 'MCP и инструменты', href: '/learn/articles/mcp-explained' },
      { label: 'Langflow', href: '/learn/local#tool-langflow' },
    ],
    sections: ['guides', 'development'],
  },
  {
    id: 'prompt',
    term: 'Промпт',
    definition: 'Текст инструкции и входных данных, который получает модель. В промпт могут входить роль, ограничения, примеры, фрагменты документов и требуемый формат ответа.',
    example: 'Вместо «сделай хорошо» полезно указать результат, критерии проверки и запрет добавлять факты, которых нет в источнике.',
    links: [
      { label: 'Навыки ИИ', href: '/learn/articles/ai-skills' },
      { label: 'Документы и токены', href: '/learn/articles/documents-token-budget' },
      { label: 'Режим Thinking', href: '/learn/articles/thinking-mode' },
    ],
    sections: ['start', 'guides'],
  },
  {
    id: 'qlora',
    term: 'QLoRA',
    definition: 'Вариант LoRA, при котором базовая модель загружается в квантованном виде, а обучаемые адаптеры добавляются поверх неё. Снижает требования к памяти при дообучении.',
    example: 'QLoRA позволяет тренировать адаптер к большей модели на одной видеокарте, но качество и совместимость всё равно требуют проверки.',
    links: [
      { label: 'LoRA и QLoRA', href: '/learn/articles/lora-fine-tuning' },
      { label: 'QLoRA: исходная статья', href: 'https://arxiv.org/abs/2305.14314', external: true },
    ],
    sections: ['development', 'local'],
  },
  {
    id: 'quantization',
    term: 'Квантование',
    definition: 'Уменьшение разрядности чисел, которыми представлены веса или вычисления. Сокращает память и может ускорить запуск, но способно повлиять на качество и совместимость.',
    example: 'Квантование Q4_K_M в GGUF уменьшает размер файла по сравнению с F16, но итоговое потребление памяти всё равно включает KV-кэш и накладные расходы runtime.',
    links: [
      { label: 'Контекст, токены и бенчмарки', href: '/learn/articles/model-anatomy-context-benchmarks' },
      { label: 'Форматы локальных моделей', href: '/learn/articles/local-model-formats' },
      { label: 'Открытые модели и веса', href: '/learn/articles/open-models-weights-datasets' },
      { label: 'Локальный калькулятор', href: '/calculator' },
    ],
    sections: ['start', 'how-ai-works', 'local'],
  },
  {
    id: 'reasoning',
    term: 'Режим рассуждения (Thinking)',
    definition: 'Режим, в котором модель тратит дополнительный вычислительный бюджет на промежуточные шаги перед ответом. Он может помочь в многошаговых задачах, но не гарантирует истинность.',
    example: 'Для простого перевода дополнительный бюджет обычно не нужен, а для разбора договора по критериям и самопроверки может быть полезен.',
    links: [
      { label: 'Режим Thinking', href: '/learn/articles/thinking-mode' },
      { label: 'Контекст, токены и бенчмарки', href: '/learn/articles/model-anatomy-context-benchmarks' },
    ],
    sections: ['how-ai-works'],
  },
  {
    id: 'retrieval',
    term: 'Поиск по документам (retrieval / RAG)',
    definition: 'Подход, при котором модель получает не весь корпус, а несколько найденных релевантных фрагментов. Снижает расход токенов и позволяет ссылаться на источники.',
    example: 'Вопрос пользователя превращается в поисковый запрос, находятся 5–12 фрагментов с метаданными, а ответ формируется только по ним и сопровождается цитатами.',
    links: [
      { label: 'Документы и токены', href: '/learn/articles/documents-token-budget' },
      { label: 'Эмбеддинги', href: '/learn/glossary#term-embeddings' },
      { label: 'OpenAI: file search', href: 'https://platform.openai.com/docs/guides/tools-file-search', external: true },
    ],
    sections: ['guides', 'development'],
  },
  {
    id: 'safetensors',
    term: 'Safetensors',
    definition: 'Формат хранения тензоров с явными метаданными и смещениями. Позволяет читать веса без исполнения произвольного кода при десериализации, в отличие от pickle-контейнеров.',
    example: 'Чекпойнт Transformers обычно поставляется как набор safetensors-файлов вместе с config.json и файлами токенизатора.',
    links: [
      { label: 'Форматы локальных моделей', href: '/learn/articles/local-model-formats' },
      { label: 'Документация Safetensors', href: 'https://huggingface.co/docs/safetensors/index', external: true },
    ],
    sections: ['local'],
  },
  {
    id: 'skill',
    term: 'Навык (Agent Skill)',
    definition: 'Пакет инструкций, примеров и ресурсов для повторяемого класса задач. Навык не меняет веса модели: приложение подключает его к контексту или даёт агенту во время работы.',
    example: 'Навык «разбор лекции» может требовать конспект, глоссарий, вопросы для самопроверки и список неясных мест.',
    links: [
      { label: 'Что такое навыки в ИИ', href: '/learn/articles/ai-skills' },
      { label: 'MCP и инструменты', href: '/learn/articles/mcp-explained' },
    ],
    sections: ['guides', 'start'],
  },
  {
    id: 'token',
    term: 'Токен',
    definition: 'Единица текста, которой оперирует модель: часть слова, слово или знак препинания в зависимости от токенизатора. Токенами измеряют контекст, лимиты и стоимость API.',
    example: 'Один и тот же текст на разных языках и у разных моделей может разбиваться на разное число токенов.',
    links: [
      { label: 'Документы и токены', href: '/learn/articles/documents-token-budget' },
      { label: 'Контекст, токены и бенчмарки', href: '/learn/articles/model-anatomy-context-benchmarks' },
      { label: 'Цена за токены', href: '/learn/glossary#term-api-pricing' },
    ],
    sections: ['start', 'how-ai-works', 'development'],
  },
  {
    id: 'tool-calling',
    term: 'Вызов инструментов (tool calling)',
    definition: 'Механизм, при котором модель формирует структурированный запрос к внешней функции или сервису, получает результат и использует его в следующем шаге.',
    example: 'Модель вызывает калькулятор для точной суммы или поиск по базе знаний, а затем объясняет результат пользователю.',
    links: [
      { label: 'MCP и инструменты', href: '/learn/articles/mcp-explained' },
      { label: 'Оркестраторы ИИ', href: '/learn/articles/ai-orchestrators' },
      { label: 'Документация MCP', href: 'https://modelcontextprotocol.io/docs/getting-started/intro', external: true },
    ],
    sections: ['guides', 'development'],
  },
  {
    id: 'transformer',
    term: 'Трансформер',
    definition: 'Архитектура нейросети на основе механизма внимания. Она лежит в основе большинства современных языковых и мультимодальных моделей и позволяет обрабатывать последовательности параллельно.',
    example: 'Токены входа превращаются в представления, несколько слоёв внимания и прямой связи обновляют их, а модель предсказывает следующий токен или выходной формат.',
    links: [
      { label: 'Контекст, токены и бенчмарки', href: '/learn/articles/model-anatomy-context-benchmarks' },
      { label: 'Attention Is All You Need', href: 'https://arxiv.org/abs/1706.03762', external: true },
      { label: 'Открытые модели и веса', href: '/learn/articles/open-models-weights-datasets' },
    ],
    sections: ['how-ai-works', 'start'],
  },
  {
    id: 'vram',
    term: 'VRAM (видеопамять)',
    definition: 'Память видеокарты. Для локального запуска в неё должны поместиться веса, KV-кэш и накладные расходы runtime, если модель не выгружается частично в системную память.',
    example: 'Размер файла модели — только нижняя граница: при длинном контексте и большом батче фактическое потребление VRAM заметно выше.',
    links: [
      { label: 'Форматы локальных моделей', href: '/learn/articles/local-model-formats' },
      { label: 'Как выбрать первую модель', href: '/learn/articles/choose-first-model' },
      { label: 'Локальный ИИ', href: '/learn/local' },
      { label: 'Локальный калькулятор', href: '/calculator' },
    ],
    sections: ['local', 'how-ai-works'],
  },
]

export interface ArticleKnowledge {
  primary: KnowledgeSectionId
  sections: KnowledgeSectionId[]
  topics: string[]
  tools: string[]
  models: string[]
  terms: string[]
  related: string[]
}

/**
 * Связи материалов с разделами базы знаний. Сам текст статей остаётся
 * единственным источником в articles.ts; здесь только рубрикация и ссылки.
 */
export const articleKnowledge: Record<string, ArticleKnowledge> = {
  'choose-first-model': {
    primary: 'start',
    sections: ['start', 'guides'],
    topics: ['Выбор модели', 'Стоимость', 'Ограничения'],
    tools: ['lm-studio', 'ollama'],
    models: ['openai-astra', 'deepseek-v41', 'qwen4-max'],
    terms: ['api-pricing', 'context-window', 'open-weights', 'benchmark'],
    related: ['thinking-mode', 'model-anatomy-context-benchmarks', 'local-model-formats'],
  },
  'thinking-mode': {
    primary: 'start',
    sections: ['start', 'how-ai-works', 'guides'],
    topics: ['Рассуждение', 'Стоимость', 'Промпты'],
    tools: [],
    models: ['openai-astra', 'anthropic-fable', 'deepseek-v41'],
    terms: ['reasoning', 'api-pricing', 'prompt', 'token'],
    related: ['choose-first-model', 'model-anatomy-context-benchmarks', 'documents-token-budget'],
  },
  'model-anatomy-context-benchmarks': {
    primary: 'how-ai-works',
    sections: ['how-ai-works', 'start'],
    topics: ['Архитектуры', 'Контекст', 'Токены', 'Бенчмарки'],
    tools: [],
    models: ['openai-astra', 'anthropic-fable', 'deepseek-v41'],
    terms: ['transformer', 'context-window', 'token', 'kv-cache', 'benchmark', 'moe', 'quantization'],
    related: ['thinking-mode', 'documents-token-budget', 'local-model-formats', 'choose-first-model'],
  },
  'local-model-formats': {
    primary: 'local',
    sections: ['local', 'how-ai-works'],
    topics: ['Форматы', 'Квантование', 'Память'],
    tools: ['llama-cpp', 'lm-studio', 'ollama', 'comfyui'],
    models: [],
    terms: ['gguf', 'safetensors', 'quantization', 'kv-cache', 'vram', 'inference', 'checkpoint'],
    related: ['open-models-weights-datasets', 'lora-fine-tuning', 'model-anatomy-context-benchmarks'],
  },
  'open-models-weights-datasets': {
    primary: 'local',
    sections: ['local', 'start'],
    topics: ['Лицензии', 'Веса', 'Датасеты'],
    tools: ['ollama', 'lm-studio'],
    models: ['deepseek-v41', 'qwen4-max'],
    terms: ['open-weights', 'safetensors', 'gguf', 'checkpoint', 'fine-tuning'],
    related: ['local-model-formats', 'lora-fine-tuning', 'choose-first-model'],
  },
  'lora-fine-tuning': {
    primary: 'development',
    sections: ['development', 'local'],
    topics: ['Дообучение', 'Данные', 'Оценка'],
    tools: ['unsloth'],
    models: [],
    terms: ['lora', 'qlora', 'fine-tuning', 'open-weights'],
    related: ['open-models-weights-datasets', 'local-model-formats', 'ai-skills'],
  },
  'documents-token-budget': {
    primary: 'guides',
    sections: ['guides', 'how-ai-works', 'development'],
    topics: ['Документы', 'Токены', 'RAG', 'Стоимость'],
    tools: ['langflow'],
    models: ['openai-astra', 'google-neon'],
    terms: ['token', 'retrieval', 'embeddings', 'context-window', 'api-pricing'],
    related: ['model-anatomy-context-benchmarks', 'ai-orchestrators', 'choose-first-model'],
  },
  'comfyui-node-workflows': {
    primary: 'guides',
    sections: ['guides'],
    topics: ['Изображения', 'Видео', 'Workflow'],
    tools: ['comfyui'],
    models: ['xai-grok'],
    terms: ['inference', 'quantization', 'vram'],
    related: ['local-model-formats', 'mcp-explained'],
  },
  'ai-skills': {
    primary: 'guides',
    sections: ['guides', 'start', 'development'],
    topics: ['Агенты', 'Промпты', 'Безопасность'],
    tools: ['open-webui', 'langflow'],
    models: ['anthropic-fable', 'openai-astra'],
    terms: ['skill', 'prompt', 'mcp', 'tool-calling'],
    related: ['mcp-explained', 'ai-orchestrators', 'choose-first-model'],
  },
  'mcp-explained': {
    primary: 'development',
    sections: ['development', 'guides'],
    topics: ['Агенты', 'Инструменты', 'API', 'Безопасность'],
    tools: ['ollama', 'open-webui'],
    models: ['anthropic-fable', 'openai-astra', 'deepseek-v41'],
    terms: ['mcp', 'tool-calling', 'agent', 'api-pricing'],
    related: ['ai-skills', 'ai-orchestrators', 'choose-first-model'],
  },
  'ai-orchestrators': {
    primary: 'guides',
    sections: ['guides', 'development'],
    topics: ['Агенты', 'Автоматизация', 'Оркестрация'],
    tools: ['langflow', 'ollama'],
    models: ['openai-astra', 'deepseek-v41'],
    terms: ['orchestrator', 'agent', 'mcp', 'tool-calling', 'retrieval'],
    related: ['mcp-explained', 'ai-skills', 'documents-token-budget'],
  },
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)]
}

export function getArticleKnowledge(slug: string): ArticleKnowledge | undefined {
  return articleKnowledge[slug]
}

export function getSectionArticles(sectionId: KnowledgeSectionId): GuideArticle[] {
  return articles.filter(article => getArticleKnowledge(article.slug)?.sections.includes(sectionId))
}

export function getSectionTopics(sectionId: KnowledgeSectionId): string[] {
  return unique(getSectionArticles(sectionId).flatMap(article => getArticleKnowledge(article.slug)?.topics ?? []))
}

export function getSectionTerms(sectionId: KnowledgeSectionId): GlossaryTerm[] {
  return glossaryTerms.filter(term => term.sections.includes(sectionId))
}

export function getArticleSections(slug: string): KnowledgeSection[] {
  const relation = getArticleKnowledge(slug)
  if (!relation) return []
  return relation.sections
    .map(sectionId => knowledgeSections.find(section => section.id === sectionId))
    .filter((section): section is KnowledgeSection => Boolean(section))
}

export function getRelatedArticles(slug: string, limit = 2): GuideArticle[] {
  const relation = getArticleKnowledge(slug)
  if (!relation) return []
  const explicit = relation.related
    .filter(relatedSlug => relatedSlug !== slug)
    .map(relatedSlug => articles.find(article => article.slug === relatedSlug))
    .filter((article): article is GuideArticle => Boolean(article))
  if (explicit.length >= limit) return explicit.slice(0, limit)
  const shared = articles
    .filter(article => article.slug !== slug && !explicit.some(item => item.slug === article.slug))
    .map(article => {
      const other = getArticleKnowledge(article.slug)
      const overlap = other ? other.sections.filter(section => relation.sections.includes(section)).length : 0
      return { article, overlap }
    })
    .filter(item => item.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap)
    .map(item => item.article)
  return [...explicit, ...shared].slice(0, limit)
}

export function getArticleTerms(slug: string): GlossaryTerm[] {
  const relation = getArticleKnowledge(slug)
  if (!relation) return []
  return relation.terms
    .map(termId => glossaryTerms.find(term => term.id === termId))
    .filter((term): term is GlossaryTerm => Boolean(term))
}

export function getArticleTools(slug: string): LocalTool[] {
  const relation = getArticleKnowledge(slug)
  if (!relation) return []
  return relation.tools
    .map(toolId => localTools.find(tool => tool.id === toolId))
    .filter((tool): tool is LocalTool => Boolean(tool))
}

export function getArticleModels(slug: string): { id: string; name: string; company: string }[] {
  const relation = getArticleKnowledge(slug)
  if (!relation) return []
  return relation.models
    .map(modelId => editorialModels.find(model => model.id === modelId))
    .filter((model): model is (typeof editorialModels)[number] => Boolean(model))
    .map(model => ({ id: model.id, name: model.name, company: model.company }))
}

export function getPopulatedSections(): KnowledgeSection[] {
  return knowledgeSections.filter(section => section.id === 'glossary' ? glossaryTerms.length > 0 : getSectionArticles(section.id).length > 0)
}

export function getSectionMaterialCount(sectionId: KnowledgeSectionId): number {
  return sectionId === 'glossary' ? glossaryTerms.length : getSectionArticles(sectionId).length
}

export function getSectionById(id: string | undefined): KnowledgeSection | undefined {
  return knowledgeSections.find(section => section.id === id)
}
