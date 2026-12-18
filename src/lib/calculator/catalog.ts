/**
 * Доступ к справочному каталогу калькулятора (реальные данные Hugging Face).
 * Чистый TS: используется и сервером, и клиентом.
 */

import { localModelCatalog } from '../../data/localModels.ts'
import type {
  BackendId,
  BackendInfo,
  CalculatorCatalog,
  ModelVariant,
  OperatingSystem,
  OperatingSystemInfo,
  QuantizationInfo,
  StorageType,
  StorageTypeInfo,
  StreamingMode,
  StreamingModeInfo,
} from './types.ts'

export const calculatorCatalog: CalculatorCatalog = localModelCatalog

export function getVariant(id: string): ModelVariant | undefined {
  return calculatorCatalog.variants.find(variant => variant.id === id)
}

export function getQuantization(id: string): QuantizationInfo | undefined {
  return calculatorCatalog.quantizations.find(quantization => quantization.id === id)
}

export function getBackend(id: string): BackendInfo | undefined {
  return calculatorCatalog.backends.find(backend => backend.id === id as BackendId)
}

export function getOperatingSystem(id: string): OperatingSystemInfo | undefined {
  return calculatorCatalog.operatingSystems.find(operatingSystem => operatingSystem.id === id as OperatingSystem)
}

export function getStorageType(id: string): StorageTypeInfo | undefined {
  return calculatorCatalog.storageTypes.find(storageType => storageType.id === id as StorageType)
}

export function getStreamingMode(id: string): StreamingModeInfo | undefined {
  return calculatorCatalog.streamingModes.find(mode => mode.id === id as StreamingMode)
}

/** Квантования, совместимые с форматом весов backend. */
export function compatibleQuantizations(backend: BackendInfo): QuantizationInfo[] {
  return calculatorCatalog.quantizations.filter(quantization => quantization.formats.includes(backend.nativeFormat))
}

export function defaultQuantizationFor(backend: BackendInfo): QuantizationInfo {
  const compatible = compatibleQuantizations(backend)
  return compatible.find(quantization => quantization.id === 'q4_k_m') ?? compatible[0]
}

export function variantDisplayName(variant: ModelVariant): string {
  return `${variant.name} (${variant.repo})`
}

export function quantizationDisplayLabel(quantization: QuantizationInfo): string {
  return quantization.label
}
