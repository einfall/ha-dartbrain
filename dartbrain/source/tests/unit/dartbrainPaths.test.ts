import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDartBrainDataDir, dartbrainDataDir, devClientRoots } from '../../src/server/dartbrainPaths';

describe('private DartBrain storage and web content roots', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dartbrain-paths-'));
    vi.stubEnv('DARTBRAIN_DIR', root);
    vi.stubEnv('DARTBRAIN_DATA_DIR', undefined);
    vi.stubEnv('CLIENT_DIR', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('allows the default private directory and a custom sibling of a web directory', () => {
    expect(dartbrainDataDir()).toBe(join(root, '.dartbrain'));
    expect(() => checkDartBrainDataDir(root)).not.toThrow();
    vi.stubEnv('CLIENT_DIR', join(root, 'www'));
    vi.stubEnv('DARTBRAIN_DATA_DIR', join(root, 'www-private'));
    expect(() => checkDartBrainDataDir(root)).not.toThrow();
  });

  it('finds data from an existing installation and gives the new data directory precedence', () => {
    const previous = join(root, '.dartcounter');
    const current = join(root, '.dartbrain');
    mkdirSync(previous);
    expect(dartbrainDataDir()).toBe(previous);
    mkdirSync(current);
    expect(dartbrainDataDir()).toBe(current);
  });

  it('requires separate directories for data, browser sources, and production assets', () => {
    const web = join(root, 'public-build');
    vi.stubEnv('CLIENT_DIR', web);
    expect(devClientRoots(root)).toEqual(['src/client', 'src/shared', 'node_modules'].map((d) => join(root, d)));
    for (const exposed of [...devClientRoots(root), join(root, 'dist', 'client'), web]) {
      vi.stubEnv('DARTBRAIN_DATA_DIR', join(exposed, 'storage'));
      expect(() => checkDartBrainDataDir(root)).toThrow(/separate directories/);
    }
  });

  it('resolves a linked parent when validating directories that will be created later', () => {
    const publicRoot = join(root, 'site');
    mkdirSync(publicRoot);
    symlinkSync(publicRoot, join(root, 'linked-site'), 'junction');
    vi.stubEnv('CLIENT_DIR', publicRoot);
    vi.stubEnv('DARTBRAIN_DATA_DIR', join(root, 'linked-site', 'yet-to-exist'));
    expect(() => checkDartBrainDataDir(root)).toThrow(/separate directories/);
  });
});
