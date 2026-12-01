// Projecting the board's spider back into image space.
//
// Pure geometry, no DOM: given the board keypoints one inference found and a lens k1, it draws the
// rings, radials and sector beds where they should appear in the *camera's* picture. Overlaying
// that on a frozen frame is what makes lens calibration possible — you slide k1 until the drawn
// spider sits on the real board's wires.
//
// The game and calibration use the same keypoints and homography. The drawing converts normalized
// y-down board paths into the game's y-up board coordinates before projecting them into the image.

import { BOARD_MAX, NORMALIZED_RADII as BOARD_RADII, SECTOR_ORDER as BOARD_SECTOR_ORDER } from '../../shared/boardGeometry';
import { DEFAULT_BOARD_THRESHOLD } from '../../shared/vision/constants';
import { boardToNormalized, computeSpiderHomography, invertMatrix3x3, transformPoint } from '../../shared/vision/homography';
import { undistortNormalizedPoint } from '../../shared/vision/lensDistortion';
import type { Keypoint, Matrix3x3 } from '../../shared/vision/types';
import { boardKeypointsAtConfidence, computeSupportedBoardFit } from './predictionPipeline';

/** A point in normalized image or board space. */
type Point = [number, number];

/** A sector boundary, as the two board-space points it runs between. */
type Radial = { inner: Point; outer: Point };

export type SpiderProjection = {
  canCompute: boolean;
  reason?: string;
  keypointCount: number;
  /** Closed ring polylines, in normalized image space. */
  rings: Point[][];
  /** Sector boundary polylines, in normalized image space. */
  radials: Point[][];
  sections: BoardSection[];
  detections: BoardSpaceDetection[];
};

/** One bed of the board, as a closed polyline plus what it is worth. */
export type BoardSection = {
  id: string;
  type: string;
  number: number;
  sectorIndex: number;
  bedIndex: number;
  points: Point[];
};

/** A detection placed on the board, so calibration can say which bed it landed in. */
export type BoardSpaceDetection = {
  index: number;
  x: number;
  y: number;
  score: number;
  classId: number;
  boardX: number;
  boardY: number;
  sectionId: string | null;
};

const BOARD_KEYPOINT_PAIRS = Object.freeze([[0, 1], [2, 3], [4, 5], [6, 7]]);
const BOARD_CENTER = Object.freeze([0.5, 0.5]);
const RADIAL_SAMPLE_COUNT = 48;
const SECTION_ARC_SAMPLE_COUNT = 12;
const BOARD_SPIDER = buildBoardSpider();
const BOARD_SECTIONS = buildBoardSections();

export function sliderValueToLensK1(value: number, maxK1: number): number {
  const numericValue = Number(value);
  const clampedValue = Number.isFinite(numericValue) ? Math.min(Math.max(Math.round(numericValue), -100), 100) : 0;
  return (clampedValue / 100) * maxK1;
}

export function computeDistortionCorrectedSpider(
  detections: Keypoint[], lensK1: number, boardThreshold = DEFAULT_BOARD_THRESHOLD, allowSupportedFit = false,
): SpiderProjection {
  const keypoints = boardKeypointsAtConfidence(detections, boardThreshold);
  const coverage = getBoardKeypointCoverage(keypoints);
  const supported = allowSupportedFit && coverage.coveredPairs < 3 ? computeSupportedBoardFit(detections, boardThreshold, lensK1) : null;
  if (!supported && (keypoints.length < 4 || coverage.coveredPairs < 3)) {
    return {
      canCompute: false,
      reason: "missing-keypoints",
      keypointCount: keypoints.length,
      rings: [],
      radials: [],
      sections: [],
      detections: [],
    };
  }

  const imageToBoard = supported ?? computeSpiderHomography(keypoints.map(([x, y, score, kind]) => {
    const [u, v] = undistortNormalizedPoint([x, y], lensK1);
    return [u, v, score, kind];
  }));
  const boardToUndistortedImage = imageToBoard ? invertMatrix3x3(imageToBoard) : null;
  // One guard for both: without a homography there is nothing to invert, and an inversion that
  // fails leaves nothing to project with. Either way the caller is told it cannot compute.
  if (!imageToBoard || !boardToUndistortedImage) {
    return {
      canCompute: false,
      reason: "homography-failed",
      keypointCount: keypoints.length,
      rings: [],
      radials: [],
      sections: [],
      detections: [],
    };
  }

  return {
    canCompute: true,
    reason: "ok",
    keypointCount: keypoints.length,
    rings: projectBoardRings(boardToUndistortedImage, lensK1),
    radials: BOARD_SPIDER.radials.map((radial) => projectBoardPath(sampleRadial(radial), boardToUndistortedImage, lensK1)),
    sections: BOARD_SECTIONS.map((section) => ({
      ...section,
      points: projectBoardPath(section.points, boardToUndistortedImage, lensK1),
    })),
    detections: getBoardSpaceDetections(detections, imageToBoard, lensK1),
  };
}

