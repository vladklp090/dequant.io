export type ScoreKey = 'intelligence' | 'documents' | 'agents' | 'gameDev' | 'multimodal' | 'value' | 'openness'
export type AccessType = 'subscription' | 'free-api' | 'regional'
export type EvidenceLevel = 'high' | 'medium' | 'limited'

export interface SourceLink {
  label: string
  url: string
}

export interface AIModel {
  id: string
  company: string
  name: string
  shortName: string
  access: AccessType
  accessLabel: string
  plan: string
  price: string
  monthlyPrice: number | null
  context: string
  fileLimit: string
  quota: string
  api: { input: number; output: number; note?: string } | null
  aa: number | null
  scores: Record<ScoreKey, number>
  modalities: {
    imageIn: number
    videoIn: number
    audioIn: number
    files: number
    imageOut: number
    videoOut: number
    worldOut: number
  }
  localTier: 0 | 1 | 2 | 3
  localLabel: string
  localDetail: string
  engines: { unreal: number; unity: number; godot: number }
  evidence: EvidenceLevel
  bestFor: string
  verdict: string
  strengths: string[]
  limitations: string[]
  sources: SourceLink[]
}

export const scoreMeta: { key: ScoreKey; label: string; short: string; description: string }[] = [
  { key: 'intelligence', label: 'Интеллект и рассуждение', short: 'Интеллект', description: 'Сложные рассуждения, независимые замеры и качество ответов.' },
  { key: 'documents', label: 'Документы и исследование', short: 'Документы', description: 'PDF, OCR, таблицы, длинный контекст, поиск и работа с источниками.' },
  { key: 'agents', label: 'Агентская работа', short: 'Агенты', description: 'Терминал, браузер, репозиторий, MCP и устойчивость длинных задач.' },
  { key: 'gameDev', label: 'Unreal / Unity / Godot', short: 'Игры', description: 'Полный цикл: код, сцена, запуск, ошибки, визуальная проверка и тест.' },
  { key: 'multimodal', label: 'Мультимодальность', short: 'Медиа', description: 'Входные и выходные форматы с учётом экосистемы продукта.' },
  { key: 'value', label: 'Цена и прозрачность', short: 'Ценность', description: 'Стоимость доступа и API, понятность квот, отсутствие скрытых допущений.' },
  { key: 'openness', label: 'Открытость и deployment', short: 'Открытость', description: 'Реально доступные веса, лицензия и практический self-host путь.' },
]

export const defaultWeights: Record<ScoreKey, number> = {
  intelligence: 30,
  documents: 15,
  agents: 25,
  gameDev: 15,
  multimodal: 5,
  value: 5,
  openness: 5,
}

