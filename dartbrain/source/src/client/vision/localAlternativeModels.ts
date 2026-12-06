import type { ImageTipDetector } from './onnxRuntime';

import { isLocalAlternativeModel, localAlternativeModelLabels, type LocalAlternativeModelKey } from '../../shared/vision/detectorSettings';
import { loadIdentity } from '../lib/scorerStorage';
export { localAlternativeModelLabels, type LocalAlternativeModelKey };

const instanceModelsPath = '/api/dartbrain/private-models';
const maxModelBytes = 32 * 1024 * 1024;

function requestInstanceModel(path = '', timeout = 10_000) {
  const identity = loadIdentity();
  const headers = new Headers();
  if (identity) {
    headers.set('X-DartBrain-Device', identity.deviceId);
    headers.set('X-DartBrain-Device-Token', identity.token);
  }
  return fetch(instanceModelsPath + path, {
    headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
  });
}

export async function getInstanceAlternativeModels(): Promise<LocalAlternativeModelKey[]> {
  try {
    const response = await requestInstanceModel();
    if (!response.ok) return [];
    const { models } = await response.json() as { models?: unknown };
    return Array.isArray(models) ? models.filter(isLocalAlternativeModel) : [];
  } catch {
    return [];
  }
}

export async function getAvailableAlternativeModels(): Promise<LocalAlternativeModelKey[]> {
  const [local, instance] = await Promise.all([
    getLocalAlternativeModels().catch((): LocalAlternativeModelKey[] => []), getInstanceAlternativeModels(),
  ]);
  return modelKeys.filter(key => local.includes(key) || instance.includes(key));
}

const changes = new EventTarget();

export function watchLocalModelFiles(listener: (key: LocalAlternativeModelKey, present: boolean) => void) {
  function receive(event: Event) {
    const { key, present } = (event as CustomEvent<{ key: LocalAlternativeModelKey; present: boolean }>).detail;
    listener(key, present);
  }
  changes.addEventListener('files-changed', receive);
  return () => changes.removeEventListener('files-changed', receive);
}

function reportFileChange(key: LocalAlternativeModelKey, present: boolean) {
  changes.dispatchEvent(new CustomEvent('files-changed', { detail: { key, present } }));
}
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
  const blob: Blob | undefined = await files('readonly', store => store.get(key)).catch(() => undefined);
  if (blob) return loadAlternative(key, new Uint8Array(await blob.arrayBuffer()));
  const response = await requestInstanceModel('/' + key, 60_000);
  if (!response.ok) throw new Error('Die Modelldatei ist auf diesem Gerät und in der DartBrain-Instanz nicht verfügbar.');
  // Ingress streams large responses and strips the upstream Content-Length.
  const size = Number(response.headers.get('X-DartBrain-Model-Bytes') ?? response.headers.get('Content-Length'));
  if (!size || size > maxModelBytes) throw new Error('Die bereitgestellte Modelldatei hat eine ungültige Größe.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== size) throw new Error('Die bereitgestellte Modelldatei wurde nicht vollständig geladen.');
  return loadAlternative(key, bytes);
}

export async function importLocalAlternativeModel(key: LocalAlternativeModelKey, file: File) {
  if (!file.size || file.size > maxModelBytes) throw new Error('Die Modelldatei muss zwischen 1 Byte und 32 MiB groß sein.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detector = await loadAlternative(key, bytes);
  try {
    const blank = document.createElement('canvas');
    blank.width = blank.height = 32;
    await detector.detect(blank);
  } finally { await detector.release(); }
  await files('readwrite', store => store.put(file, key));
  reportFileChange(key, true);
}

export async function removeLocalAlternativeModel(key: LocalAlternativeModelKey) {
  await files('readwrite', store => store.delete(key));
  reportFileChange(key, false);
}
