import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DisplayNames } from '../shared/backup';
import { dartbrainDataDir, writePrivateJson } from './dartbrainStorage';
import { InputError } from './effectAssets';

function readNames(): Record<string, string> {
  try { return JSON.parse(readFileSync(join(dartbrainDataDir(), 'display-names.json'), 'utf8')); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; }
}

export function displayNames(owner: string | null, current: string | null): DisplayNames {
  const labels = readNames();
  function name(key: string | null): string | null {
    if (!key) return null;
    return labels[key] ?? 'Scheibe ' + createHash('sha256').update('display-label:' + key).digest('hex').slice(0, 6).toUpperCase();
  }
  return { owner: name(owner), current: name(current) };
}

export function renameDisplay(board: string, raw: unknown): string {
  const name = (raw as { name?: unknown } | null)?.name;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 48 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new InputError('Bitte einen Scheibennamen mit 1 bis 48 Zeichen angeben.');
  }
  const labels = readNames();
  labels[board] = name.trim();
  writePrivateJson('display-names.json', labels);
  return labels[board];
}
