import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dartbrainDataDir, dartbrainEnv } from './dartbrainPaths';

export { dartbrainDataDir } from './dartbrainPaths';

export function writePrivateJson(name: string, value: unknown): void {
  const dir = dartbrainDataDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, randomUUID() + '.tmp');
  try {
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, join(dir, name));
  } finally { rmSync(tmp, { force: true }); }
}

function readOrCreateKeyFile(name: string, generate: () => string): string {
  const dir = dartbrainDataDir();
  const path = join(dir, name);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { writeFileSync(path, generate() + '\n', { flag: 'wx', mode: 0o600 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  }
  return readFileSync(path, 'utf8').trim();
}

/** The value never goes into a public config. */
function operatorKey(): string {
  const override = dartbrainEnv('ADMIN_KEY');
  if (override !== undefined) {
    if (override.length < 16) throw new Error('DARTBRAIN_ADMIN_KEY requires at least 16 characters');
    return override;
  }
  const stored = readOrCreateKeyFile('admin.key', () => randomBytes(24).toString('base64url'));
  if (stored.length < 16) throw new Error('Invalid DartBrain admin.key');
  return stored;
}

export function loadCameraDebugKey(): string | undefined {
  const override = dartbrainEnv('CAMERA_DEBUG_KEY');
  if (override && /^[a-f0-9]{32}$/.test(override)) return override;
  if (!process.argv.includes('--camera-debug')) return undefined;
  try {
    const stored = readOrCreateKeyFile('camera-debug.key', () => randomBytes(16).toString('hex'));
    if (/^[a-f0-9]{32}$/.test(stored)) return stored;
  } catch { /* The game server can start even when the diagnostic key is unavailable. */ }
  console.warn('Kameradiagnose deaktiviert: camera-debug.key im DartBrain-Datenordner prüfen.');
}

export function initializeOperatorKey(): void { operatorKey(); }

export function validOperatorKey(header?: string): boolean {
  const key = operatorKey();
  const bearer = /^Bearer (\S+)$/i.exec(header ?? '')?.[1];
  const hash = (text: string) => createHash('sha256').update(text).digest();
  return !!bearer && timingSafeEqual(hash(bearer), hash(key));
}
