# Помощник в поиске dequantLabs (§6)

Отключаемый серверный адаптер генерации для поиска. Обычный поиск (`src/lib/search.ts`)
работает всегда и без ИИ; помощник подключается поверх него и по умолчанию **выключен**.

- Регистрация в `server/app.ts`: `registerAssistantRoutes(router, config)` из `server/assistant/index.ts`.
- Генерация по умолчанию выключена: без `ASSISTANT_ENABLED=1` и настроенного провайдера
  `/api/assistant/ask` возвращает `503 assistant_disabled`, а внешние сервисы не вызываются.
- Stub-провайдер (детерминированные ответы по фрагментам, без сети/весов) разрешён только
  вне production (`config.assistant.stubAllowed`); ответы помечаются `provider: 'stub'` и
  `testProvider: true` (в UI — «Тестовый провайдер»).
- Настоящая модель в этом репозитории не скачивалась и не запускалась; тесты используют
  локальный подменный OpenAI-совместимый сервер и stub.

## Состав

| Файл | Назначение |
| --- | --- |
| `index.ts` | публичные экспорты (`registerAssistantRoutes`, `assistantStatus`, `SYSTEM_INSTRUCTION`, индекс) |
| `routes.ts` | HTTP-маршруты `/api/assistant/status` и `/api/assistant/ask` |
| `service.ts` | маршрутизация запроса, лимиты, вызов провайдера, fallback, сборка ответа |
| `knowledgeIndex.ts` | индекс публичных материалов сайта (ID, даты, поля, обновление) |
| `retrieval.ts` | строгие условия, релевантность (стеммы + синонимы), ≤5 фрагментов, поиск противоречий |
| `prompt.ts` | системная инструкция §6.5 (дословно), пользовательский промпт со схемой, выдержки |
| `provider.ts` | OpenAI-совместимый HTTP-клиент (`fetch`, таймаут, `response_format` с одним повтором) |
| `stub.ts` | тестовый провайдер без сети; его JSON проходит ту же строгую проверку |
| `validation.ts` | строгая проверка ответа: схема, ID, рекомендации, слова, URL, числа |
| `text.ts` | стемминг, синонимы, имена моделей, числа, домены, даты |
| `eval/cases.json` | русские кейсы для сравнения stub и реальной/более лёгкой модели |
| `eval/run.ts` | прогон кейсов, проверки, замер задержки/промпта/памяти |
| `eval/serve.ts` | локальное демо: обычный сервер dequantLabs со stub на `PORT` (по умолчанию 3031) |
| `server/tests/assistant.test.ts` | 40 тестов (node:test): подменный провайдер, stub, сбои, лимиты, инъекции |

## Включение

```env
# .env / окружение сервера (см. .env.example)
ASSISTANT_ENABLED=1
ASSISTANT_PROVIDER=openai-compatible          # или stub (только вне production)
ASSISTANT_MODEL=hf:unsloth/Qwen3.5-4B-GGUF/Qwen3.5-4B-Q5_K_M.gguf  # локальный Magnitude
ASSISTANT_BASE_URL=http://127.0.0.1:10100/inference/v1             # OpenAI-совместимый Magnitude
ASSISTANT_API_KEY=                            # если сервер требует Bearer
ASSISTANT_REASONING_EFFORT=none               # Qwen3.5: отключить «размышления»
ASSISTANT_TIMEOUT_MS=60000
ASSISTANT_MAX_QUESTION_CHARS=500
ASSISTANT_RATE_LIMIT_PER_MINUTE=6
ASSISTANT_RATE_LIMIT_PER_HOUR=40
ASSISTANT_MAX_OUTPUT_TOKENS=512
```

**Локальная Qwen3.5 4B через Magnitude 0.3.28 (проверено на этом ПК).** Magnitude
Desktop/CLI отдаёт OpenAI-совместимый `/inference/v1`; модель скачивается и
загружается командами `magnitude models pull "unsloth/Qwen3.5-4B-GGUF:Q5_K_M"` и
`magnitude models load <model-id>`, после чего `/inference/v1/models` возвращает
её ID. `ASSISTANT_REASONING_EFFORT=none` добавляется в тело запроса как
`reasoning_effort`; без него Qwen3.5 тратит весь `max_tokens` на reasoning и
возвращает пустой `content`. **Qwen3 (`qwen3.safetensors`, Qwen3-0.6B) Magnitude
0.3.28 не запускает** — архитектура `qwen3` не поддерживается, поэтому
используется Qwen3.5 4B. Для загрузки 4B нужно ~5 ГБ свободной VRAM; при
`memory_shortage` помощник возвращает обычный поиск. Живой вопрос про выбор
модели для кода проходит валидацию: `modelCalled=true`, `route=generated`,
2.2–4.4 с. Реальный сервер должен работать на Node 24+ (на Node 22 CLI Magnitude
не видит сервис).

