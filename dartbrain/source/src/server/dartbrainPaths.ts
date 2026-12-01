import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export function deploymentDir(): string | undefined {
  return process.env.DARTBRAIN_DIR ?? process.env.INSTADARTS_DIR;
}

export function dartbrainEnv(name: string): string | undefined {
  return process.env['DARTBRAIN_' + name] ?? process.env['DARTCOUNTER_' + name];
}

export function dartbrainDataDir(): string {
  const override = dartbrainEnv('DATA_DIR');
  if (override !== undefined) return resolve(override);
  const home = deploymentDir() ?? process.cwd();
  const current = resolve(home, '.dartbrain');
  const previous = resolve(home, '.dartcounter');
  return !existsSync(current) && existsSync(previous) ? previous : current;
}

/** These are the only source directories needed by a browser during development. */
export function devClientRoots(projectDir: string): string[] {
  return ['src/client', 'src/shared', 'node_modules'].map((path) => resolve(projectDir, path));
}

/** Resolve existing symlinks even when the final storage or build directory is yet to be created. */
function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    const parent = dirname(path);
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw error;
    return join(canonicalPath(parent), basename(path));
  }
}

function contains(parent: string, child: string): boolean {
  const difference = relative(parent, child);
  return !isAbsolute(difference) && difference !== '..' && !difference.startsWith('..' + sep);
}

/** Check both before serving from disk and before Vite copies its public assets into a build. */
export function checkDartBrainDataDir(projectDir = process.cwd()): void {
  const privateDir = canonicalPath(dartbrainDataDir());
  const publicRoots = [...devClientRoots(projectDir), resolve(projectDir, 'dist/client')];
  if (process.env.CLIENT_DIR) publicRoots.push(resolve(process.env.CLIENT_DIR));
  for (const root of publicRoots) {
    const publicDir = canonicalPath(root);
    if (contains(publicDir, privateDir) || contains(privateDir, publicDir)) {
      throw new Error(`DARTBRAIN_DATA_DIR and the web directory ${root} must be separate directories.`);
    }
  }
}
