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