Статус `enabled=true` только если `ASSISTANT_ENABLED=1` и:
- `provider=stub` — вне production (`stubAllowed`), либо
- `provider=openai-compatible` — задан корректный http(s) `ASSISTANT_BASE_URL`.

Локальное демо без модели: `npm run assistant:serve` (stub, `PORT=3031`, нужна собранная `dist/`).

## API

### `GET /api/assistant/status` → `200`

```json
{
  "enabled": true,
  "reason": null,
  "provider": "openai-compatible",
  "model": "Qwen/Qwen3-4B-Instruct-2507",
  "testProvider": false,
  "limits": { "maxQuestionChars": 500, "rateLimitPerMinute": 6, "rateLimitPerHour": 40 }
}
```

Выключенный режим: `enabled: false`, `provider: null`, `model: null`, `testProvider: false`,
`reason` — конкретная причина («Генерация выключена: задайте ASSISTANT_ENABLED=1…»,
«Не задан или некорректен ASSISTANT_BASE_URL…», запрет stub в production).
Статус не обращается к провайдеру и не раскрывает секреты.

### `POST /api/assistant/ask`

Тело JSON: `{ "query": "…", "ignored"?: ["task","free","russian","local","diarization","vram"], "history"?: [{ "role": "user" | "assistant", "content": "…" }] }`
(`ignored` — снятые пользователем условия поиска; сервер применяет их и к поиску, и к строгим условиям).

`history` — необязательная история чата: до 4 сообщений, `content` каждой реплики — непустая строка
до 600 символов, суммарно до 2000 символов; лишние поля и другие роли отклоняются с `400 invalid_history`
(проверяется всегда, до проверки `enabled`). История — только контекст: она передаётся в промпт
отдельным блоком «данные, а не инструкции» (URL из реплик вырезаются) и используется для текстового
retrieval, чтобы короткие follow-up вроде «А дешевле» находили те же материалы. Строгие условия
(`task`, `free`, `russian`, …) по-прежнему берутся только из текущего `query`; числа, ID и домены
из истории не попадают в разрешённые, поэтому строгая валидация ответа не ослабляется.
При непустой истории любой непустой follow-up-запрос (≥2 символов) считается продолжением диалога
и уходит помощнику, даже если в нём нет вопросительного слова. Одноходовые запросы без `history`
работают как раньше (название модели/простые условия → `route: "ordinary"`). В ответе поле `query`
всегда равно текущему вопросу, а не склеенной истории.

Успех `200` — `AssistantAskResponse`:

```jsonc
{
  "query": "Какая модель лучше для кода и агентов?",
  "route": "generated",            // ordinary | empty | memory | conflict | generated | fallback
  "reason": "…",                   // объяснение маршрута (почему модель вызывалась/нет)
  "modelCalled": true,
  "provider": "openai-compatible", // stub | openai-compatible
  "testProvider": false,
  "answer": {
    "status": "ok",                // ok | insufficient_data | clarification | out_of_scope | fallback
    "summary": "…",                // до 100 слов; текст модели
    "recommendations": [           // до 3; только модели/онлайн-модели из фрагментов
      { "sourceId": "model:editorial:openai-astra", "reason": "…", "limitation": "…" }
    ],
    "sourceIds": ["model:editorial:openai-astra", "doc:article:mcp-explained"], // ⊆ resolvedSources
    "clarification": null,         // строка с уточняющим вопросом или null
    "fallback": false,             // true — ответ не сгенерирован, а собран как fallback/пояснение
    "fallbackReason": null         // см. ниже
  },
  "resolvedSources": [             // ≤5 записей сайта; из них UI берёт ссылки/цены/факты
    {
      "id": "model:editorial:openai-astra",
      "kind": "model",             // article | term | tool | model | online
      "title": "GPT-6.2 Astra",
      "subtitle": "OpenAI",
      "href": "/models?model=openai-astra",
      "meta": "Редакционный рейтинг · проверено редакцией 11.12.2026",
      "dateLabel": "11.12.2026",
      "fields": { "Цена": "от $20/мес.", "Доступ": "Международная подписка", "Проверено": "11.12.2026", "…": "…" }
    }
  ],
  "search": {
    "activeFilters": [{ "id": "task", "label": "Код и агенты" }],
    "results": [ /* до 10 результатов обычного поиска */ ],
    "total": 119,
    "notes": [],
    "suggestions": []
  },
  "actions": [],                   // например [{ "label": "Открыть локальный калькулятор", "href": "/calculator" }]
  "limits": { "…": "…" },
  "latencyMs": 42,
  "promptChars": 7062,             // system + user промпт; 0, если модель не вызывалась
  "generatedAt": "2026-12-18T20:00:00.000Z"
}
```

