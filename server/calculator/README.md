# Локальный калькулятор dequantLabs: Magnitude 0.3.28 и dequant-reference

Страница `/calculator` отвечает на вопрос «поместится ли модель на этот компьютер» в двух режимах:

| Вкладка | Движок | Что это | Для кого |
| --- | --- | --- | --- |
| **«Настоящий расчёт»** | Magnitude 0.3.28 (локальный CLI + сервис) | Реальные данные `magnitude hardware/devices/models recommend/show`, вердикты `Fits`/`DoesNotFit`/`Unsupported`, память, контекст, размещение и оценка скорости **Magnitude для этого ПК** | Видеокарта «этот ПК» |
| **«Справочный расчёт»** | `dequant-reference` (собственная формула dequantLabs) | Прозрачная оценка по архитектуре из `config.json` и введённым VRAM/RAM/диску/backend; скорость не выводится | Произвольная конфигурация, а также Qwen3/Mixtral/Llama 3.1/Mistral 7B/Gemma 2, которые Magnitude 0.3.28 не запускает |

Внутри вкладки «Настоящий расчёт» выбор **другой видеокарты** (RTX 4060 8 ГБ, RTX 3060 12 ГБ, RTX 4070 12 ГБ, RTX 4080 16 ГБ, RTX 4090 24 ГБ, RX 7800 XT 16 ГБ, «Без видеокарты (CPU)») переключает ответ сервера на `mode: 'reference'`: Magnitude считает только для этого ПК, поэтому для чужой видеокарты показывается **справочная оценка `dequant-reference`** с явной маркировкой «не Magnitude». Она не смешивается с результатом Magnitude.

---

## 1. Magnitude 0.3.28: что реально считается и откуда данные

На этом ПК установлен и запущен Magnitude **0.3.28** (Desktop + CLI):

- CLI: `C:\Users\vladk\AppData\Local\Programs\Magnitude CLI\magnitude.exe` (поиск: env `MAGNITUDE_CLI_BIN` → установка по умолчанию → `magnitude` в `PATH`);
- сервис: `http://127.0.0.1:10100` (`/health` отдаёт версию, состояние и оборудование; `/inference/v1` — OpenAI-совместимый локальный endpoint, калькулятор его **не** вызывает);
- поддерживаемые семейства (по `magnitude models families --json`): Qwen 3.5–4 (`qwen35`, `qwen35moe`, `qwen4exp`), Gemma 4 (`gemma4`), LFM 2.5/3 (`lfm2`, `lfm2moe`, `lfm3`), Nemotron 3/3.5 (`nemotron_h_moe`), Muse Glimmer (`muse-glimmer`), Inkling 2 (`inkling2`, `inkling2_loop`), DeepSeek V4.1 (`deepseek41`), GLM-5.3 Flash (`glm5-next`), Amazon Ergo (`ergo`);
- **Qwen3 (`qwen3`), Mixtral, Llama 3.1, Mistral 7B, Gemma 2 Magnitude 0.3.28 не поддерживает** — `models show` возвращает `_tag: "Unsupported"` с причиной `no registered model family recognizes architecture "qwen3"` и т.п. Для них остаётся только справочная оценка `dequant-reference` (она не выдаётся за Magnitude).

### Какие команды CLI вызываются

Только read-only/диагностические:

| Команда | Где используется |
| --- | --- |
| `magnitude --version` | статус (если `/health` недоступен) |
| `magnitude hardware --json` | обзор: CPU, RAM, свободная память, накопитель, акселераторы |
| `magnitude devices list --json` | обзор: обнаруженные GPU, VRAM, backend, активность |
| `magnitude models recommend --json` | обзор: рекомендованные модели для этого ПК (8 шт. на этом ПК) |
| `magnitude models families --json` | обзор: поддерживаемые семейства/архитектуры |
| `magnitude models show "<owner/repo>" --json` | `GET /model`, `POST /assess`: все квантования, память, размещение, скорость |
| `magnitude models show "<полный model ID>" --json` | fallback для рекомендованных моделей, у которых `show <repo>` вернул пустой список квантований (см. ниже) |
| `magnitude models search "<query>" --limit N --json` | поиск по Hugging Face для поля «Другой репозиторий» |

**Никогда не вызываются:** `models pull`, `models load`, `models stop`, `models rm`, `models cancel`, `models drafter`, `models context`, `models hide/unhide`, `devices set`, `update`, `serve`, `app`, `hf`, `connections`. Модели не скачиваются и не загружаются; инференс не запускается.

### Что именно реально считается Magnitude