export function projectBoardRings(boardToUndistortedImage: Matrix3x3, lensK1: number): Point[][] {
  return BOARD_SPIDER.rings.map((ring) => projectBoardPath(ring, boardToUndistortedImage, lensK1));
}

function getBoardKeypointCoverage(keypoints: Keypoint[]): { coveredPairs: number } {
  const seen = new Set(keypoints.map((keypoint) => keypoint[3]));
  let coveredPairs = 0;
  for (const [left, right] of BOARD_KEYPOINT_PAIRS) {
    if (seen.has(left) || seen.has(right)) {
      coveredPairs += 1;
    }
  }
  return { coveredPairs };
}

function getBoardSpaceDetections(detections: Keypoint[], imageToBoard: Matrix3x3, lensK1: number): BoardSpaceDetection[] {
  if (!Array.isArray(detections)) return [];
  const boardDetections = [];
  for (let index = 0; index < detections.length; index += 1) {
    const detection = detections[index];
    if (!detection) continue;
    const x = Number(detection[0]);
    const y = Number(detection[1]);
    const score = Number(detection[2]);
    const classId = Number(detection[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(score) || !Number.isFinite(classId)) {
      continue;
    }
    const board = transformPoint(undistortNormalizedPoint([x, y], lensK1), imageToBoard);
    if (!board) continue;
    const boardPoint: Point = [board[0] / BOARD_MAX, 1 - board[1] / BOARD_MAX];
    const sectionId = getBoardSectionId(boardPoint);
    boardDetections.push({
      index,
      x,
      y,
      score,
      classId,
      boardX: boardPoint[0],
      boardY: boardPoint[1],
      sectionId,
    });
  }
  return boardDetections;
}

function getBoardSectionId(boardPoint: Point): string | null {
  const dx = boardPoint[0] - BOARD_CENTER[0];
  const dy = BOARD_CENTER[1] - boardPoint[1];
  const radius = Math.hypot(dx, dy);
  if (!Number.isFinite(radius)) return null;
  if (radius <= BOARD_RADII.innerBull) return "inner-bull";
  if (radius <= BOARD_RADII.outerBull) return "outer-bull";
  const sectorIndex = getBoardSectorIndex(dx, dy);
  if (sectorIndex === null || radius > BOARD_RADII.doubleOuter) return null;
  const number = BOARD_SECTOR_ORDER[sectorIndex];
  if (radius >= BOARD_RADII.doubleInner) return `double-${number}`;
  if (radius >= BOARD_RADII.tripleOuter) return `outer-single-${number}`;
  if (radius >= BOARD_RADII.tripleInner) return `triple-${number}`;
  return `inner-single-${number}`;
}

function getBoardSectorIndex(dx: number, dy: number): number {
  const theta = Math.atan2(dx, dy);
  const normalizedDegrees = ((theta * 180 / Math.PI) + 360) % 360;
  return Math.round(normalizedDegrees / 18) % BOARD_SECTOR_ORDER.length;
}

function projectBoardPath(boardPoints: Point[], boardToUndistortedImage: Matrix3x3, lensK1: number): Point[] {
  const projectedPoints = [];
  for (const [x, y] of boardPoints) {
    const point = boardToNormalized([x * BOARD_MAX, (1 - y) * BOARD_MAX], boardToUndistortedImage, lensK1);
    if (point) projectedPoints.push(point);
  }
  return projectedPoints;
}

function buildBoardSpider(): { rings: Point[][]; radials: Radial[] } {
  const segments = 128;
  const rings = [
    BOARD_RADII.doubleOuter,
    BOARD_RADII.doubleInner,
    BOARD_RADII.tripleOuter,
    BOARD_RADII.tripleInner,
    BOARD_RADII.outerBull,
    BOARD_RADII.innerBull,
  ].map((radius) => {
    const points: Point[] = [];
    for (let index = 0; index <= segments; index += 1) {
      const theta = (index / segments) * Math.PI * 2;
      points.push([
        BOARD_CENTER[0] + (radius * Math.sin(theta)),
        BOARD_CENTER[1] - (radius * Math.cos(theta)),
      ]);
    }
    return points;
  });

  const radials: Radial[] = [];
  for (let index = 0; index < 20; index += 1) {
    const theta = (((index * 18) - 9) * Math.PI) / 180;
    radials.push({
      inner: [
        BOARD_CENTER[0] + (BOARD_RADII.outerBull * Math.sin(theta)),
        BOARD_CENTER[1] - (BOARD_RADII.outerBull * Math.cos(theta)),
      ],
      outer: [
        BOARD_CENTER[0] + (BOARD_RADII.doubleOuter * Math.sin(theta)),
        BOARD_CENTER[1] - (BOARD_RADII.doubleOuter * Math.cos(theta)),
      ],
    });
  }
  return { rings, radials };
}

function buildBoardSections(): BoardSection[] {
  const sections: BoardSection[] = [];
  const beds: [string, number, number][] = [
    ["double", BOARD_RADII.doubleInner, BOARD_RADII.doubleOuter],
    ["outer-single", BOARD_RADII.tripleOuter, BOARD_RADII.doubleInner],
    ["triple", BOARD_RADII.tripleInner, BOARD_RADII.tripleOuter],
    ["inner-single", BOARD_RADII.outerBull, BOARD_RADII.tripleInner],
  ];

  for (let sectorIndex = 0; sectorIndex < BOARD_SECTOR_ORDER.length; sectorIndex += 1) {
    const centerDeg = sectorIndex * 18;
    const startDeg = centerDeg - 9;
    const endDeg = centerDeg + 9;
    const number = BOARD_SECTOR_ORDER[sectorIndex];
    for (let bedIndex = 0; bedIndex < beds.length; bedIndex += 1) {
      const [bed, innerRadius, outerRadius] = beds[bedIndex];
      sections.push({
        id: `${bed}-${number}`,
        type: bed,
        number,
        sectorIndex,
        bedIndex,
        points: buildRingSectionPath(innerRadius, outerRadius, startDeg, endDeg),
      });
    }
  }

  sections.push({
    id: "outer-bull",
    type: "outer-bull",
    number: 25,
    sectorIndex: BOARD_SECTOR_ORDER.length,
    bedIndex: 0,
    points: buildDiskPath(BOARD_RADII.outerBull),
  });
  sections.push({
    id: "inner-bull",
    type: "inner-bull",
    number: 50,
    sectorIndex: BOARD_SECTOR_ORDER.length + 1,
    bedIndex: 0,
    points: buildDiskPath(BOARD_RADII.innerBull),
  });
  return sections;
}

function buildRingSectionPath(innerRadius: number, outerRadius: number, startDeg: number, endDeg: number): Point[] {
  const points = [];
  for (let index = 0; index <= SECTION_ARC_SAMPLE_COUNT; index += 1) {
    const theta = degreesToRadians(startDeg + (((endDeg - startDeg) * index) / SECTION_ARC_SAMPLE_COUNT));
    points.push(pointAtRadius(outerRadius, theta));
  }
  for (let index = SECTION_ARC_SAMPLE_COUNT; index >= 0; index -= 1) {
    const theta = degreesToRadians(startDeg + (((endDeg - startDeg) * index) / SECTION_ARC_SAMPLE_COUNT));
    points.push(pointAtRadius(innerRadius, theta));
  }
  return points;
}

function buildDiskPath(radius: number): Point[] {
  const points = [];
  const samples = SECTION_ARC_SAMPLE_COUNT * 8;
  for (let index = 0; index <= samples; index += 1) {
    points.push(pointAtRadius(radius, (index / samples) * Math.PI * 2));
  }
  return points;
}

function pointAtRadius(radius: number, theta: number): Point {
  return [
    BOARD_CENTER[0] + (radius * Math.sin(theta)),
    BOARD_CENTER[1] - (radius * Math.cos(theta)),
  ];
}

function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function sampleRadial(radial: Radial): Point[] {
  const samples: Point[] = [];
  for (let index = 0; index <= RADIAL_SAMPLE_COUNT; index += 1) {
    const t = index / RADIAL_SAMPLE_COUNT;
    samples.push([
      radial.inner[0] + ((radial.outer[0] - radial.inner[0]) * t),
      radial.inner[1] + ((radial.outer[1] - radial.inner[1]) * t),
    ]);
  }
  return samples;
}
