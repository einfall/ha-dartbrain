import { appendFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { dartbrainDataDir } from './dartbrainPaths';
import type { CameraDiagnosticEntry } from '../shared/cameraDiagnostics';

export const cameraDiagnosticsEnabled = process.argv.includes('--camera-debug');
export const cameraDiagnosticsLog = join(dartbrainDataDir(), 'camera-debug.log');
const MAX_LOG_BYTES = 32 * 1024 * 1024;
let bytes: number | undefined;
let writing = Promise.resolve();
let reportedError = false;

function append(source: 'browser' | 'server', events: readonly object[]): Promise<void> {
  const received = new Date().toISOString();
  const text = events.map(event => JSON.stringify({ received, source, ...event })).join('\n') + '\n';
  const length = Buffer.byteLength(text);
  const next = writing.then(async () => {
    bytes ??= await stat(cameraDiagnosticsLog).then(file => file.size, (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return 0;
      throw error;
    });
    if (bytes + length > MAX_LOG_BYTES) {
      await rename(cameraDiagnosticsLog, cameraDiagnosticsLog + '.1');
      bytes = 0;
    }
    await appendFile(cameraDiagnosticsLog, text, { mode: 0o600 });
    bytes += length;
    reportedError = false;
  });
  writing = next.catch(() => {
    if (!reportedError) console.warn('DartBrain: Kameradiagnose konnte nicht gespeichert werden.');
    reportedError = true;
  });
  return next;
}

export const writeBrowserDiagnostics = (events: CameraDiagnosticEntry[]) => append('browser', events);

export function cameraScoringDiagnostic(event: string, details?: Record<string, unknown> | (() => Record<string, unknown>)): void {
  if (!cameraDiagnosticsEnabled) return;
  void append('server', [{ event, details: typeof details === 'function' ? details() : details }])
    .catch(() => { /* The writer reports the error. */ });
}
