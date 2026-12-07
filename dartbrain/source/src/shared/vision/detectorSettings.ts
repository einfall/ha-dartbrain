import type { RecognitionModels } from './types';

export const localAlternativeModelLabels = {
  dart_sense: 'Dart Sense · ONNX',
  deepdarts_d2: 'DeepDarts D2 · TFLite',
  deepdarts_d1: 'DeepDarts D1 · TFLite',
} as const;
export type LocalAlternativeModelKey = keyof typeof localAlternativeModelLabels;

export function isLocalAlternativeModel(value: unknown): value is LocalAlternativeModelKey {
  return typeof value === 'string' && Object.hasOwn(localAlternativeModelLabels, value);
}

export const tipDetectorLabels = {
  dartbrain: 'DartBrain',
  dartscribe: 'dartscribe · ONNX',
  ...localAlternativeModelLabels,
} as const;
export type TipDetectorKey = keyof typeof tipDetectorLabels;
export type ExternalTipDetectorKey = Exclude<TipDetectorKey, 'dartbrain'>;

export function validTipDetector(value: unknown): value is TipDetectorKey {
  return typeof value === 'string' && Object.hasOwn(tipDetectorLabels, value);
}

export interface TipDetectorState {
  active: TipDetectorKey;
  status: 'ready' | 'loading' | 'waiting-for-clear' | 'recovering' | 'fallback';
}

export function isRecognitionConfidence(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Recognition metadata is advisory. Only the known labels and bounded confidences cross the wire or enter logs. */
export function sanitizeRecognitionModels(value: unknown): RecognitionModels | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { model, confidence, tipDetector, tipConfidence, tipDetectorQueried } = value as Record<string, unknown>;
  if ((model !== 's_960' && model !== 's_1280') || !isRecognitionConfidence(confidence)) return undefined;
  const models: RecognitionModels = { model, confidence };
  if (validTipDetector(tipDetector) && tipDetector !== 'dartbrain') {
    models.tipDetector = tipDetector;
    if (typeof tipDetectorQueried === 'boolean') models.tipDetectorQueried = tipDetectorQueried;
    if (tipDetectorQueried !== false && isRecognitionConfidence(tipConfidence)) models.tipConfidence = tipConfidence;
  }
  return models;
}

export function sanitizeRecognitionDetails(value: unknown): RecognitionModels | RecognitionModels[] | undefined {
  if (!Array.isArray(value)) return sanitizeRecognitionModels(value);
  return value.slice(0, 6).flatMap(item => {
    const models = sanitizeRecognitionModels(item);
    return models ? [models] : [];
  });
}
