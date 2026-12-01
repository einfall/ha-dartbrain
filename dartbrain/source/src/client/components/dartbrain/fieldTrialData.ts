export const trialFields = ['MISS', 'SB', 'DB', ...['S', 'D', 'T'].flatMap(ring =>
  Array.from({ length: 20 }, (_, i) => ring + String(i + 1)))];

export interface TrialThrow { actual: string; detected: string; extras: number; wire: boolean; obscured: boolean }
export interface FieldTrialData { revision: number; rows: TrialThrow[] }

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Keep the database identity so earlier measurements open on the same origin.
    const request = indexedDB.open('dartcounter-field-trial', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('trials');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function accessTrial(change?: { revision: number; rows: TrialThrow[] }): Promise<FieldTrialData> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('trials', change ? 'readwrite' : 'readonly');
      const store = tx.objectStore('trials');
      const get = store.get('current');
      let result: FieldTrialData;
      let stale = false;
      get.onsuccess = () => {
        result = get.result ?? { revision: 0, rows: [] };
        if (!change) return;
        if (result.revision !== change.revision) {
          stale = true;
          tx.abort();
          return;
        }
        result = { revision: change.revision + 1, rows: change.rows };
        store.put(result, 'current');
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(new Error(stale ? 'Die Messreihe wurde in einem anderen Tab geändert. Bitte prüfe deine Eingabe.'
        : 'Die Messreihe konnte auf diesem Gerät nicht gespeichert werden.'));
      tx.onerror = () => reject(new Error('Der lokale Speicher für die Messreihe ist nicht verfügbar.'));
    });
  } finally { db.close(); }
}

export const loadFieldTrial = () => accessTrial();
export function saveFieldTrial(revision: number, rows: TrialThrow[]): Promise<FieldTrialData> {
  if (rows.length > 100 || rows.some(r => !trialFields.includes(r.actual)
    || (r.detected !== 'UNSEEN' && !trialFields.includes(r.detected))
    || !Number.isSafeInteger(r.extras) || r.extras < 0)) {
    return Promise.reject(new Error('Bitte prüfe die Felder und die Anzahl der zusätzlichen Zählungen.'));
  }
  return accessTrial({ revision, rows });
}

export function fieldTrialCsv(rows: TrialThrow[]): string {
  const header = 'Wurf;Tatsächlich;Kamera;Ergebnis;Zusätzliche Zählungen;Am Draht;Spitze verdeckt';
  return [header, ...rows.map((r, i) => [
    i + 1, r.actual, r.detected === 'UNSEEN' ? 'Übersehen' : r.detected,
    r.detected === 'UNSEEN' ? 'Übersehen' : r.actual === r.detected ? 'Richtig' : 'Falsches Feld',
    r.extras, r.wire ? 'Ja' : 'Nein', r.obscured ? 'Ja' : 'Nein',
  ].join(';'))].join('\r\n') + '\r\n';
}
