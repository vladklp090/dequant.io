// Серверные модули импортируют чистые данные из src/data (в том числе articles.ts,
// где используется import.meta.env.BASE_URL для путей к иллюстрациям).
// В Node import.meta.env отсутствует, поэтому в серверной сборке тип объявлен необязательным.
interface ImportMetaEnv {
  readonly BASE_URL?: string
}

interface ImportMeta {
  readonly env?: ImportMetaEnv
}
