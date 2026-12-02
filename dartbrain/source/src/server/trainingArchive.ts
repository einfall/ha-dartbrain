/** Original PNGs are content-addressed, never edited and never evicted by a quota. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, statfs, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { dartbrainDataDir } from './dartbrainPaths';
import { InputError } from './effectAssets';

export const ARCHIVE_RESERVE_BYTES = 256 * 1024 * 1024;
export const archiveRoot = () => join(dartbrainDataDir(), 'training-archive');
export const archivePath = (hash: string) => {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new InputError('Ungültige Bildreferenz.');
  return join(archiveRoot(), hash + '.png');
};

export async function archivePng(bytes: Buffer): Promise<string> {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const directory = archiveRoot();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    const stored = await readFile(archivePath(hash));
    if (!stored.equals(bytes)) throw new InputError('Ein Originalbild im Archiv ist beschädigt. Aufnahme pausiert.', 507);
    return hash;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const space = await statfs(directory);
  if (Number(space.bavail) * Number(space.bsize) - bytes.length < ARCHIVE_RESERVE_BYTES)
    throw new InputError('Zu wenig freier Speicher. Die Aufnahme wurde pausiert; Originalbilder bleiben erhalten.', 507);
  const temporary = join(directory, '.' + randomUUID() + '.tmp');
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(bytes); await file.sync(); }
    finally { await file.close(); }
    // Link rather than overwrite: parallel uploads cannot replace a committed original.
    const { link } = await import('node:fs/promises');
    try { await link(temporary, archivePath(hash)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  } finally { await unlink(temporary).catch(() => {}); }
  const folder = await open(directory, 'r');
  try { await folder.sync(); } finally { await folder.close(); }
  return hash;
}

export async function readArchive(hash: string): Promise<Buffer> {
  const bytes = await readFile(archivePath(hash));
  if (createHash('sha256').update(bytes).digest('hex') !== hash)
    throw new InputError('Das Originalbild ist beschädigt. Bitte die App-Sicherung prüfen.', 500);
  return bytes;
}

/** Caller holds the collection mutation lock so no upload/snapshot can race garbage collection. */
export async function collectUnusedOriginals(used: Set<string>): Promise<number> {
  let released = 0;
  for (const name of await readdir(archiveRoot()).catch(() => [] as string[])) {
    const match = /^([a-f0-9]{64})\.png$/.exec(name);
    // The mutation lock excludes active writes. These temporary files can only be crash leftovers.
    const temporary = /^\.[a-f0-9-]{36}\.tmp$/.test(name);
    if ((!match && !temporary) || (match && used.has(match[1]))) continue;
    const path = join(archiveRoot(), name);
    const file = await open(path, 'r');
    try { released += Number((await file.stat()).size); } finally { await file.close(); }
    await unlink(path);
  }
  return released;
}
