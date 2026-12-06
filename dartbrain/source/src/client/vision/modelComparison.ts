import { REFERENCE_BOARDS } from '../lib/onboarding';
import type { CollectionImage } from '../../shared/collection';
import { scoreFromBoardCoords } from '../../shared/scoring';
import { trainingImageToBoard, type TrainingFrame } from '../../shared/trainingFrame';
import { DEFAULT_BOARD_THRESHOLD, DEFAULT_TIP_THRESHOLD } from '../../shared/vision/constants';
import type { Keypoint, Matrix3x3 } from '../../shared/vision/types';
import { loadIndependentWasmModel } from './model';
import { postprocess } from './postprocess';
import { processPredictions, projectTipKeypoints } from './predictionPipeline';
import { compareModelFrame, type ComparisonPrediction, type ComparisonTruth } from './modelComparisonMetrics';
import { loadLocalAlternativeModel, localAlternativeModelLabels, type LocalAlternativeModelKey } from './localAlternativeModels';

export type ComparisonGeometry = Pick<TrainingFrame, 'homography' | 'lensCalibration'>;
export interface ComparisonImage {
  id: string;
  name: string;
  url: string;
  truth: ComparisonTruth[];
  geometry?: ComparisonGeometry;
}

const referenceFields = ['S20', 'T20', 'T20'];
export const comparisonReferences: ComparisonImage[] = REFERENCE_BOARDS.map(board => ({
  id: board.key, name: board.key === 'empty' ? 'Leere Referenzscheibe' : 'Referenzscheibe mit drei Darts', url: board.url,
  truth: board.key === 'empty' ? [] : referenceFields.map(field => ({ field })),
}));

/** Model-generated labels are not a ground truth, even if a human corrected a different dart. */
export function comparisonArchiveImage(image: CollectionImage, url: string): ComparisonImage | null {
  if (!image.independentReview || image.review === 'excluded' || image.role !== 'after') return null;
  const truth: ComparisonTruth[] = [];
  if (!image.emptyConfirmed) {
    for (const label of image.labels) {
      if (label.excluded) continue;
      if (!label.label || !/^(?:miss|SB|DB|[SDT](?:[1-9]|1\d|20))$/.test(label.label)) return null;
      if (label.visibility === 'visible' && label.image) {
        const board = trainingImageToBoard(label.image, image.geometry);
        if (!board) return null;
        truth.push({ field: label.label, image: label.image, board });
      } else {
        truth.push({ field: label.label });
      }
    }
    if (!truth.length) return null;
  }
  const { homography, lensCalibration } = image.geometry;
  return { id: image.id, name: image.cameraName + ' · ' + new Date(image.capturedAt).toLocaleString('de-DE'),
    url, truth, geometry: { homography, lensCalibration } };
}

interface ComparisonDetector {
  detect(image: ImageBitmap): Promise<Keypoint[]>;
  release(): void | Promise<void>;
}

async function originalDetector(size: 960 | 1280): Promise<ComparisonDetector> {
  const model = await loadIndependentWasmModel('/models/s_' + size + '.tflite');
  return {
    async detect(image) {
      const { outputs } = await model.run(image, size, { framing: 'whole-square', forceCpuPreprocessing: true });
      if (outputs.length !== 2 || !outputs[0].length || !outputs[1].length || outputs[0].length % 10 || outputs[1].length % 3) {
        throw new Error('DartBrain lieferte ungültige Modellausgaben.');
      }
      return postprocess(outputs[0], outputs[1], size)[0];
    },
    release: () => model.delete(),
  };
}

export const comparisonModels = [
  { key: 's_1280', name: 'DartBrain 1280' }, { key: 'dartscribe', name: 'dartscribe' }, { key: 's_960', name: 'DartBrain 960' },
] as const;
export type ComparisonModelKey = (typeof comparisonModels)[number]['key'] | LocalAlternativeModelKey;
export const comparisonModelName = (key: ComparisonModelKey) => {
  const builtIn = comparisonModels.find(model => model.key === key);
  return builtIn ? builtIn.name : localAlternativeModelLabels[key as LocalAlternativeModelKey];
};