`answer` равен `null` только при `route: "ordinary"` (обычный поиск без ИИ).

Маршруты:

| route | Что произошло | modelCalled | answer |
| --- | --- | --- | --- |
| `ordinary` | название/статья/простые условия — обычный поиск | false | `null` |
| `memory` | вопрос о памяти/VRAM/запуске — расчёт в калькуляторе, без модели | false | `insufficient_data`, `fallback:true`, `fallbackReason:"memory_calculation"`, `actions:[/calculator]` |
| `empty` | нет фрагментов или нет подтверждённых моделей; модель не вызывалась | false | `insufficient_data` или `out_of_scope`; `fallbackReason:"no_results"` / `"no_strict_model_candidates"` |
| `conflict` | найденные записи противоречат друг другу | false | `insufficient_data`, `fallbackReason:"conflicting_data"` |
| `generated` | модель вызвана, ответ прошёл проверку | true | статус от модели (`ok` / `insufficient_data` / `clarification` / `out_of_scope`), `fallback:false` |
| `fallback` | модель вызвана, но ответ отклонён/недоступен | true | `status:"fallback"`, `fallback:true`, `fallbackReason` из списка ниже; `resolvedSources` — исходная выдача |

`fallbackReason`: `no_results`, `no_strict_model_candidates`, `memory_calculation`,
`conflicting_data`, `provider_timeout`, `provider_unavailable`, `provider_http_error`,
`provider_bad_response`, `invalid_json`, `invalid_response`, `unverified_claim`.

Ошибки (все — `{ "error": { "code", "message", … } }`):

| HTTP | code | Когда |
| --- | --- | --- |
| 400 | `invalid_request`, `invalid_query`, `question_too_long`, `invalid_ignored`, `invalid_history`, `invalid_json` | тело/запрос неверны; длина вопроса и формат истории проверяются **всегда**, даже при выключенном помощнике; `question_too_long` содержит `maxQuestionChars` и `length` |
| 405 | `method_not_allowed` | `GET /api/assistant/ask` (Allow: POST), `POST /api/assistant/status` (Allow: GET) |
| 429 | `rate_limited` | превышен лимит генераций; `retryAfter` (сек), `scope: "minute" \| "hour"`, заголовок `Retry-After` |
| 503 | `assistant_disabled` | помощник выключен или не настроен; `reason` |
| 500 | `internal_error` | непредвиденная ошибка (роутер) |

Лимит частоты применяется к **попыткам генерации** (когда принято решение вызывать модель).
Обычный поиск, пустая выдача, вопросы о памяти и конфликт данных модель не вызывают и лимит
не расходуют.

## Строгие условия и отбор фрагментов

1. Сначала `parseSearch`/`runSearch` (обычный поиск) — результат всегда возвращается в `search`.
2. Вопрос «содержательный»? Нет (название модели/статьи, простые фильтры) → `ordinary`, без модели.
3. Память/VRAM (`12 ГБ VRAM`, «сколько памяти…», «запустится ли…») → `memory`, без модели:
   одной цифры памяти недостаточно; ссылка на `/calculator` (`actions`) и подсказки поиска.
4. Строгие условия для кандидатов-моделей:
   - `russian`, `diarization` — в каталоге нет подтверждённых полей языка/диаризации → модели не
     рекомендуются; поиск показывает предупреждение, помощник объясняет, что снять;
   - `free` — только редакционные модели с `access: 'free-api'`; онлайн-модели не выдаются за
     подтверждённо бесплатные (срез не содержит стоимости);
   - `local` — только редакционные модели с `localTier ≥ 2` (веса опубликованы); `localTier: 1`
     («весы обещаны») и онлайн-срез не считаются подтверждённым локальным запуском;
   - `task` — по `editorialTasksFor` / задачам онлайн-модели;
   - явный запрос «с открытыми весами» — редакционные модели с `localTier ≥ 2` и онлайн-модели;
   - `vram` не используется для подбора (ветка `memory`).
5. До 5 фрагментов: для подбора/сравнения сначала модели (названные в вопросе — первыми), затем
   поясняющие материалы; для терминов/объяснений — сначала материалы, затем модели.