- `hardware`, `devices`, `recommend`, `show` — реальные JSON-ответы локального CLI Magnitude 0.3.28 с этого ПК.
- Вердикт квантования — `_tag` из `assessment`: `Fits`, `DoesNotFit` (с `shortfall.contextLength` и `deficitBytes`), `Unsupported` (с `reasons`/`detail`).
- Память: `memory.breakdown` (веса/контекст/накладные), `memory.totalRequiredBytes`, `memory.requiredSystemMemoryBytes`.
- Контекст: `profile.contextLength` (профильный максимум) и `served.contextLength` (обслуживаемый на этом ПК).
- Размещение: `placement.deviceBytes/hostBytes/diskBytes/lookupDiskBytes`; резидентность `residency._tag` (`Resident`/`Streamed`) и `bank` (эксперты/слоты/холодные эксперты).
- Скорость: `residency.performance.samples[]` (`estimatedTokensPerSecond`/`tokensPerSecond` по `contextTokens`), `_tag: Estimated`; при наличии — `floorPerformance`. **Это оценка Magnitude по измерениям на этом ПК, а не замер генерации.** В ответе и UI это явно указано.
- Рекомендованный квант — `versions[].recommended` / `recommendedVersion`; для рекомендованных моделей — `models recommend` (поле `recommendedQuant`).

### Особенности реальных данных Magnitude 0.3.28

- `models show "<owner/repo>"` для `ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-GGUF` (рекомендованная Magnitude модель) возвращает пустой `inspection.versions`. Адаптер делает fallback: берёт `rungs` (полные model ID) из `models recommend --json` и вызывает `models show "<model ID>" --json` для каждого rung (параллельно); версии собираются из одиночных ответов `{model: {...}}`. В ответе и UI это поясняется (`notes`, «rungs»). `recommendedVersion` = `IQ2_S`.
- `models recommend` для рекомендованных моделей содержит только выбранный Magnitude квант; полный список квантований даёт только `models show`.
- `models show` может отвечать медленно (на этом ПК: Qwen3.5-4B ≈ 5 с, Qwen3.6-35B ≈ 6–10 с, Inkling-2-Mini ≈ 10–23 с, Qwen4 35B через `magnitudedev/…` ≈ 16 с). Таймаут по умолчанию — 40 с (`MAGNITUDE_CLI_TIMEOUT_MS`), для `show` — `MAGNITUDE_SHOW_TIMEOUT_MS` (по умолчанию равен общему). Очень большие репозитории (например, `unsloth/Qwen4-35B-A3B-GGUF` — ≈ 65 с) могут не успеть: вернётся `504 magnitude_timeout` без выдуманных данных.

---

## 2. Адаптер `server/calculator/magnitude-local.ts`

Изолированный адаптер с DI для тестов:

```ts
createMagnitudeCliAdapter(options?): MagnitudeCliAdapter
  status()   // доступность CLI/сервиса, версия, причина
  overview() // hardware + GPU + пресеты + рекомендованные модели + семейства
  model(repo) // все квантования и оценки (`models show`, fallback rungs)
  search(q, limit)
  clearCache()
```

- Запуск CLI — `child_process.execFile` с таймаутом, `windowsHide`, ограничением вывода (8 МБ). Для тестового CLI: если путь в `MAGNITUDE_CLI_BIN` оканчивается на `.js/.mjs/.cjs`, он запускается текущим Node (`process.execPath`); `.cmd/.bat` на Windows — через `cmd.exe /d /s /c` с экранированием аргументов.
- Разрешение пути: `MAGNITUDE_CLI_BIN` → `%LOCALAPPDATA%\Programs\Magnitude CLI\magnitude.exe` (Windows) / `~/.local/bin/magnitude` (POSIX) → сканирование `PATH`. Если `MAGNITUDE_CLI_BIN` задан, но файла нет — fallback на автопоиск **не** делается: статус `available:false` с точной причиной.
- Статус: `/health` сервиса (`MAGNITUDE_SERVICE_URL`, по умолчанию `http://127.0.0.1:10100`; `MAGNITUDE_SERVICE_PROBE=0` отключает проверку — используется в тестах) и/или `--version`. `available:true` только если CLI найден, отвечает и (при включённой проверке) сервис отвечает. В тестах сервис подменяется `fetchImpl`/отключается.
- Кэш: 20 с по умолчанию (`MAGNITUDE_CACHE_TTL_MS`, допустимо 10–30 с), ключи `status`, `cli:hardware`, `cli:recommend`, `cli:devices`, `cli:families`, `cli:show:<ref>`, `cli:search:<q>:<n>`; in-flight запросы объединяются. `PATCH`-инвалидации нет — TTL; `clearCache()` для тестов/диагностики.
- Безопасный разбор: `parseJsonDocument` допускает BOM и предупреждения вокруг JSON, не принимает HTML/мусор; ошибки CLI (`{error:{code,message}}` в stderr) превращаются в `MagnitudeCliError` (`model_not_found`, `invalid_reference`, `cli_unavailable`, `cli_timeout`, `cli_failed`, `cli_bad_json`) и не роняют сервер.
- Ошибки `models show` для неизвестного репозитория (`model_repository_not_found`) → `404 magnitude_model_not_found`; `invalid_model_reference` → `400`.
- Экспортируемые парсеры (`parseHardwarePayload`, `parseShowPayload`, `parseRecommendPayload`, `parseFamiliesPayload`, `parseSearchPayload`, `parseAssessment`, `parseJsonDocument`, `parseVersionText`) покрыты тестами на компактных фикстурах в `server/tests/fixtures/magnitude/`.

