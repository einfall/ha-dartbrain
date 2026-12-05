// The camera device's geometry step: threshold filter, dedup, undistort, homography, and
// projection into the physical board.
//
// This is where the camera's work ends. It produces board coordinates and stops: which of these
// tips are new, and what they are worth, is the server's to decide.

import { BOARD_CENTER, BOARD_MAX, NORMALIZED_RADII } from '../../shared/boardGeometry';
import { computeSpiderHomography, hasBoardLandmarkCoverage, invertMatrix3x3, REFERENCE_POINTS, transformPoint } from '../../shared/vision/homography';
import { sliderValueToLensK1, undistortNormalizedPoint } from '../../shared/vision/lensDistortion';
import { KEYPOINT_DEDUP_RADIUS } from '../../shared/vision/constants';
import type { Keypoint, Matrix3x3, Point2D } from '../../shared/vision/types';

export interface TipProjection {
  x: number;
  y: number;
  confidence: number;
}

export interface PipelineResult {
  homography: Matrix3x3;
  geometrySource: 'frame' | 'supported-frame' | 'verified-cache';
  /** Empty view with current landmark evidence spanning the board. */
  emptyBoardVerified: boolean;
  /** Current landmark coverage sufficient to verify an empty view independently of its tips. */
  boardVisibleForEmptyCheck: boolean;
  /** Original normalized model coordinates, indexed in the same order as tips. */
  imageTips: Point2D[];
  tips: TipProjection[];
  /** Count of class 0–7 keypoints after threshold filtering. */
  boardKeypoints: number;
  /** Count of class 8 keypoints after threshold filtering and dedup. */
  tipKeypoints: number;
}

export type BoardDetectionFailure = 'no-keypoints' | 'too-few-board-points' | 'homography-failed';

interface PredictionOptions {
  previousHomography?: Matrix3x3;
  allowSupportedFit?: boolean;
  onFailure?: (reason: BoardDetectionFailure) => void;
}

/** Nearly three pixels in a 960px input square. Check every confident landmark in image space. */
const MAX_CACHED_LANDMARK_DRIFT = 0.003;
const MAX_SUPPORTED_LANDMARK_DRIFT = 0.006;
// These landmarks only corroborate coverage in an already verified fit. They never change it.
const EMPTY_BOARD_SUPPORT_CONFIDENCE = 0.7;

function matchesLandmark([x, y, , landmark]: Keypoint, inverse: Matrix3x3, tolerance = MAX_CACHED_LANDMARK_DRIFT): boolean {
  const expected = transformPoint(REFERENCE_POINTS[landmark], inverse);
  return expected !== null && Math.hypot(x - expected[0], y - expected[1]) <= tolerance;
}

export function boardKeypointsAtConfidence(keypoints: Keypoint[], threshold: number): Keypoint[] {
  return keypoints.filter(point => point[3] >= 0 && point[3] <= 7 && point[2] >= threshold &&
    Number.isFinite(point[0]) && Number.isFinite(point[1]));
}

/** Fit a board with uneven illumination. The extra landmarks must agree with the entire fit. */
export function computeSupportedBoardFit(keypoints: Keypoint[], boardThreshold: number, lensK1: number): Matrix3x3 | null {
  const bestByClass = new Map<number, Keypoint>();
  for (const point of boardKeypointsAtConfidence(keypoints, Math.min(boardThreshold, 0.35))) {
    if (point[2] > (bestByClass.get(point[3])?.[2] ?? -1)) bestByClass.set(point[3], point);
  }
  const landmarks = [...bestByClass.values()];
  if (landmarks.length < 6 || landmarks.filter(point => point[2] >= boardThreshold).length < 4
    || landmarks.filter(point => point[2] >= Math.min(boardThreshold, 0.58)).length < 5) return null;
  const corrected = Math.abs(lensK1) >= 1e-12 ? undistortBoardKeypoints(landmarks, lensK1) : landmarks;
  const fit = computeSpiderHomography(corrected);
  const inverse = fit && invertMatrix3x3(fit);
  return inverse && corrected.every(point => matchesLandmark(point, inverse, MAX_SUPPORTED_LANDMARK_DRIFT)) ? fit : null;
}

export function sameBoardImage(first: Matrix3x3, second: Matrix3x3): boolean {
  const a = invertMatrix3x3(first);
  const b = invertMatrix3x3(second);
  return Boolean(a && b && REFERENCE_POINTS.every(point => {
    const p = transformPoint(point, a);
    const q = transformPoint(point, b);
    return p && q && Math.hypot(p[0] - q[0], p[1] - q[1]) <= MAX_SUPPORTED_LANDMARK_DRIFT;
  }));
}

/**
 * Deduplicate keypoints: within KEYPOINT_DEDUP_RADIUS (image space), keep the higher confidence.
 */
