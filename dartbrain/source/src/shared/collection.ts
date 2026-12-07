import type { Point2D, RecognitionModels } from './vision/types';
import type { TrainingFrame } from './trainingFrame';
import type { TipDetectorKey } from './vision/detectorSettings';

export type CaptureState = 'recording' | 'finishing' | 'paused';
export type LabelOrigin = 'model' | 'manual' | 'legacy';
export interface CapturePrediction {
  id: string;
  image: Point2D;
  board: Point2D;
  label: string;
  points: number;
  confidence: number;
  recognition?: RecognitionModels;
}
export interface CaptureLabel {
  id: string;
  image: Point2D | null;
  label: string | null;
  points: number | null;
  visibility: 'visible' | 'occluded' | 'unknown';
  origin: LabelOrigin;
  scoreOrigin: LabelOrigin;
  excluded: boolean;
  dartId?: string;
}
export interface CaptureGeometry extends Omit<TrainingFrame, 'tip'> {
  capturedAt: number;
  frameId: string;
  predictions: CapturePrediction[];
  keypoints?: number[][];
  tip?: Point2D;
  modelVersion?: string;
  tipDetector?: TipDetectorKey;
}
export interface CollectionSession {
  id: string; name: string; state: CaptureState; selected: boolean;
  createdAt: number; lastCaptureAt: number | null;
  throws: number; images: number; beforeImages: number; bytes: number;
  automatic: number; manual: number; excluded: number; empty: number;
  goal: null | { base: number; additional: number; collected: number; remaining: number; overshoot: number };
  reason: string | null;
}
export interface CollectionImage {
  id: string; sessionId: string; throwId: string; throwIds: string[];
  matchId: string | null; visitId: string | null;
  cameraId: string; cameraName: string; frameId: string;
  capturedAt: number; receivedAt: number; kind: 'detected' | 'missed' | 'duplicate' | 'empty';
  role: 'after' | 'before'; afterId: string | null;
  bytes: number; geometry: CaptureGeometry;
  predictions: CapturePrediction[]; labels: CaptureLabel[];
  review: 'automatic' | 'manual' | 'legacy' | 'excluded';
  emptyConfirmed: boolean; revision: number;
  scoreCorrections: Array<{ dartId: string; label: string; points: number; at: number }>;
  legacySample?: unknown;
  selectedForScore?: boolean;
  independentReview?: boolean;
  annotationCoverage?: 'legacy-single'|'all-model-tips'|'manual-complete';
  beforeImage?: CollectionImage;
  sources?: Array<{imageId:string;sessionId:string;throwId:string;matchId:string|null;cameraId:string;geometry:CaptureGeometry}>;
}
export interface DatasetVersion {
  id: string; name: string; createdAt: number;
  sessions: Array<{ id: string; name: string }>;
  images: number; automatic: number; manual: number; bytes: number;
  independentlyReviewed: number;
}
export interface CollectionStatus {
  sessions: CollectionSession[];
  activeSessionId: string | null;
  recording: boolean;
  pending: number;
  images: number; throws: number; bytes: number; automatic: number; manual: number;
  datasets: DatasetVersion[];
  archive: 'durable-originals';
}
export type CaptureGoal = { mode: 'unlimited' } | { mode: 'additional'; count: number } | { mode: 'remaining' };

export type DiagnosticCaptureKind = Extract<CollectionImage['kind'], 'missed' | 'duplicate'>;
export interface DiagnosticCaptureReceipt { throwId: string; requested: string[] }
export interface DiagnosticCaptureStatus { saved: string[]; pending: string[] }