### Переменные окружения

| Переменная | Назначение | По умолчанию |
| --- | --- | --- |
| `MAGNITUDE_CLI_BIN` | путь к CLI Magnitude (или тестовому `.js`-скрипту) | автопоиск |
| `MAGNITUDE_SERVICE_URL` | адрес локального сервиса Magnitude | `http://127.0.0.1:10100` |
| `MAGNITUDE_SERVICE_PROBE` | `0`/`false` — не проверять `/health` | `1` |
| `MAGNITUDE_CACHE_TTL_MS` | TTL кэша, мс | `20000` |
| `MAGNITUDE_CLI_TIMEOUT_MS` | таймаут команд CLI, мс | `40000` |
| `MAGNITUDE_SHOW_TIMEOUT_MS` | таймаут `models show`, мс | = общий |
| `MAGNITUDE_VERSION_TIMEOUT_MS` | таймаут `--version`, мс | `8000` |
| `MAGNITUDE_HEALTH_TIMEOUT_MS` | таймаут `/health`, мс | `1500` |

Старый адаптер `server/calculator/magnitude.ts` (`magnitude-assess --device ... --kernels ... TARGET.gguf`) и его переменные `MAGNITUDE_ASSESS_*` сохранены без изменений: `GET /api/calculator/variants` по-прежнему отдаёт его статус в блоке `magnitude` (для совместимости и старых тестов). Настоящий статус Magnitude 0.3.28 — в `/api/calculator/magnitude/status` и `/overview`, и именно его показывает карточка Magnitude в UI.

---

## 3. API

Регистрация: `registerCalculatorRoutes(router, config, deps?)` в `server/calculator/routes.ts` (подключено в `server/app.ts`). `deps.magnitudeCli` — только для тестов (DI); в продакшене адаптер создаётся из окружения.

### Старые эндпоинты (контракт не изменён)