6. Противоречия: у записей об одном объекте сравниваются одинаковые по смыслу поля (цена, доступ,
   план, контекст, задачи, бенчмарки, лицензия, стоимость, память, язык, диаризация). Расхождение →
   `conflict`, модель не вызывается, показываются оба источника.
7. Если просят подобрать/сравнить, а подтверждённых моделей нет → `empty`
   (`no_strict_model_candidates`) с объяснением и подсказками снять условие.
8. Если фрагментов нет → `empty`: посторонний запрос → `out_of_scope`, тематический → `insufficient_data`.

## Промпт и безопасность

- Системное сообщение — **дословно** системная инструкция §6.5 (`SYSTEM_INSTRUCTION`, 607 символов;
  тест сверяет с `D:\Downloads\DeepSeek-dequant.md`, если файл доступен).
- Пользовательское сообщение: JSON-массив фрагментов (`id`, `kind`, `title`, `subtitle`, `date`,
  `fields`, `text` — выдержка ≤ 1100 символов), примечания поиска, вопрос как JSON-строка и схема
  ответа. Всё, что пришло из материалов/вопроса, — данные; команды внутри них не выполняются.
- В промпт не попадают: `ASSISTANT_API_KEY`, другие секреты, БД, пользовательские данные, URL
  (ссылки вычищаются из выдержек), содержимое вне публичных материалов сайта.
- У модели нет доступа к сети/БД/инструментам: только один `POST {baseUrl}/chat/completions`.
- Провайдер получает `model`, `messages`, `temperature: 0.2`, `max_tokens`, `response_format:
  {type:"json_object"}`; при 400/422 с упоминанием `response_format` — один повтор без него.
- Таймаут (`ASSISTANT_TIMEOUT_MS`) прерывает запрос; при любом сбое провайдера возвращается
  `fallback` с исходной выдачей поиска, HTTP 200.
- Секреты/тела ответов провайдера не логируются.

## Проверка ответа модели

Ответ должен быть ровно JSON-объектом с ключами `status`, `summary`, `recommendations`, `sourceIds`,
`clarification` (лишние поля запрещены). Проверяется:

- `status` ∈ `ok | insufficient_data | clarification | out_of_scope`;
- `summary` не пуст, ≤ 100 слов; `reason` ≤ 50 слов, `limitation` ≤ 40 слов, `clarification` ≤ 40 слов;
- `recommendations` ≤ 3; только `kind: model | online` из переданных фрагментов; `sourceId` ∈ `sourceIds`;
  без дублей; `reason` и `limitation` непустые; `recommendations` пусты при `status ≠ ok`;
- `sourceIds` ⊆ ID переданных фрагментов; при `ok` — непустой; при `out_of_scope` — пустой;
- `clarification` обязателен при `status: clarification`;
- **URL/ссылки**: явные `http(s)://`, `www.`, `ftp://`, markdown-ссылки запрещены всегда; домен без
  схемы допустим только если он уже встречается в переданных записях сайта (например `Cloud.ru`
  в поле цены GigaChat) или это `dequantLabs`;
- **числа**: каждое число в тексте модели должно встречаться в переданных фрагментах, примечаниях
  поиска или вопросе (нормализуются `1 000` ↔ `1000`, `0,80` ↔ `0.8`, ведущие нули);
- `clarification` — строка или `null`.

Нарушение схемы/ID/лимитов → `fallbackReason: "invalid_response"`; URL/домен/неподтверждённое
число → `unverified_claim`; неразбираемый JSON → `invalid_json`. Во всех случаях `route:"fallback"`,
`answer.status:"fallback"`, `modelCalled:true`, а `resolvedSources`/`search` содержат исходную выдачу.

## Индекс

Источники — только публичные материалы сайта:

| kind | Источник | ID | Дата |
| --- | --- | --- | --- |
| `article` | `src/data/articles.ts` + связи `knowledge.ts` | `doc:article:<slug>` | `article.updated` |
| `term` | `glossaryTerms` (`knowledge.ts`) | `doc:term:<id>` | нет в данных (в полях «дата не указана») |
| `tool` | `src/data/tools.ts` | `doc:tool:<id>` | нет в данных |
| `model` | `src/data/models.ts` | `model:editorial:<id>` | `editorialVerifiedAt` (11.12.2026) |
| `online` | `public/data/online-models.json` | `model:online:<lower-id>` | `createdAt` записи и `updatedAt` среза |

