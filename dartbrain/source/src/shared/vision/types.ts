import type { ExternalTipDetectorKey } from './detectorSettings';

// Vision pipeline value types: what a keypoint, a homography and a board tip are.

export type Point2D = [number, number];

export type Matrix3x3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

/** One raw model detection: [x, y, score, classId], x/y in normalized image space. */
export type Keypoint = [number, number, number, number];

/**
 * One observation of a dart tip, in dartbrain board coordinates.
 *
 * `deviceId` is what the fusion code keys its repeat/attach logic on: a tip from a camera that
 * has already seen a tracked dart is a re-sighting, a tip from one that has not is that camera
 * seeing the dart for the first time.
 */
export interface RecognitionModels {
  model: 's_960' | 's_1280';
  confidence: number;
  tipDetector?: ExternalTipDetectorKey;
  tipDetectorQueried?: boolean;
  tipConfidence?: number;
}

export interface DartPoint {
  x: number;
  y: number;
  confidence: number;
  deviceId: string;
  /** Private correlation for the winning camera, never included in public match state. */
  frame?: TipFrameRef;
  recognition?: RecognitionModels;
}

export interface TipFrameRef { id: string; tipIndex: number }

/** One dart tip as it crosses the wire: board coordinates, integers. */
export interface BoardTip {
  x: number;
  y: number;
  confidence: number;
  recognition?: RecognitionModels;
}

export interface RecognitionUncertainty { confidence: number; threshold: number; reason: 'low-confidence' | 'ambiguous' | 'field-conflict' }