async function loadDetector(key: ComparisonModelKey, threshold: number): Promise<ComparisonDetector> {
  if (key === 's_1280' || key === 's_960') return originalDetector(key === 's_960' ? 960 : 1280);
  const detector = key === 'dartscribe' ? await (await import('./dartscribe')).loadDartscribe() : await loadLocalAlternativeModel(key);
  return { detect: image => detector.detect(image, threshold), release: () => detector.release() };
}

/** References use one fit made by the 1280 detector. Each archive original retains its own fit. */
function homographyOf({ homography: h }: ComparisonGeometry): Matrix3x3 {
  if (h.length !== 9 || !h.every(Number.isFinite)) throw new Error('Die Kalibrierung der Aufnahme ist ungültig.');
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], h[8]]];
}

async function readBitmap(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'same-origin' });
  if (!response.ok) throw new Error('Eine Originalaufnahme konnte nicht geladen werden.');
  return createImageBitmap(await response.blob());
}

export interface ComparisonModelResult {
  model: ComparisonModelKey;
  images: { imageId: string; predictions: ComparisonPrediction[] }[];
  expected: number;
  correctFields: number;
  missed: number;
  extra: number;
  distances: number[];
  latency: number[];
  error?: string;
}

export async function compareModels(images: ComparisonImage[], keys: ComparisonModelKey[], threshold: number, signal: AbortSignal,
  progress: (message: string) => void): Promise<ComparisonModelResult[]> {
  if (!images.length) return [];
  const geometries = new Map<string, ComparisonGeometry>();
  if (images.some(image => !image.geometry)) {
    progress('Referenzbilder kalibrieren …');
    const reference = await originalDetector(1280);
    try {
      for (const image of images) {
        signal.throwIfAborted();
        if (image.geometry) continue;
        const bitmap = await readBitmap(image.url, signal);
        try {
          const points = await reference.detect(bitmap);
          const fit = processPredictions(points, DEFAULT_BOARD_THRESHOLD, DEFAULT_TIP_THRESHOLD, 0);
          if (!fit || fit.boardKeypoints < 7) throw new Error('Die Kalibrierung eines Referenzbilds konnte nicht bestätigt werden.');
          geometries.set(image.id, { homography: fit.homography.flat(), lensCalibration: 0 });
        } finally { bitmap.close(); }
      }
    } finally { await reference.release(); }
  }
  const results: ComparisonModelResult[] = [];
  for (const key of keys) {
    signal.throwIfAborted();
    const modelName = comparisonModelName(key);
    const result: ComparisonModelResult = { model: key, images: [], expected: 0, correctFields: 0, missed: 0, extra: 0, distances: [], latency: [] };
    results.push(result);
    progress(modelName + ' wird geladen …');
    try {
      const detector = await loadDetector(key, threshold);
      try {
        for (const [index, image] of images.entries()) {
          signal.throwIfAborted();
          progress(modelName + ' · Bild ' + (index + 1) + ' von ' + images.length);
          const bitmap = await readBitmap(image.url, signal);
          try {
            if (index === 0) {
              await detector.detect(bitmap);
              await detector.detect(bitmap);
            }
            signal.throwIfAborted();
            const startedAt = performance.now();
            const points = await detector.detect(bitmap);
            const geometry = image.geometry ?? geometries.get(image.id)!;
            const { tips, imageTips } = projectTipKeypoints(points, threshold, geometry.lensCalibration, homographyOf(geometry));
            const predictions: ComparisonPrediction[] = tips.map((tip, index) => ({
              board: [tip.x, tip.y], image: imageTips[index], field: scoreFromBoardCoords(tip.x, tip.y).label, confidence: tip.confidence,
            }));
            result.latency.push(performance.now() - startedAt);
            const metrics = compareModelFrame(image.truth, predictions);
            result.images.push({ imageId: image.id, predictions });
            result.expected += image.truth.length;
            result.correctFields += metrics.correctFields;
            result.missed += metrics.missed;
            result.extra += metrics.extra;
            result.distances.push(...metrics.errors);
          } finally { bitmap.close(); }
        }
      } finally { await detector.release(); }
    } catch (error) {
      signal.throwIfAborted();
      result.error = error instanceof Error ? error.message : 'Das Modell konnte nicht ausgewertet werden.';
    }
  }
  return results;
}
