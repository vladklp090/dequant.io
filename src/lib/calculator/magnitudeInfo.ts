/**
 * Сведения о Magnitude, общие для серверного адаптера и клиентского fallback.
 *
 * Magnitude (https://github.com/magnitudedev/magnitude, Apache-2.0) на ревизии
 * 7132818c0645d32422e8725c2b9d71d71d10bbe3 — отдельный Rust-проект. Наш код
 * не включает его исходники и не выдаёт оценку dequant-reference за его
 * результат. Полное исследование — в server/calculator/README.md.
 */

export const MAGNITUDE_COMMIT = '7132818c0645d32422e8725c2b9d71d71d10bbe3'
export const MAGNITUDE_COMMIT_SHORT = MAGNITUDE_COMMIT.slice(0, 7)
export const MAGNITUDE_LICENSE = 'Apache-2.0' as const
export const MAGNITUDE_REPOSITORY = 'https://github.com/magnitudedev/magnitude'
export const MAGNITUDE_TOOLCHAIN = '1.91.1'

export const MAGNITUDE_USAGE =
  'magnitude-assess --device auto|metal|cuda|vulkan|cpu --kernels DIR [--storage DIR] [--seconds 10] [--depths 25000,50000,75000] [--sequences 1] [--breakdown] [--method auto|plain] [--weight-cap BYTES | --device-room BYTES] [--context TOKENS] (--topology | TARGET.gguf[,[PROJECTOR.gguf][,DRAFT.gguf]]...)'

export const MAGNITUDE_BUILD_NOTE =
  'Rust-workspace inference/ (toolchain 1.91.1, 606 пакетов в Cargo.lock, нативные backend’ы CPU/Metal/CUDA/Vulkan). Оценка выполняется бинарником magnitude-assess по измеренным ExecutorCosts (kernel cache) и GGUF-файлу; без измерений оценка невозможна (design/icn/performance-estimation.md: «Missing scoped evidence is an error»).'

export const MAGNITUDE_DEPENDENCY_NOTE =
  'Ключевые зависимости: magnitude-engine, magnitude-executor, magnitude-cost-model, seismic (топология/измерения), magnitude-kernels, magnitude-ggml; внешние — serde/serde_json, tokio, postcard, sha2, opentelemetry, libc, tracing, gimli (Linux x86-64). Сборка выполняется через cargo build --release -p magnitude-engine --bin magnitude-assess.'

export const MAGNITUDE_SOURCE_NOTES: string[] = [
  'Magnitude распространяется под Apache-2.0; исходники не копировались в dequantLabs.',
  'Оценка Magnitude требует измеренных характеристик оборудования (ExecutorCosts в kernel cache) и GGUF-файла; подставить вместо них конфигурацию модели нельзя.',
  'Наш расчёт — dequant-reference; он не маркируется как Magnitude и не использует его результаты.',
]
