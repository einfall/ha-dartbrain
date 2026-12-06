import type { ImageTipDetector } from './onnxRuntime';

export const localAlternativeModelLabels = {
  dart_sense: 'Dart Sense · ONNX',
  deepdarts_d2: 'DeepDarts D2 · TFLite',
  deepdarts_d1: 'DeepDarts D1 · TFLite',
} as const;
export type LocalAlternativeModelKey = keyof typeof localAlternativeModelLabels;
const modelKeys = Object.keys(localAlternativeModelLabels) as LocalAlternativeModelKey[];
const modelHashes = {
  deepdarts_d2: '395cde242447371b5fa8fb37af1117de8425513461db6c3f119bcb5efb279975',
  deepdarts_d1: '8bcaa21b54b053649a4b93929a5e97426e8d4f2eeeee3d749ef77a856df91a3b',
};

function openModelFiles(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('dartbrain-local-models', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Der lokale Browser-Modellspeicher ist nicht verfügbar.'));
  });
}

async function files<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openModelFiles();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', mode);
      const request = action(tx.objectStore('files'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(new Error('Die lokale Modelldatei konnte nicht gelesen oder gespeichert werden.'));
    });
  } finally { db.close(); }
}

export async function getLocalAlternativeModels(): Promise<LocalAlternativeModelKey[]> {
  const keys = await files('readonly', store => store.getAllKeys());
  return modelKeys.filter(key => keys.includes(key));
}

async function loadAlternative(key: LocalAlternativeModelKey, bytes: Uint8Array<ArrayBuffer>): Promise<ImageTipDetector> {
  if (key === 'dart_sense') return (await import('./dartSense')).loadDartSenseDetector(bytes);
  const sha = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(sha), value => value.toString(16).padStart(2, '0')).join('');
  if (hex !== modelHashes[key]) throw new Error('Die Datei stimmt nicht mit der dokumentierten DeepDarts-Version überein.');
  return (await import('./deepDarts')).loadDeepDartsDetector(bytes);
}

export async function loadLocalAlternativeModel(key: LocalAlternativeModelKey): Promise<ImageTipDetector> {
  const blob: Blob | undefined = await files('readonly', store => store.get(key));
  if (!blob) throw new Error('Dieses Modell wurde auf diesem Gerät noch nicht importiert.');
  return loadAlternative(key, new Uint8Array(await blob.arrayBuffer()));
}

export async function importLocalAlternativeModel(key: LocalAlternativeModelKey, file: File) {
  if (!file.size || file.size > 32 * 1024 * 1024) throw new Error('Die Modelldatei muss zwischen 1 Byte und 32 MiB groß sein.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detector = await loadAlternative(key, bytes);
  try {
    const blank = document.createElement('canvas');
    blank.width = blank.height = 32;
    await detector.detect(blank);
  } finally { await detector.release(); }
  await files('readwrite', store => store.put(file, key));
}

export async function removeLocalAlternativeModel(key: LocalAlternativeModelKey) {
  await files('readwrite', store => store.delete(key));
}
