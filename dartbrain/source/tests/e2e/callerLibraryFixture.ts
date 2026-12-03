import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import type { CallerLibraryEntry, CallerManifest } from '../../src/shared/callerLibrary';
import { defaultCallerSettings } from '../../src/shared/callerSettings';

export function callerWav() {
  const buffer = Buffer.alloc(44 + 1600);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24); buffer.writeUInt32LE(16000, 28); buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(1600, 40);
  return buffer;
}
const sources = [
  ['russ_bray', 'Russ Bray'], ['shorty', 'Shorty Seyler'], ['bayrisch', 'Bayrisch'], ['lothar', 'Lothar'],
  ['georgeno', 'Georgeno'], ['haulpinks', 'Haulpinks'], ['male_english', 'Male English'],
  ['daniel_de', 'Daniel – Deutsch'], ['vicki_de', 'Vicki – Deutsch'], ['hannah_at', 'Hannah – Österreichisch'],
] as const;
export function callerManifest(id: string, name: string, count = 2): CallerManifest {
  const files = Array.from({ length: count }, (_, index) => {
    const name = count > 100 && index === count - 1 ? 'unique_target_8999.wav' : index === 0 ? '180.wav' : 'sample_' + index + '.wav';
    const sha256 = createHash('sha256').update(id + '/' + name).digest('hex');
    return { id: sha256 + '.wav', name, url: '/api/dartbrain/callers/' + id + '/files/' + sha256 + '.wav', bytes: callerWav().length, sha256, mime: 'audio/wav' as const };
  });
  return { version: 1, id, name, revision: id + '-fixture', installedAt: Date.now(), files, triggers: { '180': [files[0].id], gameshot: [files[0].id] } };
}

/** UI contract fixture; backend validation/download/import behavior has separate integration tests. */
export async function installCallerLibraryFixture(page: Page, count = 2) {
  const manifests = new Map<string, CallerManifest>();
  manifests.set('russ_bray', callerManifest('russ_bray', 'Russ Bray', count));
  let settings = { ...defaultCallerSettings, activeCallerId: 'russ_bray' };
  let failDownload = false;
  const entries: CallerLibraryEntry[] = sources.map(([id, name], index) => ({
    source: { id, name, type: index < 7 ? 'url' : 'zip', ...(index < 7 ? { baseUrl: 'https://unused.example/' + id + '/' } : { downloadUrl: 'https://unused.example/' + id + '.zip' }) },
    manifest: null, job: null,
  }));
  const counts = { manifests: 0, downloads: 0, bulk: 0, imports: 0, restores: 0, effects: 0 };
  let copiedSound: unknown;
  const updateSummary = (entry: CallerLibraryEntry) => {
    const manifest = manifests.get(entry.source.id);
    entry.manifest = manifest ? { version: 1, id: manifest.id, name: manifest.name, revision: manifest.revision, installedAt: manifest.installedAt,
      fileCount: manifest.files.length, totalBytes: manifest.files.reduce((sum, file) => sum + file.bytes, 0) } : null;
  };
  entries.forEach(updateSummary);
  function start(entry: CallerLibraryEntry, operation: 'download' | 'import' = 'download') {
    entry.job = { id: 'job-' + entry.source.id, callerId: entry.source.id, status: 'running', operation,
      total: 181, completed: 20, downloaded: 2, missing: 18, bytes: 3288, errors: [] };
    const fail = failDownload; failDownload = false;
    setTimeout(() => {
      if (!entry.job) return;
      if (fail) { entry.job = { ...entry.job, status: 'error', errors: ['Test: Quelldatei nicht erreichbar.'] }; return; }
      const manifest = callerManifest(entry.source.id, entry.source.name);
      manifests.set(entry.source.id, manifest); updateSummary(entry);
      entry.job = { ...entry.job, status: 'completed', total: 181, completed: 181, downloaded: 2, missing: 179 };
    }, 1400);
  }
  await page.route('**/api/dartbrain/callers**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/dartbrain/callers', '');
    if (path === '' && request.method() === 'GET') return route.fulfill({ json: { callers: entries } });
    if (path === '/settings') {
      if (request.method() === 'PUT') settings = request.postDataJSON();
      return route.fulfill({ json: settings });
    }
    if (path === '/download-all') { counts.bulk++; for (const entry of entries.filter(entry => entry.source.type !== 'import')) start(entry); return route.fulfill({ json: { started: entries.length } }); }
    if (path === '/import') {
      counts.imports++;
      const id = url.searchParams.get('id') ?? (counts.imports === 1 ? 'manual-fixture' : 'manual-fixture-' + counts.imports);
      let entry = entries.find(entry => entry.source.id === id);
      if (!entry) { entry = { source: { id, name: url.searchParams.get('name') ?? 'Importierte Stimme', type: 'import' }, manifest: null, job: null }; entries.push(entry); }
      start(entry, 'import'); return route.fulfill({ json: entry.job });
    }
    if (path === '/export') return route.fulfill({ contentType: url.searchParams.get('includePackages') === '1' ? 'application/zip' : 'application/json',
      body: Buffer.from(JSON.stringify({ format: 'dartbrain-caller-backup', version: 1, settings })) });
    if (path === '/restore') { counts.restores++; return route.fulfill({ json: { restored: true } }); }
    const parts = path.split('/').filter(Boolean), entry = entries.find(entry => entry.source.id === parts[0]);
    if (!entry) return route.fulfill({ status: 404, json: { error: 'Testpaket fehlt' } });
    if (parts[1] === 'files') return route.fulfill({ contentType: 'audio/wav', body: callerWav() });
    if (parts[1] === 'manifest') { counts.manifests++; return route.fulfill({ json: manifests.get(entry.source.id) }); }
    if (parts[1] === 'download') { counts.downloads++; start(entry); return route.fulfill({ json: entry.job }); }
    if (parts[1] === 'effect') { counts.effects++; return route.fulfill({ json: copiedSound }); }
    if (request.method() === 'DELETE') {
      manifests.delete(entry.source.id); entry.manifest = null; entry.job = null;
      if (entry.source.type === 'import') entries.splice(entries.indexOf(entry), 1);
      if (settings.activeCallerId === entry.source.id) { settings.activeCallerId = ''; settings.enabled = false; }
      return route.fulfill({ json: { deleted: true } });
    }
    return route.fulfill({ status: 400, json: { error: 'Unbekannte Testanfrage' } });
  });
  return { entries, manifests, counts, failNextDownload: () => { failDownload = true; }, settings: () => settings,
    setCopiedSound: (sound: unknown) => { copiedSound = sound; } };
}