function deduplicateKeypoints(kps: Keypoint[]): Keypoint[] {
  if (kps.length <= 1) return kps;

  const sorted = [...kps].sort((a, b) => b[2] - a[2]);
  const kept: Keypoint[] = [];

  for (const kp of sorted) {
    const tooClose = kept.some((k) => Math.hypot(k[0] - kp[0], k[1] - kp[1]) < KEYPOINT_DEDUP_RADIUS);
    if (!tooClose) kept.push(kp);
  }

  return kept;
}

/**
 * Turn one inference's raw keypoints into board-space dart tips.
 *
 * Returns null when the board was not visible enough to solve a homography. That is NOT the same
 * as an empty board, and the caller must not report it as one — see the guard in visionRuntime.
 */
export function processPredictions(
  data: Keypoint[],
  boardThreshold: number,
  tipThreshold: number,
  lensCalibrationValue = 0,
  { onFailure, previousHomography, allowSupportedFit }: PredictionOptions = {},
): PipelineResult | null {
  if (!data || data.length === 0) {
    onFailure?.('no-keypoints');
    return null;
  }

  const boardKps = boardKeypointsAtConfidence(data, boardThreshold);
  const tipKps = deduplicateKeypoints(data.filter((d) => d[3] === 8 && d[2] >= tipThreshold));

  if (boardKps.length < 4) {
    onFailure?.('too-few-board-points');
    return null;
  }

  const lensK1 = sliderValueToLensK1(lensCalibrationValue);
  const useLensCorrection = Math.abs(lensK1) >= 1e-12;
  const homographyBoardKps = useLensCorrection ? undistortBoardKeypoints(boardKps, lensK1) : boardKps;

  const fresh = computeSpiderHomography(homographyBoardKps);
  const supported = !fresh && allowSupportedFit ? computeSupportedBoardFit(data, boardThreshold, lensK1) : null;
  // Four landmarks on one side cannot establish a full board fit. They can still verify the
  // position of a mounted camera against a board already located from a well-covered frame.
  const inverse = !fresh && !supported && previousHomography ? invertMatrix3x3(previousHomography) : null;
  const cacheVerified = inverse !== null && new Set(homographyBoardKps.map(point => point[3])).size >= 4
    && homographyBoardKps.every(point => matchesLandmark(point, inverse));
  const homography = fresh ?? supported ?? (cacheVerified ? previousHomography : null);
  if (!homography) {
    onFailure?.('homography-failed');
    return null;
  }

  const { tips, imageTips } = projectTipKeypoints(tipKps, tipThreshold, lensCalibrationValue, homography);

  let boardVisibleForEmptyCheck = Boolean(fresh || supported);
  if (!boardVisibleForEmptyCheck && inverse) {
    const supportingPoints = boardKeypointsAtConfidence(data, Math.min(boardThreshold, EMPTY_BOARD_SUPPORT_CONFIDENCE));
    const corrected = useLensCorrection ? undistortBoardKeypoints(supportingPoints, lensK1) : supportingPoints;
    boardVisibleForEmptyCheck = hasBoardLandmarkCoverage(corrected.filter(point => matchesLandmark(point, inverse)).map(point => point[3]));
  }

  return {
    homography,
    geometrySource: fresh ? 'frame' : supported ? 'supported-frame' : 'verified-cache',
    emptyBoardVerified: boardVisibleForEmptyCheck && tipKps.length === 0,
    boardVisibleForEmptyCheck,
    tips,
    imageTips,
    boardKeypoints: boardKps.length,
    tipKeypoints: tipKps.length,
  };
}

/** Project extra review candidates with the same verified geometry, without fitting it again. */
export function projectTipKeypoints(data: Keypoint[], threshold: number, lensCalibrationValue: number, homography: Matrix3x3): { tips: TipProjection[]; imageTips: Point2D[] } {
  const lensK1 = sliderValueToLensK1(lensCalibrationValue);
  const tips: TipProjection[] = [];
  const imageTips: Point2D[] = [];
  for (const point of deduplicateKeypoints(data.filter(d => d[3] === 8 && d[2] >= threshold
    && Number.isFinite(d[0]) && Number.isFinite(d[1]) && Number.isFinite(d[2])))) {
    const image: Point2D = [point[0], point[1]];
    const corrected = Math.abs(lensK1) >= 1e-12 ? undistortNormalizedPoint(image, lensK1) : image;
    const projected = transformPoint(corrected, homography);
    if (!projected) continue;
    const [x, y] = projected;
    // Keep the black surround as a playable miss. A point beyond the physical board
    // cannot become a miss by being snapped to the edge of the coordinate square.
    if (Math.hypot(x - BOARD_CENTER, y - BOARD_CENTER) > NORMALIZED_RADII.boardOuter * BOARD_MAX) continue;
    imageTips.push(image);
    tips.push({ x: Math.round(x), y: Math.round(y), confidence: point[2] });
  }
  return { tips, imageTips };
}

function undistortBoardKeypoints(boardKps: Keypoint[], lensK1: number): Keypoint[] {
  return boardKps.map((keypoint): Keypoint => {
    const undistorted = undistortNormalizedPoint([keypoint[0], keypoint[1]], lensK1);
    return [undistorted[0], undistorted[1], keypoint[2], keypoint[3]];
  });
}
