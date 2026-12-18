# Локальный калькулятор dequant.io (§5)

Калькулятор отвечает на вопрос «поместится ли модель на этот компьютер» и показывает
распределение памяти, узкое место, варианты улучшения и источник оценки. Он **не является
результатом Magnitude**: движок оценки — прозрачная справочная формула `dequant-reference`,
а статус Magnitude передаётся отдельным блоком `magnitude` и показывается на странице.

## 1. Magnitude: что изучено и почему не запущено

Изучен репозиторий [magnitudedev/magnitude](https://github.com/magnitudedev/magnitude) на
ревизии `7132818c0645d32422e8725c2b9d71d71d10bbe3` (клон в
`C:\Users\vladk\Desktop\AIToBeChosen\.research\magnitude`).

| Параметр | Факт |
| --- | --- |
| Ревизия | `7132818c0645d32422e8725c2b9d71d71d10bbe3` (2026-12-17, «Fix Vulkan scratch prefill deadlock…») |
| Лицензия | Apache-2.0 (`LICENSE` в корне; в `inference/Cargo.toml` `license = "Apache-2.0"`) |
| Язык/сборка | Rust-workspace `inference/` (`resolver = "2"`, ~70 crates), toolchain `1.91.1` (`rust-toolchain.toml`, profile minimal, clippy+rustfmt) |
| Зависимости | `inference/Cargo.lock` — 606 пакетов; ключевые внутренние: `magnitude-engine`, `magnitude-executor`, `magnitude-cost-model`, `magnitude-kernels`, `magnitude-ggml`, `seismic` (топология/измерения/бэкенды CPU/Metal/CUDA/Vulkan); внешние: `serde`/`serde_json`, `tokio`, `postcard`, `sha2`, `opentelemetry`, `tracing`, `libc`, `gimli` (Linux x86-64) |
| Команда сборки (из `inference/evaluation/rig/.../binaries.py`) | `cargo build --release --no-default-features -p magnitude-engine-cli -p magnitude-engine -p magnitude-harness --bin magnitude-engine --bin magnitude-assess --bin magnitude-render` |
| Точка входа оценки | `inference/engine/src/bin/magnitude-assess.rs` |
| Ключевые файлы | `inference/engine/executor/src/assessment/{assess,estimate,streamed}.rs`, `inference/engine/executor/src/planning/assessment.rs`, `inference/engine/src/assessment.rs`, `design/icn/performance-estimation.md` |

### Реальный интерфейс вызова

`magnitude-assess` — CLI, а не библиотека для встраивания в JS:

```text
magnitude-assess --device auto|metal|cuda|vulkan|cpu --kernels DIR
  [--storage DIR] [--seconds 10] [--depths 25000,50000,75000] [--sequences 1]
  [--breakdown] [--method auto|plain] [--weight-cap BYTES | --device-room BYTES]
  [--context TOKENS] (--topology | TARGET.gguf[,[PROJECTOR.gguf][,DRAFT.gguf]]...)
```

- `--kernels DIR` — kernel cache с измерениями; `--storage DIR` — том хранилища моделей.
- Позиционный аргумент — **GGUF-файл** (или `--topology` для отчёта о топологии и costs).
- `--context TOKENS` — оцениваемый контекст; `--depths` — глубины для оценки decode-скорости.
- Вывод: по одному JSON-объекту на модель в stdout. Теги `_tag`: `Fits` (с `memoryBreakdown`,
  `placement`, `residency`, `capabilities`, `contextLimit`), `DoesNotFit` (с `limitingResource`,
  `deficitBytes`), `Unsupported` (с `reasons`, `detail`). `--topology` печатает топологию,
  диагностику, `executorCosts`, `measured`, `measureSeconds`.
- Первый запуск запускает measurement job: `magnitude-assess` сам измеряет машину (открывает
  устройство, пишет записи в `--kernels`). По `design/icn/performance-estimation.md`:
  «Missing scoped evidence is an error; no published table, device-name rule, reported peak or
  class constant supplies a rate». Оценка — арифметика над **измеренными** `ExecutorCosts`;
  скорость каждого depth считается как обратная величина стоимости шага.

### Почему сборка/запуск заблокированы в этой среде

1. **Нет Rust-тулчейна.** `cargo`, `rustc`, `rustup` отсутствуют в PATH (проверено
   `where.exe cargo/rustc/rustup`); для сборки нужен Rust `1.91.1` и workspace `inference/`
   с нативными backend’ами.
2. **Нет GGUF-файлов.** Каталог сайта хранит только `config.json`/метаданные Hugging Face;
   веса не скачивались (запрещено условиями задачи). `magnitude-assess` оценивает именно
   GGUF-файл и его заголовки/план.
3. **Нет измеренных `ExecutorCosts`.** Оценка невозможна без kernel cache, снятого на
   конкретной машине с конкретным устройством; подставить вместо них конфигурацию модели
   нельзя — это прямо запрещено контрактом Magnitude.
4. **Другой профиль входа.** Калькулятор принимает «12 ГБ VRAM / 32 ГБ RAM / NVMe / Windows»
   и т.п., а Magnitude принимает `--device`, `--kernels`, `--context` и путь к GGUF на этой
   же машине. Профиль сервера нельзя подставлять вместо компьютера пользователя.

Вывод: сборка и запуск Magnitude в среде заблокированы; в интерфейсе это фиксируется честно,
а не имитируется. Адаптер готов к запуску, как только появятся бинарник, GGUF и измерения.

### Уведомления и изменения

- Исходники Magnitude **не копировались** в dequant.io; адаптер — оригинальный код,
  вызывающий внешний бинарник. Атрибуция: Magnitude, Apache-2.0,
  https://github.com/magnitudedev/magnitude (ревизия `7132818…`), авторы проекта.
  Отдельного `NOTICE`-файла в репозитории Magnitude нет: уведомление — стандартный
  `LICENSE` Apache-2.0 (без отдельной строки copyright) и ссылка на репозиторий/ревизию.
- Сторонние зависимости Magnitude перечислены выше и в `inference/Cargo.lock`; они не
  входят в поставку сайта.
- Изменений в Magnitude не вносилось.
- Оценка `dequant-reference` — собственная справочная формула dequant.io; она не
  маркируется как Magnitude и не использует его данные.

## 2. Адаптер Magnitude (`server/calculator/magnitude.ts`)

Изолированный адаптер с интерфейсом `MagnitudeAdapter`:

```ts
probe(): Promise<MagnitudeStatus>          // окружение + (если задан бинарник) вызов --help
assess(request): Promise<MagnitudeAssessResult> // реальный CLI только при наличии всего нужного
```

Переменные окружения:

| Переменная | Назначение |
| --- | --- |
| `MAGNITUDE_ASSESS_BIN` | путь к собранному `magnitude-assess` (уже в `ServerConfig.calculator.magnitudeBin`) |
| `MAGNITUDE_ASSESS_GGUF` | путь к целевому GGUF для реального запуска |
| `MAGNITUDE_ASSESS_KERNELS` | каталог измерений (kernel cache) |
| `MAGNITUDE_PROBE_TIMEOUT_MS` | таймаут `--help` (по умолчанию 5000) |
| `MAGNITUDE_ASSESS_TIMEOUT_MS` | таймаут реальной оценки (по умолчанию 180000) |

Поведение:

- Без `MAGNITUDE_ASSESS_BIN` вызов не выполняется; статус `unavailable`, причина перечисляет
  отсутствие `cargo`/`rustc`, `MAGNITUDE_ASSESS_BIN`, нужные GGUF и каталог измерений.
- При заданном бинарнике адаптер проверяет, что это файл, и вызывает `<bin> --help` с
  таймаутом, проверяя, что вывод похож на `magnitude-assess` (`--device`/`--kernels`).
  `node --help` или мусор не считаются Magnitude.
- `available: true` только если бинарник подтверждён; `readyForAssess: true` — только если
  дополнительно заданы существующие GGUF и каталог измерений.
- `assess()` отказывает без GGUF/измерений/бинарника, не вызывая runner; при реальном
  запуске ограничен таймаутом, разбирает только строки-объекты с валидным `_tag`
  (`Fits`/`DoesNotFit`/`Unsupported`), проверяет обязательные поля и не маскирует ошибки.
- Никаких фиктивных результатов: при любой ошибке `ok: false`, `models: []`.

### Как включить проверку Magnitude

1. Собрать бинарник (нужен Rust 1.91.1 и нативный backend):
   `cargo build --release --no-default-features -p magnitude-engine -p magnitude-harness --bin magnitude-assess`
   (из `inference/`; полный набор — см. `binaries.py`).
2. Прописать в окружение сервера (`.env` / переменные процесса):
   ```dotenv
   MAGNITUDE_ASSESS_BIN=C:\magnitude\bin\magnitude-assess.exe
   MAGNITUDE_ASSESS_GGUF=C:\models\qwen3-8b-q4_k_m.gguf
   MAGNITUDE_ASSESS_KERNELS=C:\cache\kernels
   # опционально: MAGNITUDE_PROBE_TIMEOUT_MS=5000, MAGNITUDE_ASSESS_TIMEOUT_MS=180000
   ```
3. Перезапустить сервер. `GET /api/calculator/variants` → `magnitude.available: true`,
   `readyForAssess: true` (при существующих GGUF и каталоге измерений). Первый запуск
   `assess()` сам измерит машину и заполнит kernel cache.

Публичный `POST /api/calculator/assess` **намеренно не запускает** Magnitude: он измеряет
оборудование **сервера**, а не компьютер пользователя (профиль сервера нельзя подставлять
вместо ПК пользователя). `assess()` предназначен для серверной калибровки/сверки; его сырой
результат не смешивается с `dequant-reference` и не отдаётся как оценка пользователя.

## 3. Справочная оценка `dequant-reference` (`src/lib/calculator/`)

Чистый TypeScript без DOM/Node API; используется сервером и клиентским fallback.

- **Веса** = `params.total × bitsPerWeight / 8`. Для GGUF-квантований биты на параметр —
  оценка (Q4_K_M ≈ 4,85; Q8_0 ≈ 8,5; Q2_K ≈ 2,63 и т.д., см. `src/data/localModels.ts`).
- **KV-кэш** = `2 (K,V) × keyValueHeads × headDim × 2 байта (FP16) × токены`; для
  sliding-слоёв глубина ограничена окном (Gemma 2: 21 sliding + 21 full). Рекуррентного
  состояния у выбранных моделей нет (`state = 0`).
- **Рабочий буфер** = `min(контекст, 8192) × hiddenSize × 8 байт` (4 тензора BF16).
- **Накладные расходы backend** — инженерные допущения (llama.cpp 0,5 ГиБ, Ollama 0,75,
  LM Studio 0,6, vLLM 1,25, MLX 0,5) + host-резерв 0,5–1,0 ГиБ для GPU-режима.
- **Размещение**: полное в VRAM; полное в RAM/единой памяти; частичная выгрузка в RAM
  (если backend поддерживает). KV-кэш при выгрузке кладётся в VRAM или RAM — выбирается
  вариант с большим относительным запасом. Диск **не** складывается с VRAM/RAM: файл
  проверяется отдельно на свободное место. mmap/подкачка ОС не считается гарантированным
  запуском; потоковая загрузка экспертов с диска недоступна.
- **Скорость** не вычисляется: `speed.available` всегда `false`, причина — «Скорость не
  выводится: нет измерений.»
- **Узкое место** и **улучшения** строятся по исходу: квантование, контекст, KV Q8_0,
  меньшая модель, выгрузка в RAM, освобождение диска, замер скорости.
- **Недостаточно данных**: если не заполнены обязательные поля — вердикт
  `insufficient_data`, перечень `missing` с подсказками; ничего не выдумывается.
- **Несовместимость** (ОС backend’а, формат квантования, контекст выше максимума модели,
  mmap на сетевом накопителе, vLLM без VRAM) — вердикт `unsupported` с `blockers` и
  подсказками, память не оценивается.

Полный список допущений — `src/lib/calculator/assumptions.ts`; он возвращается в каждом
ответе (`assumptions`) и показан на странице.

## 4. Каталог вариантов (реальные данные Hugging Face)

`src/data/localModels.ts`, дата проверки — **2026-12-18**. 10 вариантов:

| id | repo | архитектура | параметры | источник config |
| --- | --- | --- | --- | --- |
| `qwen3-4b` | Qwen/Qwen3-4B | dense | 4,02 млрд | официальный |
| `qwen3-8b` | Qwen/Qwen3-8B | dense | 8,19 млрд | официальный |
| `qwen3-14b` | Qwen/Qwen3-14B | dense | 14,77 млрд | официальный |
| `qwen3-32b` | Qwen/Qwen3-32B | dense | 32,76 млрд | официальный |
| `qwen3-30b-a3b` | Qwen/Qwen3-30B-A3B | MoE (128 экспертов, 8 активных) | 30,53 млрд / ≈3,35 млрд активных | официальный |
| `qwen3-235b-a22b` | Qwen/Qwen3-235B-A22B | MoE (128, 8) | 235,09 млрд / ≈22,19 млрд активных | официальный |
| `llama-3.1-8b` | meta-llama/Llama-3.1-8B | dense | 8,03 млрд | зеркало `unsloth/Llama-3.1-8B` (офиц. gated, 401) |
| `mistral-7b-instruct-v0.3` | mistralai/Mistral-7B-Instruct-v0.3 | dense | 7,25 млрд | официальный |
| `gemma-2-9b` | google/gemma-2-9b | dense (21 sliding + 21 full) | 9,24 млрд | зеркало `unsloth/gemma-2-9b` (офиц. gated, 401) |
| `mixtral-8x7b-instruct-v0.1` | mistralai/Mixtral-8x7B-Instruct-v0.1 | MoE (8, 2) | 46,70 млрд / ≈12,88 млрд активных | официальный |

Для каждого варианта сохранены `source`: URL config.json, URL API, ревизии (sha), дата
проверки, признак `public`/`mirror-public` и примечание. Параметры/лицензии/ревизии взяты из
API Hugging Face (`safetensors.total`, `cardData.license`, `sha`, `lastModified`). Для
gated-моделей официальный config.json вернул HTTP 401; архитектура взята из публичного
зеркала, а параметры и лицензия — из официального API. Head_dim у Mistral/Mixtral в config
не задан и вычислен как `hidden_size / num_attention_heads = 128`. У Gemma 2
`tie_word_embeddings` отсутствует, но по фактическому числу параметров эмбеддинги связаны
(отмечено в примечании). Активные параметры MoE — оценка по config
(`total − (experts − topK) × layers × 3 × hidden × moe_intermediate`), помечена
`activeEstimated: true`.

## 5. API

Регистрация: `registerCalculatorRoutes(router, config)` в `server/calculator/routes.ts`
(подключено в `server/app.ts`).

### `GET /api/calculator/variants`

```json
{
  "engine": "dequant-reference",
  "engineLabel": "dequant-reference — справочная оценка dequant.io",
  "catalog": { "checkedAt": "2026-12-18", "variants": [], "quantizations": [], "backends": [], "storageTypes": [], "operatingSystems": [], "streamingModes": [], "notes": [] },
  "magnitude": { "engine": "magnitude", "available": false, "status": "unavailable", "commit": "7132818c…", "license": "Apache-2.0", "reason": "…", "checks": [], "build": {}, "binary": {}, "readyForAssess": false, "missingForAssess": [], "invocation": {}, "checkedAt": "…", "notes": [] },
  "notes": []
}
```

### `POST /api/calculator/assess`

Тело — `CalculatorInput`:

```json
{
  "variantId": "qwen3-8b",
  "quantizationId": "q4_k_m",
  "contextTokens": 8192,
  "hardware": { "os": "windows", "vramGB": 12, "ramGB": 32, "cpuCores": 8, "storageType": "nvme", "freeDiskGB": 200 },
  "runtime": { "backend": "llama.cpp", "streaming": "auto" }
}
```

Допустимые значения: `os`: `windows|linux|macos`; `storageType`: `nvme|ssd|hdd|emmc|network`;
`backend`: `llama.cpp|ollama|lm-studio|vllm|mlx`; `streaming`: `auto|off|mmap|expert-stream`
(по умолчанию `auto`). Отсутствующие поля допустимы — они попадут в `missing` и дадут
`verdict: "insufficient_data"`; неизвестные id и неверные типы — HTTP 400.

Ответ 200 — `CalculatorResult`:

- `engine: "dequant-reference"`, `engineLabel`, `isMagnitude: false`, `magnitudeUsed: false`,
  `magnitude` (статус адаптера), `source` (описание движка/дисклеймер), `assumptions`.
- `verdict`: `fits | fits_with_offload | does_not_fit | insufficient_data | unsupported`;
  `verdictLabel`, `summary`.
- `model`: вариант, квантование, `weightsBytes`, `activeWeightBytes`, `kvCacheBytes`,
  `stateBytes`, `moe` (для MoE), `source`.
- `memory`: `breakdown` (веса/KV/состояние/накладные расходы/итого), `domains` (vram/ram/disk:
  `capacityBytes`, `requiredBytes`, `remainingBytes`, `sharePercent`, `status`, `items`, `note`),
  `loadPeak` (диск/RAM/VRAM), `note`.
- `placement`: `mode` (`gpu|cpu|unified|gpu+ram`), `label`, `vramWeightBytes`,
  `ramWeightBytes`, `kvDomain`, `notes` (нет при `does_not_fit`).
- `bottleneck`: `resource` (`vram|ram|disk|none`), `title`, `detail`.
- `streaming`: `requested`, `requestedLabel`, `mmap`, `partialOffload`, `expertOffloadToRam`,
  `expertStreamFromDisk` (каждый `{ supported, reason }`), `used`, `notes`.
- `improvements[]`: `{ id, kind, title, detail, recommended }`.
- `missing[]`: `{ field, label, hint }`; `blockers[]`: `{ code, message }`.
- `warnings[]`, `speed: { available: false, label, reason, note }`, `generatedAt`.

Ошибки: `400 { error: { code, message, field?, allowed? } }` — `invalid_body`, `invalid_json`,
`invalid_input`, `unknown_variant`, `unknown_quantization`, `unknown_backend`. Ошибки Magnitude
не влияют на расчёт: `verdict` и `magnitude` независимы. `Cache-Control: no-store`.

## 6. Страница `/calculator`

`src/pages/CalculatorPage.tsx` + `src/pages/CalculatorPage.css`, компоненты
`src/components/Calculator/{CalculatorResult,MagnitudeCard}.tsx`.

- Форма: модель (dense/MoE), квантование (фильтруется по формату backend), контекст (число +
  ползунок, живой расчёт KV-кэша), ОС, VRAM, RAM, ядра CPU, тип и свободное место накопителя,
  backend, режим потоковой загрузки.
- Состояния: загрузка, ошибка (400/сеть/валидация), «Недостаточно данных» со списком полей,
  несовместимость, нехватка памяти/диска, успешный расчёт; разбивка памяти, пик загрузки,
  размещение, узкое место, улучшения, предупреждения, источник и допущения, статус Magnitude.
- API: `GET /api/calculator/variants` при загрузке (индикатор «API подключён / недоступен»),
  `POST /api/calculator/assess` при отправке; при недоступном API (сеть, 404/5xx, неожиданный
  ответ) — локальный расчёт тем же движком с явным сообщением, что сервер не подключён, а
  статус Magnitude не проверялся. Ошибки 400 показываются как ошибка ввода, без подмены.
- Явная маркировка: бейдж «dequant-reference · не Magnitude», карточка Magnitude с причиной,
  ревизией и лицензией; скорость — «Скорость не выводится: нет измерений».
- Доступность/адаптив: подписи и `aria-describedby`, `role="status"`/`aria-live` для итога,
  `role="alert"` для ошибок, `aria-busy` на форме, фокус-состояния, 360/768/1440, обе темы
  (переменные проекта + `data-theme='winter'`), `prefers-reduced-motion`.

## 7. Тесты и проверки

```sh
node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/calculator.test.ts"
npx tsc -p tsconfig.server.json --noEmit
npx tsc -p tsconfig.app.json --noEmit
```

`server/tests/calculator.test.ts` (30 тестов): каталог и формулы; успешный расчёт; нехватка
памяти; нехватка диска; «Недостаточно данных» и валидация; dense vs MoE; контекст/KV-кэш;
потоковая загрузка (mmap, RAM-offload, expert-stream, сетевой накопитель, HDD); запрет
выдумывания скорости; адаптер Magnitude (нет бинарника/тулчейна, отсутствующий бинарник,
`--help` подтверждён/мусор/код/таймаут, зависший runner, реальный таймаут дочернего
процесса, безопасный разбор, `assess` с GGUF/измерениями и без, ошибки); API через
`startRouterServer` (варианты, assess, 400, реальный вызов `node --help` в роли бинарника);
конфигурация.

Браузерные проверки страницы (Chrome DevTools Protocol, без внешних зависимостей):

```sh
# собрать приложение во временный каталог, не трогая dist/
npx vite build --outDir .tmp/calc-dist --emptyOutDir
# собственный probe: fallback без API, реальный server/index.ts, состояния, 360/768/1440,
# обе темы, overflow, фокус-состояния; скриншоты — scripts/e2e/calculator/artifacts/
node scripts/e2e/calculator/probe.mjs
# проектный E2E-сценарий (если зарегистрирован в scripts/e2e/run.mjs)
node scripts/e2e/run.mjs --only=calculator --server=app --no-screenshots
```

Результаты на момент сдачи: `probe.mjs` — все проверки пройдены; проектный сценарий —
`--server=app`: 76/76, статическая раздача (fallback): 78/78. Артефакты probe — в
`scripts/e2e/calculator/artifacts/`.

## 8. Ограничения и что осталось

- **Работает:** справочная оценка `dequant-reference` (сервер + локальный fallback), API,
  страница, каталог из реальных config.json, статус Magnitude, тесты.
- **Подготовлено, но не проверено на реальном оборудовании:** адаптер Magnitude (`assess`)
  — проверен только с внедрённым runner и реальным `--help`/таймаутом; реальный запуск
  `magnitude-assess` невозможен без Rust 1.91.1, собранного бинарника, GGUF-весов и kernel
  cache. Формулы памяти — оценка; абсолютные значения накладных расходов и KV — допущения,
  не измерения; реальный запуск на машине может отличаться (фрагментация, драйвер, backend).
- **Не делается намеренно:** прогноз токенов/с; потоковая загрузка экспертов с диска;
  подкачка ОС как «помещается»; автозагрузка весов; платные API; публикация.
- **Осталось:** при появлении Rust-сборки — прогнать `magnitude-assess --topology` и
  `--context` на реальной машине, сравнить с `dequant-reference` и подключить реальный
  результат Magnitude отдельным блоком (не смешивая с оценкой); при необходимости —
  расширить каталог и уточнить накладные расходы по замерам.
