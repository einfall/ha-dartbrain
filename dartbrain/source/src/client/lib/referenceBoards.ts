import { DEFAULT_BOARD_THRESHOLD, DEFAULT_TIP_THRESHOLD } from '../../shared/vision/constants';
import { postprocess } from '../vision/postprocess';
import { processPredictions } from '../vision/predictionPipeline';
import type { RunResult } from '../vision/model';
import type { Counts, ReferenceBoard } from './onboarding';

export async function readReferencePhoto(board: ReferenceBoard, signal?: AbortSignal) {
  const response = await fetch(board.url, { signal });
  if (!response.ok) throw new Error(`Could not load ${board.url} (${response.status})`);
  return createImageBitmap(await response.blob());
}

// The reference photographs use known thresholds and no correction for the live camera's lens.
export function referenceCounts(result: RunResult, inputSize: number): Counts | null {
  if (result.outputs.length < 2) return null;
  const points = postprocess(result.outputs[0], result.outputs[1], inputSize)[0];
  const board = processPredictions(points, DEFAULT_BOARD_THRESHOLD, DEFAULT_TIP_THRESHOLD, 0);
  return board && { boardKeypoints: board.boardKeypoints, tipKeypoints: board.tipKeypoints };
}