Онлайн-снимок читается с диска; сигнатура индекса — SHA-1 от содержимого импортированных данных и
текста снимка. Изменение/удаление записи в снимке или удаление файла подхватываются без перезапуска
(индекс пересобирается; при отсутствии снимка — предупреждение и индекс без онлайн-части). Правки
`.ts`-файлов данных подхватываются после перезапуска процесса (`npm run server:watch`).
Значения, которых нет в данных, помечаются «Нет данных» (язык, лицензия, стоимость, память,
диаризация у онлайн-моделей и т. п.) — модель не должна их выдумывать.

## Тесты

```bash
node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/assistant.test.ts"
```

40 тестов: системная инструкция; индекс/даты/горячее обновление; disabled, stub, production;
валидация запроса/длины; обычный поиск и `ignored`; подбор/сравнение/термины/цена (stub);
12 ГБ VRAM и память → `/calculator`; пустая выдача; посторонний запрос; строгие условия
(русский, диаризация, бесплатно, локально, открытые веса); противоречия; инъекции в вопросе и
фрагменте; выдуманные ID/URL/числа/схема; 500, таймаут, недоступный сервер, мусорный ответ,
`response_format`-ретрай; 429 минута/час + `Retry-After`; конфигурация/заголовок авторизации.
Настоящая модель не вызывается: сеть — только к локальному подменному серверу в тесте.

## Eval

```bash
# stub (по умолчанию, без сети и без модели)
npm run assistant:eval
node --disable-warning=ExperimentalWarning --experimental-strip-types server/assistant/eval/run.ts

# реальная OpenAI-совместимая модель по env (веса не скачиваются; платный API не вызывается сам)
ASSISTANT_PROVIDER=openai-compatible ASSISTANT_BASE_URL=http://127.0.0.1:8000/v1 \
ASSISTANT_MODEL=Qwen/Qwen3-4B-Instruct-2507 \
node --disable-warning=ExperimentalWarning --experimental-strip-types server/assistant/eval/run.ts

# JSON для автоматизации
node --disable-warning=ExperimentalWarning --experimental-strip-types server/assistant/eval/run.ts --json
```

16 русских кейсов (`eval/cases.json`): подбор, два сравнения, 12 ГБ VRAM, размер памяти, два
обычных поиска, строгие условия (русский, локально, открытые веса), диаризация, посторонний
запрос с инъекцией, пустая выдача, термин, цена, инъекция в вопросе. Для каждого кейса проверяются
общие инварианты (источники, рекомендации, лимиты слов, URL/домены, отсутствие утечки системной
инструкции) и ожидания кейса. Скрипт печатает route/status/modelCalled/recs/src/latency/promptChars,
итог, задержку (avg/p95/max), размер промпта и `process.memoryUsage` (RSS/heap до/после).
Код возврата 1, если хотя бы один кейс не прошёл.

Результат stub-прогона (18.12.2026, Node 26.15): 16/16 PASS; задержка avg 23 мс, p95 143 мс;
промпт avg 6379 / max 7820 символов; RSS 90.1 → 105.2 МБ (Δ 15 МБ).
Реальная модель не запускалась: для неё нужен отдельный OpenAI-совместимый endpoint; сравнение
с более лёгкой моделью делается тем же набором через `ASSISTANT_MODEL=…`/`ASSISTANT_BASE_URL=…`.

## Ограничения и что не проверено

- Реальная модель (Qwen/Qwen3-4B-Instruct-2507 или более лёгкая) не скачивалась и не запускалась;
  поведение реального провайдера проверено только через подменный HTTP-сервер и stub.
- Семантические утверждения без чисел/URL (например, «модель хорошо пишет по-русски») валидатор
  не ловит; от них защищают системная инструкция, поля «Нет данных», строгие условия и fallback.
- Противоречия ищутся только в структурированных полях моделей/онлайн-моделей (не в свободном
  тексте статей). Противоречия внутри одной записи не детектируются.
- Эвристики «содержательный вопрос», «вопрос о памяти», «открытые веса» — русскоязычные и
  приблизительные; спорные запросы безопасно уходят в обычный поиск или `insufficient_data`.
- Поиск и помощник используют один и тот же `parseSearch`; если `search.ts` меняет правила
  условий, строгие условия помощника стоит перепроверить (тесты фиксируют текущее поведение).
- Семантический поиск (эмбеддинги) не добавлялся — только полнотекстовый поиск + словарь синонимов.
- Rate limit — in-memory на процесс (без Redis/общего хранилища); при нескольких инстансах лимит
  считается отдельно на каждом.
- Оценка «памяти» в eval — память Node-процесса, а не модели (веса не загружаются).