export const models: AIModel[] = [
  {
    id: 'openai-astra', company: 'OpenAI', name: 'GPT-6.2 Astra', shortName: 'Astra', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'ChatGPT Plus / Pro + Codex', price: 'от $20/мес.', monthlyPrice: 20,
    context: 'Не сведён к одному числу', fileLimit: 'Зависит от продукта и типа файла',
    quota: 'Codex Plus: ориентировочно 6–50 локальных сообщений Astra за 5 часов; возможны недельные ограничения. Это не гарантированная квота.',
    api: { input: 8, output: 40 }, aa: 62,
    scores: { intelligence: 9.5, documents: 9.2, agents: 9.6, gameDev: 9.1, multimodal: 9.7, value: 6.5, openness: 0 },
    modalities: { imageIn: 2, videoIn: 2, audioIn: 2, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 0, localLabel: 'Закрытые веса', localDetail: 'Только облачные продукты и API. Локального чекпоинта Astra нет.',
    engines: { unreal: 9.3, unity: 9.2, godot: 9.0 }, evidence: 'high',
    bestFor: 'Универсальный агент и Codex',
    verdict: 'Сильный общий выбор для тех, кто хочет один инструмент для документов, кода, медиа и автоматизации. Главная цена — дорогой frontier API и сложная система лимитов.',
    strengths: ['Codex и зрелый agent workflow', 'Широкая продуктовая мультимодальность', 'Сильная отладка и итеративная разработка'],
    limitations: ['Pro-линейка $100/$200/$500 легко смешивается с Plus', 'Подписка не включает безлимитный API', 'Нет открытых весов'],
    sources: [
      { label: 'OpenAI: модели в ChatGPT', url: 'https://help.openai.com/en/articles/20001354-gpt-6-and-other-models-in-chatgpt' },
      { label: 'OpenAI: Pro tiers', url: 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers' },
      { label: 'OpenAI: Codex pricing', url: 'https://developers.openai.com/codex/pricing' },
    ],
  },
  {
    id: 'google-neon', company: 'Google', name: 'Gemini 4 Neon', shortName: 'Neon', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'Google AI Pro / Ultra', price: 'от $19,99/мес.', monthlyPrice: 19.99,
    context: '1M токенов в Pro', fileLimit: 'Зависит от Gemini / Workspace',
    quota: 'Compute-based лимиты: обновление каждые 5 часов до недельного cap. Точное число prompts не публикуется.',
    api: { input: 3, output: 15 }, aa: 62,
    scores: { intelligence: 9.4, documents: 9.7, agents: 9.2, gameDev: 8.9, multimodal: 10, value: 8.0, openness: 0 },
    modalities: { imageIn: 2, videoIn: 2, audioIn: 2, files: 2, imageOut: 1, videoOut: 1, worldOut: 1 },
    localTier: 0, localLabel: 'Закрытые веса', localDetail: 'Neon и Carbon облачные. Genie и медиамодели — отдельные продукты, а не локальный вес Gemini.',
    engines: { unreal: 9.0, unity: 9.1, godot: 8.8 }, evidence: 'high',
    bestFor: 'Видео, документы и Google Workspace',
    verdict: 'Лучший кандидат для мультимодального исследования и длинных документов. Важно не приписывать Neon все возможности Carbon, Genie и Nano Banana без учёта тарифа.',
    strengths: ['Видео и длинный контекст', 'Workspace и Antigravity', 'Богатая медиаэкосистема'],
    limitations: ['Ultra имеет уровни $99,99 и $199,99', 'Carbon остаётся преимуществом Ultra', '3D/world output — отдельный plan-specific продукт'],
    sources: [
      { label: 'Google: подписки', url: 'https://gemini.google/subscriptions/' },
      { label: 'Google: Gemini 4 Neon', url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/' },
      { label: 'Google: Nano Banana 3', url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/' },
    ],
  },
  {
    id: 'anthropic-fable', company: 'Anthropic', name: 'Claude Fable 5.2', shortName: 'Fable', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'Claude Pro / Max / Ultra', price: 'от $20/мес.', monthlyPrice: 20,
    context: '1M вход • 128K выход', fileLimit: 'Зависит от Claude / Claude Code',
    quota: 'Pro использует usage credits; Max/Ultra включают Fable с отдельным недельным ограничением. Max — 5× Pro, Ultra — 10× weekly.',
    api: { input: 8, output: 40, note: 'Fast mode: $16/$80' }, aa: 65,
    scores: { intelligence: 9.8, documents: 9.2, agents: 9.8, gameDev: 9.7, multimodal: 7.8, value: 5.5, openness: 0 },
    modalities: { imageIn: 2, videoIn: 0, audioIn: 0, files: 2, imageOut: 0, videoOut: 0, worldOut: 0 },
    localTier: 0, localLabel: 'Закрытые веса', localDetail: 'Модель доступна только в облаке. Opus 5.5 часто рациональнее как ежедневный вариант.',
    engines: { unreal: 9.8, unity: 9.7, godot: 9.6 }, evidence: 'high',
    bestFor: 'Сложный код и длинные технические задачи',
    verdict: 'Лидер редакционной оценки для требовательной инженерной работы. Особенно силён там, где агент должен долго держать контекст, читать ошибки и доводить проект до проверки.',
    strengths: ['Длинные технические задачи', 'Claude Code и MCP', 'Сильный визуально-кодовый цикл для 3D и игр'],
    limitations: ['Дорогой API и высокая стоимость решённой задачи', 'Только текстовый выход', 'На Pro доступ через credits'],
    sources: [
      { label: 'Anthropic: Fable', url: 'https://www.anthropic.com/claude/fable' },
      { label: 'Anthropic: Fable 5.2 overview', url: 'https://platform.claude.com/docs/en/models/fable-5-2/overview' },
      { label: 'Anthropic: тарифы', url: 'https://claude.com/pricing' },
    ],
  },
  {
    id: 'xai-grok', company: 'xAI', name: 'Grok 4.7', shortName: 'Grok', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'X Plus / Premium / Super / Ultra', price: 'от $8/мес.', monthlyPrice: 8,
    context: '500K токенов', fileLimit: 'Зависит от X / Grok / Cursor',
    quota: 'Grok, Cursor/Grok Build и X используют общий weekly pool. Premium 4× Plus, Super 15×, Ultra 50×.',
    api: { input: 2, output: 6 }, aa: 59,
    scores: { intelligence: 8.9, documents: 7.8, agents: 8.7, gameDev: 8.2, multimodal: 8.8, value: 8.5, openness: 0 },
    modalities: { imageIn: 2, videoIn: 0, audioIn: 0, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 0, localLabel: 'Закрытые веса', localDetail: 'Открытого чекпоинта Grok 4.7 нет.',
    engines: { unreal: 8.5, unity: 8.4, godot: 8.3 }, evidence: 'high',
    bestFor: 'Быстрый доступ и X-экосистема',
    verdict: 'Конкурентное сочетание цены API, контекста и agent coding. Недельный общий пул требует внимательности: разные продукты расходуют один ресурс.',
    strengths: ['$2/$6 за 1M API tokens', 'Grok Build и Cursor', 'Генерация медиа на уровне продукта'],
    limitations: ['Общий weekly pool между продуктами', 'Модель возвращает текст', 'Knowledge cutoff: май 2026'],
    sources: [
      { label: 'xAI: X Subscription', url: 'https://x.ai/news/x-subscription' },
      { label: 'xAI: Grok 4.7', url: 'https://docs.x.ai/developers/grok-4-7' },
      { label: 'xAI: тарифы', url: 'https://x.ai/pricing' },
    ],
  },
  {
    id: 'kimi-k31', company: 'Moonshot AI', name: 'Kimi K3.1 Pro', shortName: 'Kimi', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'Kimi Plus / Pro / Max / Ultra', price: 'от $19/мес.', monthlyPrice: 19,
    context: '1M токенов', fileLimit: 'Зависит от Kimi / Kimi Code',
    quota: 'Plus включает Kimi Code и K3.1 Pro; Pro открывает 1M context в Code и Highspeed. Квоты зависят от уровня.',
    api: { input: 2, output: 10, note: 'Cached input $0,20; Highspeed $4/$20' }, aa: 55,
    scores: { intelligence: 8.7, documents: 9.0, agents: 9.1, gameDev: 8.7, multimodal: 8.8, value: 8.2, openness: 3 },
    modalities: { imageIn: 2, videoIn: 2, audioIn: 0, files: 2, imageOut: 0, videoOut: 0, worldOut: 0 },
    localTier: 2, localLabel: 'Веса есть • сервер', localDetail: 'Веса опубликованы 4 ноября: около 1,56 ТБ MXFP4. Это серверный кластер, не обычный ПК.',
    engines: { unreal: 8.9, unity: 8.9, godot: 8.8 }, evidence: 'high',
    bestFor: 'Kimi Code и длинный контекст',
    verdict: 'Сильный стек для агентского программирования и исследования. Открытые веса важны для инфраструктуры, но не превращают флагман в домашнюю модель.',
    strengths: ['1M context и Kimi Code', 'Опубликованные веса', 'Видео на уровне официального продукта'],
    limitations: ['Продуктовый video input не равен возможностям checkpoint', 'Около 1,56 ТБ весов', 'Modified MIT с условиями для очень крупных сервисов'],
    sources: [
      { label: 'Kimi: K3.1 Pro pricing', url: 'https://www.kimi.ai/resources/kimi-k3-1-pro-pricing' },
      { label: 'Kimi Code', url: 'https://www.kimi.com/code/en' },
      { label: 'Hugging Face: веса', url: 'https://huggingface.co/moonshotai/Kimi-K3.1-Pro' },
    ],
  },
  {
    id: 'deepseek-v41', company: 'DeepSeek', name: 'DeepSeek V4.1 Flash 1017', shortName: 'DeepSeek', access: 'free-api',
    accessLabel: 'Бесплатный чат + API', plan: 'Без классической подписки', price: '$0 чат • API отдельно', monthlyPrice: 0,
    context: '1M токенов', fileLimit: 'Зависит от интерфейса',
    quota: 'Персональной классической подписки нет. API тарифицируется отдельно; peak и off-peak цены различаются.',
    api: { input: 0.3, output: 1.2, note: 'Peak; off-peak вдвое дешевле' }, aa: 56,
    scores: { intelligence: 8.6, documents: 8.2, agents: 8.6, gameDev: 8.3, multimodal: 7.2, value: 9.8, openness: 4 },
    modalities: { imageIn: 2, videoIn: 0, audioIn: 0, files: 2, imageOut: 0, videoOut: 0, worldOut: 0 },
    localTier: 2, localLabel: 'MIT • большая станция', localDetail: 'Checkpoint около 510,3 ГБ. 128 ГБ — предельный экстремальный квант; 256 ГБ практичнее. RTX 5090 32 ГБ недостаточна.',
    engines: { unreal: 8.4, unity: 8.5, godot: 8.5 }, evidence: 'high',
    bestFor: 'Дешёвый API и открытая инфраструктура',
    verdict: 'Один из лучших вариантов по цене API и лицензии. Но «MIT» описывает право использовать веса, а не способность обычного компьютера их запустить.',
    strengths: ['Очень низкая цена API', 'MIT open weights', '1M context'],
    limitations: ['Нет привычной персональной подписки', 'Сотни гигабайт памяти для флагмана', 'Нет прямого медиавыхода'],
    sources: [
      { label: 'DeepSeek: обновления', url: 'https://api-docs.deepseek.com/updates/' },
      { label: 'DeepSeek: API pricing', url: 'https://api-docs.deepseek.com/quick_start/pricing/' },
      { label: 'Hugging Face: checkpoint', url: 'https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1017' },
    ],
  },
  {
    id: 'qwen4-max', company: 'Alibaba', name: 'Qwen4-Max', shortName: 'Qwen', access: 'regional',
    accessLabel: 'Подписка / API / регионы', plan: 'QwenCloud / Token Plan / Qoder', price: 'Token Plan Lite: $8 list', monthlyPrice: 8,
    context: '1M токенов', fileLimit: 'PDF и файлы; лимит зависит от продукта',
    quota: 'Доступ распределён между QwenCloud, Token Plan, QwenWork, Qoder и QwenStudio. Условия различаются по региону и продукту.',
    api: { input: 1.5, output: 4.5 }, aa: 58,
    scores: { intelligence: 8.8, documents: 9.0, agents: 8.8, gameDev: 8.6, multimodal: 9.0, value: 9.0, openness: 4 },
    modalities: { imageIn: 2, videoIn: 2, audioIn: 0, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 3, localLabel: 'Max закрыт • есть меньшая', localDetail: 'Qwen4-35B-A3B — отдельная Apache 2.0 модель и реалистичная локальная альтернатива. Её возможности нельзя приписывать Max.',
    engines: { unreal: 8.7, unity: 8.8, godot: 8.8 }, evidence: 'medium',
    bestFor: 'Мультимодальный API и гибкая экосистема',
    verdict: 'Хорошее сочетание входных форматов, цены и coding-инструментов. Для локального запуска следует выбирать конкретный открытый Qwen, а не закрытый Max.',
    strengths: ['Текст, изображения, видео и PDF', 'Конкурентный API $1,50/$4,50', 'Сильная линейка открытых альтернатив'],
    limitations: ['Max — closed flagship', 'Доступ и тарифы зависят от продукта', 'Старую промо-цену $3 нельзя считать текущей'],
    sources: [
      { label: 'Alibaba: Qwen4', url: 'https://www.alibabagroup.com/en-US/document-2060139246777270272' },
      { label: 'Qwen4-Max overview', url: 'https://www.datacamp.com/blog/qwen4-max' },
      { label: 'Hugging Face: Qwen4', url: 'https://huggingface.co/blog/qwen4' },
    ],
  },
]

models.push(
  {
    id: 'mistral-large4', company: 'Mistral AI', name: 'Mistral Large 4', shortName: 'Mistral', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'Vibe Free / Pro / Team', price: 'от $14,99/мес.', monthlyPrice: 14.99,
    context: 'Длинный контекст; зависит от endpoint', fileLimit: 'Team: до 30 ГБ storage/user',
    quota: 'Vibe Pro обещает all-day coding, но применяет fair usage. Точный универсальный лимит сообщений не опубликован.',
    api: { input: 0.7, output: 2.1 }, aa: 58,
    scores: { intelligence: 8.8, documents: 8.8, agents: 8.9, gameDev: 8.5, multimodal: 8.5, value: 9.2, openness: 4 },
    modalities: { imageIn: 2, videoIn: 0, audioIn: 0, files: 2, imageOut: 1, videoOut: 0, worldOut: 0 },
    localTier: 2, localLabel: 'Веса есть • сервер', localDetail: 'Около 1T total parameters; официальный FP8 checkpoint около 1,06 ТБ. Small 4 / Ministral — более реалистичные локальные альтернативы.',
    engines: { unreal: 8.6, unity: 8.7, godot: 8.6 }, evidence: 'high',
    bestFor: 'Недорогой Pro и европейский deployment',
    verdict: 'Рациональный ежедневный вариант с дешёвым API и coding в подписке. Открытость Large 4 реальна, но полный флагман требует серьёзного сервера.',
    strengths: ['Vibe Pro $14,99', 'API $0,70/$2,10', 'Open weights и enterprise deployment'],
    limitations: ['Fair usage вместо точной квоты', 'Полный checkpoint серверного класса', 'Возможности Small 4 не равны Large 4'],
    sources: [
      { label: 'Mistral: Large 4', url: 'https://mistral.ai/news/mistral-large-4/' },
      { label: 'Mistral: open weights', url: 'https://mistral.ai/news/mistral-large-4-oss/' },
      { label: 'Mistral: тарифы', url: 'https://mistral.ai/pricing' },
    ],
  },
  {
    id: 'glm-54', company: 'Z.ai', name: 'GLM-5.4', shortName: 'GLM', access: 'subscription',
    accessLabel: 'Подписка + API', plan: 'Coding Plan', price: 'от $18/мес.', monthlyPrice: 18,
    context: '1M вход • 128K выход', fileLimit: 'Файлы и видео; зависит от продукта',
    quota: 'Coding Plan и API — разные механизмы доступа. Производитель предупреждает о дорогостоящем marathon thinking на длинных задачах.',
    api: { input: 1.4, output: 4.4 }, aa: 56,
    scores: { intelligence: 8.6, documents: 8.7, agents: 8.8, gameDev: 8.5, multimodal: 8.8, value: 9.0, openness: 1 },
    modalities: { imageIn: 2, videoIn: 2, audioIn: 0, files: 2, imageOut: 0, videoOut: 0, worldOut: 0 },
    localTier: 1, localLabel: 'Весы обещаны', localDetail: 'На 11 декабря веса не опубликованы. Локальный балл за обещание не выставляется.',
    engines: { unreal: 8.6, unity: 8.6, godot: 8.6 }, evidence: 'limited',
    bestFor: 'Coding Plan и длинные agent-задачи',
    verdict: 'Перспективный value-вариант с широким входом и длинным контекстом. Независимой доказательной базы заметно меньше, чем у лидеров.',
    strengths: ['1M context и 128K output', 'Видео и файлы на вход', 'Конкурентная цена API'],
    limitations: ['Веса пока недоступны', 'Нет полноценной официальной benchmark table', 'Marathon thinking повышает время и стоимость'],
    sources: [
      { label: 'GLM-5.4: обзор', url: 'https://cellcog.ai/blog/glm-5-4/' },
      { label: 'GLM-5.4: независимый review', url: 'https://www.orcarouter.ai/blog/glm-5-4-review' },
      { label: 'Artificial Analysis', url: 'https://artificialanalysis.ai/models/glm-5-4' },
    ],
  },
  {
    id: 'perplexity-sonar', company: 'Perplexity', name: 'Sonar / Perplexity Pro stack', shortName: 'Perplexity', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'Pro / Max / Education Pro', price: 'от $20/мес.', monthlyPrice: 20,
    context: 'Зависит от выбранной модели', fileLimit: '40 МБ на файл',
    quota: 'Rolling weekly allowance для загрузок; количество не публикуется. Max: 10 000 Computer credits/month; Pro: weekly included Computer usage.',
    api: null, aa: null,
    scores: { intelligence: 7.8, documents: 9.4, agents: 8.0, gameDev: 6.8, multimodal: 8.5, value: 7.8, openness: 0 },
    modalities: { imageIn: 2, videoIn: 0, audioIn: 0, files: 2, imageOut: 1, videoOut: 0, worldOut: 0 },
    localTier: 0, localLabel: 'Облачный сервис', localDetail: 'Sonar и сторонние модели внутри подписки не дают локальных весов. API полностью отдельно.',
    engines: { unreal: 6.9, unity: 7.0, godot: 7.0 }, evidence: 'medium',
    bestFor: 'Исследование с цитатами',
    verdict: 'Это скорее исследовательский стек, чем одна закрытая модель. Отлично помогает найти и проверить информацию, но не должен быть основным game-dev агентом.',
    strengths: ['Поиск с цитатами и Spaces', 'Выбор сторонних моделей', 'Computer для исследовательских задач'],
    limitations: ['40 МБ на файл и непрозрачное weekly количество', 'API отдельно', 'Не полноценная замена coding agent в движке'],
    sources: [
      { label: 'Perplexity', url: 'https://www.perplexity.ai/' },
      { label: 'Perplexity: pricing overview', url: 'https://www.cloudzero.com/blog/perplexity-pricing/' },
      { label: 'Perplexity: file limits', url: 'https://otio.ai/blog/perplexity-file-upload-limit-for-research' },
    ],
  },
  {
    id: 'yandex-alice', company: 'Yandex', name: 'Alice AI / Omni', shortName: 'Alice AI', access: 'regional',
    accessLabel: 'Региональный сервис', plan: 'Alice AI + Omni + Art 2.0', price: 'Бесплатно • условия Plus зависят от региона', monthlyPrice: 0,
    context: 'Зависит от модели и продукта', fileLimit: 'Файлы и изображения; зависит от Alice AI',
    quota: 'Доступ и интенсивные сценарии зависят от продукта, региона и подписки. Единая публичная квота для всего стека не опубликована.',
    api: null, aa: null,
    scores: { intelligence: 7.6, documents: 8.5, agents: 7.7, gameDev: 6.6, multimodal: 9.5, value: 8.8, openness: 3 },
    modalities: { imageIn: 2, videoIn: 0, audioIn: 2, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 3, localLabel: 'Открытая база ≠ Alice', localDetail: 'Alice AI Foundation 80B-A3B открыта, но не эквивалентна полноценной Alice с Omni, голосом, поиском и сервисами.',
    engines: { unreal: 6.7, unity: 6.8, godot: 6.9 }, evidence: 'medium',
    bestFor: 'Русский язык, голос и мультимодальный поиск',
    verdict: 'Флагманский продуктовый стек Яндекса для русскоязычного сценария: Alice AI Omni объединяет текст и изображения, а Art 2.0 и голосовые сервисы расширяют экосистему. Для сложных игровых проектов специализированные coding agents сильнее.',
    strengths: ['Русский язык и голос', 'Alice AI Omni и Art 2.0', 'Поиск и региональные сервисы'],
    limitations: ['Условия доступа зависят от региона', 'Нет сопоставимого AA-среза', 'Foundation не равна полной Alice'],
    sources: [
      { label: 'Yandex: Alice AI и Omni', url: 'https://ya.ru/ai/aliceai' },
      { label: 'Yandex: приложение Alice AI', url: 'https://alice.yandex.ru/' },
      { label: 'Yandex Cloud: семейство Alice AI', url: 'https://yandex.cloud/ru/blog/alice-ai-november-2025' },
    ],
  },
  {
    id: 'sber-gigachat4', company: 'Сбер', name: 'GigaChat 4 708B', shortName: 'GigaChat 4', access: 'regional',
    accessLabel: 'Freemium / Cloud.ru', plan: 'GigaChat 4 + агентная среда', price: 'Freemium • Cloud.ru отдельно', monthlyPrice: 0,
    context: 'До 1M токенов', fileLimit: 'Зависит от GigaChat и агентной среды',
    quota: 'Для физлиц доступен freemium-режим. Покупка новых пакетов GigaChat API прекращена 1 ноября 2026; дальнейшие облачные условия зависят от Cloud.ru.',
    api: null, aa: null,
    scores: { intelligence: 8.4, documents: 8.6, agents: 8.9, gameDev: 8.1, multimodal: 8.5, value: 8.3, openness: 0 },
    modalities: { imageIn: 1, videoIn: 0, audioIn: 1, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 0, localLabel: 'On-prem 37B • весов нет', localDetail: 'GigaChat 4 37B предназначена для on-premise deployment, но это не то же самое, что свободно скачиваемые открытые веса. Флагман 708B требует инфраструктуры вендора.',
    engines: { unreal: 8.2, unity: 8.2, godot: 8.1 }, evidence: 'medium',
    bestFor: 'Русскоязычные агенты и длинный контекст',
    verdict: 'Новый флагман Сбера с reasoning-режимом, инструментами и контекстом до миллиона токенов. Агентные заявления сильны, но независимого сопоставимого среза пока недостаточно для высокой evidence confidence.',
    strengths: ['37B и 708B; instant и reasoning', 'До 1M контекста и работа с инструментами', 'Kandinsky 6.5 как отдельная медиаэкосистема'],
    limitations: ['Нет сопоставимого AA-среза', 'Cloud.ru тарифицируется отдельно', 'On-prem 37B не означает open weights'],
    sources: [
      { label: 'GigaChat 4: официальный обзор', url: 'https://giga.chat/blog/posts/gigachat-4' },
      { label: 'Сбер: тарифы и freemium', url: 'https://developers.sber.ru/docs/ru/gigachat/tariffs/individual-tariffs' },
      { label: 'Forbes: GigaChat 4 и 37B', url: 'https://www.forbes.ru/tekhnologii/573121-sber-vyvodit-na-rynok-novuu-flagmanskuu-ii-model-i-ee-kompaktnuu-versiu' },
    ],
  },
  {
    id: 'bytedance-seed21', company: 'ByteDance', name: 'Doubao Seed 2.1 Pro', shortName: 'Seed', access: 'regional',
    accessLabel: 'API / региональный доступ', plan: 'Doubao / Volcano Engine', price: 'CNY 6/30 за 1M tokens', monthlyPrice: null,
    context: '256K или 1M — зависит от model ID', fileLimit: 'Зависит от Doubao / Volcano Engine',
    quota: 'Международная привычная подписка не подтверждена. Доступ через китайский Doubao и облачные API; региональные условия различаются.',
    api: { input: 0.88, output: 4.41, note: 'Примерная конверсия на релизе; официальная цена CNY 6/30' }, aa: null,
    scores: { intelligence: 8.3, documents: 8.8, agents: 8.8, gameDev: 8.4, multimodal: 9.0, value: 8.0, openness: 0 },
    modalities: { imageIn: 2, videoIn: 2, audioIn: 0, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 0, localLabel: 'Закрытые веса', localDetail: 'Self-host чекпоинт Seed 2.1 Pro не опубликован.',
    engines: { unreal: 8.5, unity: 8.5, godot: 8.5 }, evidence: 'medium',
    bestFor: 'Мультимодальные агенты в ByteDance-экосистеме',
    verdict: 'Сильный прикладной стек для документов, видео и long-horizon agents. Сравнивать цену корректно в юанях и только для конкретного model ID.',
    strengths: ['Coding и long-horizon agents', 'Документы и видеопонимание', 'Doubao и Volcano Engine'],
    limitations: ['Региональный доступ', 'Контекст зависит от model ID', 'Долларовая цена — только ориентир конверсии'],
    sources: [
      { label: 'ByteDance Seed: релиз', url: 'https://seed.bytedance.com/en/blog/seed2-1-officially-released-advancing-ai-productivity' },
      { label: 'Volcengine: model list', url: 'https://docs.volcengine.com/docs/ark/model-list' },
    ],
  },
  {
    id: 'meta-wonder', company: 'Meta', name: 'Muse Wonder Full', shortName: 'Muse', access: 'subscription',
    accessLabel: 'Международная подписка', plan: 'Muse Code Power / Maximum', price: 'от $50/мес. для Full', monthlyPrice: 50,
    context: '1M токенов', fileLimit: 'Power: higher file uploads',
    quota: 'Everyday: 10–50 prompts/5h; High 5×, Power 20×, Maximum 80×. Wonder Full доступен только Power/Maximum.',
    api: null, aa: null,
    scores: { intelligence: 8.4, documents: 8.7, agents: 8.6, gameDev: 8.3, multimodal: 9.5, value: 7.2, openness: 2 },
    modalities: { imageIn: 2, videoIn: 2, audioIn: 2, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 3, localLabel: 'Full закрыт • Spark Open', localDetail: 'Muse Spark Open — отдельная более слабая локальная альтернатива; Wonder Full закрыт и не имеет public API.',
    engines: { unreal: 8.4, unity: 8.4, godot: 8.3 }, evidence: 'medium',
    bestFor: 'Muse Code и мультимодальный ввод',
    verdict: 'Широкий входной набор и недорогой вход в Muse Code, но Full начинается с $50. Обычный Wonder API $4/$20 нельзя приписывать Full.',
    strengths: ['Текст, изображения, видео, аудио и PDF', 'Muse Code agent workflow', '1M context'],
    limitations: ['Нет public API у Full', 'Contributor mode по умолчанию допускает training on content', 'Spark Open — не эквивалент Full'],
    sources: [
      { label: 'Meta: Muse Code', url: 'https://dev.meta.ai/products/muse-code' },
      { label: 'Meta: Wonder', url: 'https://about.fb.com/news/2026/10/introducing-muse-wonder-models/' },
      { label: 'Meta: API Wonder', url: 'https://dev.meta.ai/resources/blog/build-with-muse-wonder' },
    ],
  },
  {
    id: 'minimax-m4', company: 'MiniMax', name: 'MiniMax M4', shortName: 'MiniMax', access: 'subscription',
    accessLabel: 'Подписка + API', plan: 'M Plan / MiniMax Code', price: 'от $22/мес.', monthlyPrice: 22,
    context: '1M токенов', fileLimit: 'Зависит от MiniMax Code / Agent',
    quota: 'M4 доступен в M Plan, MiniMax Code и API. Недельные квоты и условия зависят от плана.',
    api: { input: 0.8, output: 3.1, note: 'Cached input $0,05' }, aa: 56,
    scores: { intelligence: 8.6, documents: 8.4, agents: 9.0, gameDev: 8.7, multimodal: 8.4, value: 9.4, openness: 1 },
    modalities: { imageIn: 2, videoIn: 0, audioIn: 0, files: 2, imageOut: 1, videoOut: 1, worldOut: 0 },
    localTier: 1, localLabel: 'Весы обещаны', localDetail: '2,74T total / 66B active. Веса и лицензия на 11 декабря ещё не опубликованы.',
    engines: { unreal: 8.8, unity: 8.8, godot: 8.8 }, evidence: 'medium',
    bestFor: 'Недорогой coding/agent API',
    verdict: 'Сильный новый кандидат для длинных coding-задач и прототипов игр. Примеры 3D modelling — это workflow и код, не доказательство прямого 3D-выхода.',
    strengths: ['$0,80/$3,10 API', '1M context и agent coding', 'Игровые и procedural video workflows'],
    limitations: ['Весов пока нет', 'Часть результатов — vendor-only', 'Нет прямого 3D/world output'],
    sources: [
      { label: 'MiniMax: M4', url: 'https://www.minimax.io/blog/m4' },
      { label: 'MiniMax M4: technical report', url: 'https://arxiv.org/html/2612.11484v1' },
      { label: 'MiniMax M4: API', url: 'https://openrouter.ai/minimax/minimax-m4' },
    ],
  },
)

export const independentSnapshot = [
  { id: 'anthropic-fable', score: 65 },
  { id: 'openai-astra', score: 62 },
  { id: 'google-neon', score: 62 },
  { id: 'xai-grok', score: 59 },
  { id: 'qwen4-max', score: 58 },
  { id: 'mistral-large4', score: 58 },
  { id: 'deepseek-v41', score: 56 },
  { id: 'glm-54', score: 56 },
  { id: 'minimax-m4', score: 56 },
  { id: 'kimi-k31', score: 55 },
]

export const webDevSnapshot = [
  { id: 'anthropic-fable', score: 1816 },
  { id: 'openai-astra', score: 1772 },
  { id: 'google-neon', score: 1761 },
  { id: 'qwen4-max', score: 1741 },
  { id: 'minimax-m4', score: 1732 },
  { id: 'meta-wonder', score: 1723 },
]

export const localAlternatives = [
  { name: 'Qwen4-35B-A3B', company: 'Alibaba', hardware: 'От ~24–32 ГБ для квантов; зависит от runtime', note: 'Apache 2.0; разумный путь для рабочей станции, но не Qwen4-Max.' },
  { name: 'Mistral Small 4 / Ministral', company: 'Mistral AI', hardware: 'Зависит от размера и квантования', note: 'Практичнее Large 4; возможности и качество другие.' },
  { name: 'Alice AI Foundation 80B-A3B', company: 'Yandex', hardware: 'Рабочая станция / сервер', note: 'Открытая база, не полная Alice AI.' },
  { name: 'Muse Spark Open', company: 'Meta', hardware: 'Сервер: сотни ГБ памяти', note: 'Открытая альтернатива, не Wonder Full.' },
]

export function editorialScore(model: AIModel, weights: Record<ScoreKey, number>) {
  const totalWeight = scoreMeta.reduce((sum, item) => sum + weights[item.key], 0)
  if (!totalWeight) return 0
  const weighted = scoreMeta.reduce((sum, item) => sum + model.scores[item.key] * weights[item.key], 0)
  return Math.round((weighted / totalWeight) * 10)
}
