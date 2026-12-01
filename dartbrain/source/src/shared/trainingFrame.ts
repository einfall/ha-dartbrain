import { boardToNormalized, invertMatrix3x3, transformPoint } from './vision/homography';
import { sliderValueToLensK1, undistortNormalizedPoint } from './vision/lensDistortion';
import type { Matrix3x3, Point2D } from './vision/types';

/** Geometry of the square RGB input actually scored by one inference. */
export interface TrainingFrame {
  homography: number[];
  lensCalibration: number;
  tip: Point2D;
  modelKey: string;
  modelSize: number;
}
type Geometry = Pick<TrainingFrame, 'homography' | 'lensCalibration'>;

function matrixOf({ homography: h }: Geometry): Matrix3x3 | null {
  if (h.length !== 9 || !h.every(Number.isFinite)) return null;
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], h[8]]];
}

export function trainingImageToBoard(image: Point2D, geometry: Geometry): Point2D | null {
  const matrix = matrixOf(geometry);
  return matrix && transformPoint(undistortNormalizedPoint(image, sliderValueToLensK1(geometry.lensCalibration)), matrix);
}

export function trainingBoardToImage(board: Point2D, geometry: Geometry): Point2D | null {
  const matrix = matrixOf(geometry);
  const inverse = matrix && invertMatrix3x3(matrix);
  return inverse && boardToNormalized(board, inverse, sliderValueToLensK1(geometry.lensCalibration));
}
