export const TIP_DETECTORS = [
  { value: 'dartbrain', label: 'DartBrain' },
  { value: 'dartscribe', label: 'dartscribe · ONNX (Experiment)' },
] as const;

export type TipDetectorKey = typeof TIP_DETECTORS[number]['value'];

export function validTipDetector(value: unknown): value is TipDetectorKey {
  return TIP_DETECTORS.some(detector => detector.value === value);
}

export interface TipDetectorState {
  active: TipDetectorKey;
  status: 'ready' | 'loading' | 'waiting-for-clear' | 'recovering' | 'fallback';
}
