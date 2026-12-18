/** Публичная точка входа калькулятора для страницы и других потребителей. */

export { assess, assessNormalized, CalculatorInputError, collectMissing, kvCacheBytes, validateCalculatorInput, weightsBytesFor, workspaceBytes } from './estimate.ts'
export type { AssessOptions } from './estimate.ts'
export { assessLocally, clientMagnitudeStatus, CLIENT_MAGNITUDE_REASON } from './client.ts'
export type { LocalAssessOptions } from './client.ts'
export {
  calculatorCatalog,
  compatibleQuantizations,
  defaultQuantizationFor,
  getBackend,
  getOperatingSystem,
  getQuantization,
  getStorageType,
  getStreamingMode,
  getVariant,
} from './catalog.ts'
export { ASSUMPTIONS, GIB } from './assumptions.ts'
export {
  assessWithMagnitude,
  fetchMagnitudeJson,
  fetchMagnitudeModel,
  fetchMagnitudeOverview,
  fetchMagnitudeSearch,
  MagnitudeClientError,
} from './magnitudeClient.ts'
export * from './format.ts'
export * from './magnitudeInfo.ts'
export * from './magnitudeTypes.ts'
export type * from './types.ts'