- `GET /api/calculator/variants` — `{ engine:'dequant-reference', engineLabel, catalog, magnitude: <статус magnitude-assess>, notes }`.
- `POST /api/calculator/assess` — `CalculatorResult` (`engine:'dequant-reference'`, `isMagnitude:false`, `magnitudeUsed:false`, `speed.available:false`).
- Оба не вызывают новый Magnitude CLI (проверено тестом: 0 вызовов runner'а).

### `GET /api/calculator/magnitude/status`

```json
{
  "engine": "magnitude",
  "available": true,
  "version": "0.3.28",
  "reason": "CLI Magnitude 0.3.28 найден (...); сервис Magnitude отвечает на http://127.0.0.1:10100.",
  "cli": { "resolved": true, "path": "C:\\...\\magnitude.exe", "source": "install" },
  "service": { "url": "http://127.0.0.1:10100", "probed": true, "running": true, "version": "0.3.28", "backend": "cuda", "gpuName": "NVIDIA GeForce RTX 3070 Laptop GPU" },
  "cliVersion": "0.3.28",
  "checkedAt": "…"
}
```

`available:false` (CLI не найден, `--version`/`/health` не отвечают) — с человекочитаемой причиной. `Cache-Control: no-store`.

### `GET /api/calculator/magnitude/overview`

```json
{
  "engine": "magnitude",
  "available": true,
  "version": "0.3.28",
  "reason": null,
  "status": { "...": "как /status" },
  "hardware": {
    "platform": "Windows", "platformLabel": "Windows",
    "cpu": "AMD Ryzen 7 5800H with Radeon Graphics",
    "cpuCores": 8, "logicalCpus": 16,
    "ramBytes": 16535937024, "ramGB": 15.4,
    "systemFreeBytes": 1314587456, "systemFreeGB": 1.22,
    "diskFreeBytes": 239713559007, "diskFreeGB": 223.25,
    "gpus": [{ "id": "local:0", "label": "NVIDIA GeForce RTX 3070 Laptop GPU · 7,8 ГБ — этот ПК", "name": "NVIDIA GeForce RTX 3070 Laptop GPU", "vramGB": 7.83, "vramBytes": 8407482368, "backends": ["cuda"], "kind": "local", "local": true, "active": true }],
    "activeGpu": "NVIDIA GeForce RTX 3070 Laptop GPU",
    "deviceSelectionMode": "automatic"
  },
  "gpuPresets": [
    { "id": "local:0", "local": true, "kind": "local", "label": "… — этот ПК", "vramGB": 7.83 },
    { "id": "preset:rtx-4060-8gb", "local": false, "kind": "preset", "label": "NVIDIA GeForce RTX 4060 · 8 ГБ — другая видеокарта", "vramGB": 8 },
    { "id": "preset:rtx-3060-12gb", "local": false, "kind": "preset", "vramGB": 12 },
    { "id": "preset:rtx-4070-12gb", "local": false, "kind": "preset", "vramGB": 12 },
    { "id": "preset:rtx-4080-16gb", "local": false, "kind": "preset", "vramGB": 16 },
    { "id": "preset:rtx-4090-24gb", "local": false, "kind": "preset", "vramGB": 24 },
    { "id": "preset:rx-7800-xt-16gb", "local": false, "kind": "preset", "vramGB": 16 },
    { "id": "preset:cpu", "local": false, "kind": "cpu", "vramGB": 0, "label": "Без видеокарты (CPU) — справочная оценка" }
  ],
  "recommendedModels": [
    {
      "id": "qwen4-35b-a3b", "base": "qwen4-35b-a3b",
      "repo": "ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-GGUF",
      "name": "Qwen4 35B-A3B", "developer": "Alibaba", "developerCountry": "CN", "license": "apache-2.0",
      "description": "…", "sourceUrl": "https://huggingface.co/…",
      "architecture": "qwen4exp", "params": { "total": 35000000000, "active": 3000000000 },
      "recommendedQuant": "IQ2", "recommendedModelId": "hf:…IQ2_S-00001-of-00002.gguf",
      "meetsTarget": true, "rungs": ["hf:…"],
      "assessment": { "tag": "Fits", "servedContext": 98304, "residency": { "tag": "Streamed", "samples": [ … ] }, "breakdown": { … }, "placement": { … } }
    }
  ],
  "families": [{ "name": "Qwen 3.5–4", "developer": { "lab": "alibaba", "name": "Alibaba", "country": "CN" }, "architectures": ["qwen35", "qwen35moe", "qwen4exp"], "status": "Supported" }],
  "supportedArchitectures": ["qwen35", "…"],
  "notes": ["…"],
  "checkedAt": "…"
}
```

Если CLI/сервис/данные недоступны: HTTP 200, `available:false`, `reason`, `hardware:null`, `recommendedModels:[]`, `gpuPresets` = только статические пресеты. UI показывает экран «Настоящий расчёт Magnitude недоступен» и оставляет справочный расчёт.

### `GET /api/calculator/magnitude/model?repo=<owner/repo>`

Реальные оценки всех квантований из `models show`:

```json
{
  "engine": "magnitude", "available": true, "version": "0.3.28",
  "repo": "unsloth/Qwen3.5-4B-GGUF",
  "model": {
    "repo": "unsloth/Qwen3.5-4B-GGUF", "name": "Qwen3.5 4B", "developer": "Alibaba", "license": "apache-2.0",
    "sourceUrl": "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF",
    "commit": "e87f176479d0855a907a41277aca2f8ee7a09523", "variantOf": "hf:unsloth/Qwen3.5-4B-MTP-GGUF/…",
    "architecture": null, "params": null,
    "supported": true, "unsupportedArchitectures": [],
    "referenceVariantId": null
  },
  "versions": [
    {
      "label": "Q8_0", "modelId": "hf:unsloth/Qwen3.5-4B-GGUF/Qwen3.5-4B-Q8_0.gguf",
      "files": ["Qwen3.5-4B-Q8_0.gguf"], "sizeBytes": 4482403488, "downloadBytes": 5154827104,
      "recommended": true,
      "referenceQuantizationId": null, "referenceQuantizationApproximate": false,
      "assessment": {
        "tag": "Fits", "fits": true, "doesNotFit": false, "unsupported": false,
        "profileContext": 262144, "servedContext": 65536,
        "totalRequiredBytes": 9779851209, "requiredSystemMemoryBytes": 1503623205,
        "breakdown": { "weightsBytes": 5199268256, "contextBytes": 1810316896, "overheadBytes": 2770266057 },
        "residency": { "tag": "Resident", "bank": null, "performanceTag": "Estimated", "samples": [{ "contextTokens": 25000, "tokensPerSecond": 181.19 }], "floorSamples": [] },
        "placement": { "deviceBytes": 5818028032, "hostBytes": 0, "diskBytes": 0, "lookupDiskBytes": 0 },
        "shortfall": null, "unsupportedReasons": [], "detail": null
      }
    }
  ],
  "recommendedVersion": "Q8_0", "selectedVersion": "Q8_0",
  "drafters": [{ "name": "Magnitude DFlash for Qwen3.5 4B", "method": "DFlash", "memoryBytes": 1859067018, "onThisComputer": true }],
  "projector": { "path": "mmproj-F16.gguf", "sizeBytes": 672423616 },
  "source": { "kind": "magnitude-cli", "cliVersion": "0.3.28", "command": "magnitude models show unsloth/Qwen3.5-4B-GGUF --json", "serviceUrl": "http://127.0.0.1:10100", "note": "…" },
  "notes": ["…"], "checkedAt": "…"
}
```

- `Fits` содержит `breakdown`, `residency`, `placement`; `DoesNotFit` — `totalRequiredBytes` и `shortfall` (`contextLength`, `deficitBytes`), без breakdown/placement; `Unsupported` — `unsupportedReasons` (`Architecture`/`Tokenizer`) и `detail`.
- `referenceVariantId` — вариант справочного каталога dequant-reference, если модель есть в каталоге (Qwen3, Qwen3-30B-A3B, Qwen3-235B-A22B, Llama 3.1 8B, Mistral 7B, Gemma 2 9B, Mixtral 8x7B). `referenceQuantizationId` — ближайшее квантование каталога (`Q5_0` → `q5_k_m` с `referenceQuantizationApproximate:true`, `UD-Q4_K_XL` → `q4_k_m` и т.п.).
- Ошибки: `400 invalid_repo` (не `owner/repo`), `404 magnitude_model_not_found`, `503 magnitude_unavailable`, `504 magnitude_timeout`, `502 magnitude_bad_output/magnitude_cli_failed`.
- `rungs`-fallback включается, только если `inspection.versions` пуст и репозиторий есть в `recommend` (см. §1); в `notes` появляется пояснение.

### `GET /api/calculator/magnitude/search?q=<query>&limit=6`

`q` — 2–80 символов (буквы/цифры/пробел/`. _ + - /`), `limit` 1–10 (по умолчанию 6). Ответ `{ engine:'magnitude', available:true, version, query, results: [{ repo, name, uploader, developer, architecture, downloads, gated, quant, verdict, servedContext, sizeBytes }], notes, checkedAt }`. Ошибки: `400 invalid_query`, `503`, `504`, `502`.

### `POST /api/calculator/magnitude/assess`

Тело: `{ "repo": "owner/repo", "version": "Q8_0"?, "gpu": "local:0" | "preset:rtx-4090-24gb" | "preset:cpu" | … }`. `version` и `gpu` необязательны: по умолчанию — рекомендованный квант и активная видеокарта этого ПК.

**Локальная видеокарта** (`gpu` не задан, `local`, `this-pc`, `local:N` из `overview.hardware.gpus`) → `mode:'magnitude'`:

```json
{
  "mode": "magnitude", "engine": "magnitude", "isMagnitude": true, "version": "0.3.28",
  "repo": "unsloth/Qwen3.5-4B-GGUF",
  "model": { "…": "MagnitudeModelInfo" },
  "versionInfo": { "label": "Q8_0", "modelId": "hf:…", "files": ["…"], "sizeBytes": 4482403488, "downloadBytes": 5154827104, "recommended": true },
  "assessed": { "…": "MagnitudeVersionAssessment: tag, servedContext, breakdown, residency, placement, shortfall, unsupportedReasons…" },
  "verdict": "fits", "verdictLabel": "Помещается",
  "recommendation": "Magnitude рекомендует для этого ПК квант Q8_0. Размещение: в VRAM 5,42 ГБ, в RAM 0 ГБ, на диске 0 ГБ.",
  "speed": { "available": true, "tag": "Estimated", "samples": [{ "contextTokens": 25000, "tokensPerSecond": 181.19 }], "floorSamples": [], "note": "Оценка Magnitude по измерениям на этом ПК, не замер генерации: …" },
  "gpu": { "id": "local:0", "label": "… — этот ПК", "local": true, "vramGB": 7.83, "backends": ["cuda"], "active": true },
  "localGpu": { "name": "NVIDIA GeForce RTX 3070 Laptop GPU", "vramGB": 7.83 },
  "source": { "kind": "magnitude-cli", "cliVersion": "0.3.28", "command": "magnitude models show … --json", "serviceUrl": "http://127.0.0.1:10100", "note": "…" },
  "notes": ["Magnitude считает только для этого ПК: …", "Скорость — оценка Magnitude…", "…"],
  "checkedAt": "…"
}
```

`verdict`: `fits` / `does_not_fit` / `unsupported`; `verdictLabel`: «Помещается» / «Не помещается» / «Не поддерживается». Для `DoesNotFit` в `assessed.shortfall` — `contextLength`/`deficitBytes`; для `Unsupported` — `unsupportedReasons` и `detail`. Для `Qwen3` локально: `mode:'magnitude'`, `verdict:'unsupported'`, `isMagnitude:true`, `recommendation` отсылает к справочному расчёту dequant-reference.

**Другая видеокарта / CPU** (пресет из `gpuPresets`, `local:false`) → HTTP 200, `mode:'reference'`, `engine:'dequant-reference'`, `isMagnitude:false`:

```json
{
  "mode": "reference", "engine": "dequant-reference", "isMagnitude": false,
  "note": "Magnitude считает только для этого ПК; для выбранной видеокарты — справочная оценка dequant-reference (не Magnitude).",
  "repo": "…", "model": { "…": "MagnitudeModelInfo" }, "versionInfo": { "…": "…" },
  "gpu": { "id": "preset:rtx-3060-12gb", "label": "NVIDIA GeForce RTX 3060 · 12 ГБ — другая видеокарта", "local": false, "vramGB": 12, "kind": "preset" },
  "localGpu": { "name": "NVIDIA GeForce RTX 3070 Laptop GPU", "vramGB": 7.83 },
  "reference": { "kind": "catalog" | "generic" | "unavailable", "…": "…" },
  "source": { "engine": "dequant-reference", "description": "…" },
  "notes": ["…"], "checkedAt": "…"
}
```

- `kind: 'catalog'` — модель и квантование есть в справочном каталоге (например, `Qwen/Qwen3-8B-GGUF` + `Q4_K_M`): используется существующий движок `dequant-reference` (`assessNormalized`) с VRAM выбранной видеокарты, RAM/диском этого ПК, `llama.cpp`, `streaming:auto`, контекстом `servedContext ?? profileContext`. Поля: `variantId`, `quantizationId`, `quantizationApproximate`, `contextTokens`, `result: CalculatorResult` (полный старый контракт, `engine:'dequant-reference'`, `isMagnitude:false`, `speed.available:false`).
- `kind: 'generic'` — модель вне справочного каталога (Qwen3.5/4, Gemma 4, LFM, Inkling, Nemotron и т.д.): `estimate: MagnitudeReferenceEstimate` (см. §4).
- `kind: 'unavailable'` — Magnitude не поддерживает модель, а в справочном каталоге её нет: `reason`, `hintVariantId`, `hintQuantizationId`.

Ошибки: `400 invalid_body/invalid_repo/invalid_version/invalid_gpu/unknown_gpu/unknown_magnitude_version` (с `allowed`), `404 magnitude_model_not_found`, `422 magnitude_no_versions`, `503 magnitude_unavailable`, `504`, `502`.

---

## 4. Справочная оценка для другой видеокарты (`src/lib/calculator/magnitudeReference.ts`)

Magnitude считает только для этого ПК, поэтому для чужой видеокарты `dequant-reference` пересчитывает **ёмкость**, а не заново считает модель движком Magnitude. Все правила перечислены в `MAGNITUDE_REFERENCE_RULES` и возвращаются в `assumptions` (и показываются в UI):

1. Magnitude считает только для этого ПК; для выбранной (другой) видеокарты это справочная оценка dequant-reference, а не расчёт Magnitude.
2. Потребность в памяти (веса, контекст, накладные) — из реальной оценки Magnitude для этого ПК (`models show`); для другой видеокарты она не пересчитывается движком Magnitude.
3. Если всей потребности хватает в VRAM выбранной видеокарты → «помещается в VRAM».
4. Если Magnitude на этом ПК считает, что модель помещается, а выбранная видеокарта не меньше установленной → считаем, что помещается не хуже: `Resident` → в VRAM, `Streamed` → с выгрузкой в RAM.
5. Если выбранная видеокарта меньше установленной, допускается частичная выгрузка в RAM этого ПК: свободно RAM минус системная потребность модели.
6. Если Magnitude на этом ПК считает, что версия не помещается, оценка консервативна: «помещается» только когда всей потребности хватает в VRAM выбранной видеокарты. (Например, BF16 Qwen3.5-4B: `DoesNotFit` на 3070 8 ГБ; на RTX 4090 24 ГБ — помещается, на RTX 4060 8 ГБ — нет.)
7. Режим «Без видеокарты (CPU)»: справочно проверяется размещение в RAM этого ПК (модель + системная потребность); Magnitude такой режим не оценивает.
8. Файл модели должен поместиться на накопителе этого ПК; свободное место проверяется отдельно (не складывается с VRAM/RAM). Нехватка диска → «не помещается», узкое место — накопитель.
9. Скорость для другой видеокарты не оценивается: это не замер и не расчёт Magnitude.

`MagnitudeReferenceEstimate` содержит: `verdict` (`fits | fits_with_offload | does_not_fit | insufficient_data`), `verdictLabel`, `summary`, `placement` (`gpu | gpu+ram | cpu | none`), `required` (`totalBytes`, `weightsBytes`, `contextBytes`, `overheadBytes`, `systemMemoryBytes`, `diskBytes`, `basis`), `local` (GPU/RAM/диск этого ПК), `domains` (VRAM/RAM/диск: capacity/required/remaining/share/status/note), `bottleneck`, `speed.available:false`, `assumptions`, `notes`, `source`. `engine` всегда `'dequant-reference'`, `isMagnitude` отсутствует/ложный.

Для Qwen3/Mixtral/Llama 3.1/Mistral 7B/Gemma 2 при выборе другой видеокарты используется `kind:'catalog'` (существующий движок) — это ровно та же оценка, что на вкладке «Справочный расчёт», с VRAM выбранной видеокарты. Для моделей Magnitude вне справочного каталога — `kind:'generic'`.

---

## 5. UI (`src/pages/CalculatorPage.tsx`, `src/components/Calculator/`)

- Вкладки `role="tablist"`: **«Настоящий расчёт»** (Magnitude 0.3.28, по умолчанию при доступном Magnitude) и **«Справочный расчёт»** (dequant-reference). Стрелки ←/→, Home/End переключают вкладки и переносят фокус; `aria-selected`, `aria-controls`, `role="tabpanel"`, видимый `:focus-visible`.
- При загрузке страница проверяет `/api/calculator/magnitude/overview`: при `available:true` открывается Magnitude, иначе — справочный расчёт (или экран «Настоящий расчёт Magnitude недоступен» с причиной, кнопками «Проверить снова» и «Открыть справочный расчёт»).
- Magnitude-форма: «Видеокарта» (обнаруженная этого ПК + пресеты другой видеокарты/CPU), «Модель Magnitude» (8 рекомендованных с разработчиком/лицензией и рекомендованным квантом + примеры репозиториев), «Другой репозиторий (owner/repo)» + «Показать», поиск через Magnitude, «Квантование (версия Magnitude)» с пометками «рекомендуется», вердиктом и размером, компактная сводка выбранной версии (память, контекст, резидентность, скорость с оговоркой), карточка модели (разработчик, лицензия, ревизия, архитектура, параметры, предупреждение о неподдерживаемой модели, пояснение rungs-fallback).
- Результат `mode:'magnitude'`: бейджи «Magnitude 0.3.28 · не dequant-reference» и «расчёт для этого ПК · GPU»; рекомендация; скорость (сэмплы ток/с по контекстам, floor — в `<details>`, оговорка «не замер генерации»); неподдерживаемая модель (причины, семейства, кнопка в справочный расчёт); shortfall; память/контекст/резидентность/размещение; видеокарта и режим; источник (`magnitude models show … --json`, CLI 0.3.28, сервис), примечания, время проверки.
- Результат `mode:'reference'`: для `catalog` — баннер «Справочная оценка для выбранной видеокарты · dequant-reference · не Magnitude» + существующий `CalculatorResultView` (без карточки Magnitude); для `generic` — отдельная карточка с доменами VRAM/RAM/диск, потребностью модели, правилами и оговоркой «скорость для другой видеокарты не оценивается»; для `unavailable` — объяснение и кнопка в справочный расчёт. Результат Magnitude при смене видеокарты/квантования/модели сбрасывается.
- Справочная вкладка: прежняя форма + поле «Видеокарта (подставить VRAM)» (подставляет VRAM пресета; ручной ввод VRAM остаётся доступным и переключает select в «Вручную»), предупреждение, что Magnitude 0.3.28 не запускает Qwen3 и Mixtral (а также Llama 3.1, Mistral 7B, Gemma 2), карточка `MagnitudeCard` (настоящий статус CLI 0.3.28, кнопка «Открыть настоящий расчёт»; при недоступном API/CLI — «Magnitude недоступен» с ревизией исследования 7132818, лицензией Apache-2.0 и объяснением), fallback расчёта в браузере при недоступном API.
- Доступность/адаптив: подписи `label for`, `aria-describedby`, `role="status"`/`aria-live` для итога, `role="alert"` для ошибок, `aria-busy`, фокус-состояния, 360/768/1440, обе темы (переменные проекта + `data-theme='winter'`), `prefers-reduced-motion` (отключены анимации вкладок/кнопок/спиннеров).

---

## 6. Тесты и проверки

```sh
# новый набор (41 тест; реальный CLI только в smoke-тесте, который skip без Magnitude)
node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/calculator-magnitude.test.ts"
# старый набор (30 тестов) — не изменён и проходит
node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/calculator.test.ts"
# типы
npx tsc -p tsconfig.server.json --noEmit
npx tsc -p tsconfig.app.json --noEmit
# линт изменённых файлов
npx eslint src/components/Calculator src/pages/CalculatorPage.tsx src/lib/calculator/magnitude*.ts server/calculator/magnitude-local.ts server/calculator/routes.ts server/tests/calculator-magnitude.test.ts scripts/e2e/scenarios/calculator.mjs
```

`server/tests/calculator-magnitude.test.ts` (41 тест, без зависимости от установленного Magnitude): `parseJsonDocument`/`parseVersionText`/`resolveMagnitudeCli`/`buildCliInvocation`; реальный `execFile` через временный node-скрипт и реальный таймаут зависшего `models show`; `status` (probe off, `/health` ok, сервис не отвечает, CLI не найден, `--version` падает); `overview` (hardware/GPU/пресеты/8 рекомендованных/семейства, кэш и TTL, ошибка CLI/таймаут, CLI недоступен); `model` (Fits/DoesNotFit/Unsupported, Qwen3.5, Qwen3, Qwen4 rungs-fallback, рекомендуемый квант, скорость/размещение/реф-маппинг, неизвестный repo → `model_not_found`, таймаут, кэш, inflight); `search`; запрет опасных команд (pull/load/rm/stop/update/…); `matchReferenceVariant`/`matchReferenceQuantization`/`buildCatalogReferenceInput`; `estimateMagnitudeReference` (4090/4060/3060/CPU/BF16/нехватка диска/правила); API через `startRouterServer` (status/overview/model/search/assess, коды 400/404/422/503, локальный Magnitude, справочный catalog/generic/unavailable, ошибки, неизменность старых `/variants` и `/assess` и отсутствие вызовов нового CLI с их стороны); smoke на реальный `models show unsloth/Qwen3.5-4B-GGUF` (пропускается, если CLI/сервис недоступны).

Фикстуры — `server/tests/fixtures/magnitude/`: компактные срезы реальных ответов с этого ПК (`hardware.json`, `devices.json`, `families.json`, `recommend.json`, `show-qwen35.json`, `show-qwen3.json`, `show-qwen4-empty.json`, `show-qwen4-rung-iq2.json`, `search-qwen35.json`).

E2E (`scripts/e2e/scenarios/calculator.mjs`, 158 проверок в серверном режиме): новый режим (вкладки, выбор видеокарты/модели/квантования, ручной ввод репозитория и поиск через Magnitude, реальный результат Magnitude, Qwen3 → «Не поддерживается» → справочный расчёт с подстановкой Qwen3 8B/Q4_K_M/VRAM 7,8 ГБ, Qwen3 + другая видеокарта → справочная оценка существующим dequant-reference (`catalog`), другая видеокарта/CPU для модели Magnitude → `generic`, клавиатура вкладок), старые проверки справочного расчёта, fallback без API, темы, 360/768/1440. Результаты на момент сдачи: серверный режим (`--base` на временной сборке + `server/index.ts`, реальный Magnitude 0.3.28) — **158/158** (≈46 с); статическая раздача временной сборки без API (fallback, внешний режим) — **95/95** (≈18 с); полный прогон `--server=app` и `--server=static` с основной сборкой делает lead.

---

## 7. Ограничения и что осталось

- **Magnitude считает только для этого ПК.** Для другой видеокарты/CPU — только справочная оценка `dequant-reference` (не Magnitude), скорость для неё не оценивается.
- **Qwen3, Mixtral, Llama 3.1, Mistral 7B, Gemma 2 не поддерживаются Magnitude 0.3.28** — вкладка Magnitude честно показывает `Unsupported`, для них остаётся справочный расчёт.
- **Скорость Magnitude — оценка по измерениям на этом ПК (`Estimated`), не замер генерации.** Реальная скорость зависит от драйвера, фоновой нагрузки и настроек.
- **Модели не скачиваются и не загружаются.** Для моделей, которых нет локально, `models show` всё равно даёт оценку (Magnitude скачивает только метаданные/план), но инференс не запускается; вывод «помещается» — оценка Magnitude, а не гарантия запуска.
- **Таймауты и медленные репозитории.** `models show` для очень больших репозиториев может занять больше минуты (например, `unsloth/Qwen4-35B-A3B-GGUF` ≈ 65 с); при таймауте возвращается `504`, без выдуманных данных. `models show <repo>` для рекомендованного `ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-GGUF` не возвращает квантований — используется fallback по `rungs` (`models recommend`).
- **`/api/calculator/variants`** по-прежнему отдаёт статус старого бинарника `magnitude-assess` (исследовательский контур), а не нового CLI; UI использует `/magnitude/overview` для настоящего статуса. Старый адаптер `magnitude.ts` и его тесты сохранены.
- **Историческая справка:** изначально Magnitude исследовался по репозиторию `magnitudedev/magnitude` (Apache-2.0, ревизия `7132818c0645d32422e8725c2b9d71d71d10bbe3`, Rust-workspace `inference/`, `magnitude-assess`). Этот контур остался в `magnitude.ts`/`/variants`/`MagnitudeCard` (ревизия 7132818), но реальный расчёт теперь идёт через установленный Magnitude 0.3.28. Исходники Magnitude в dequantLabs не копировались.
- **Не проверено в этой задаче:** одновременная работа с несколькими GPU (несколько `local:N` в селекте поддержаны, но на этом ПК один GPU); реальный `--server=static`/`--server=app` полный прогон с основной сборкой (делает lead); `scripts/e2e/calculator/probe.mjs` (вне зоны записи) написан под старую страницу без вкладок и требует обновления/не используется.
