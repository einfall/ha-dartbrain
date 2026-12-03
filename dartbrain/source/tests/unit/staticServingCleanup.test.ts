import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createReadStream, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { createServer, get, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, createReadStream: vi.fn(fs.createReadStream) };
});

let server: Server;
let directory: string;
let port: number;
let completed = 0;
const failures: unknown[] = [];

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'dartbrain-static-cleanup-'));
  const file = join(directory, 'large.bin');
  writeFileSync(file, '');
  // A sparse file larger than socket buffers keeps a transfer active until the browser aborts it.
  truncateSync(file, 16 * 1024 * 1024);
  vi.resetModules();
  vi.stubEnv('CLIENT_DIR', directory);
  const { createClientServing } = await import('../../src/server/staticServing');
  const serve = createClientServing(null)!;
  server = createServer((req, res) => {
    void serve(req, res).then(() => { completed++; }, error => { failures.push(error); });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  // Also clean up when a regression leaves a file stream paused after its response has closed.
  for (const result of vi.mocked(createReadStream).mock.results) {
    if (result.type === 'return') result.value.destroy();
  }
  await new Promise<void>(resolve => server.close(() => resolve()));
  rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('disk asset transfer cleanup', () => {
  it('closes file streams and settles handlers after repeated browser cancellations', async () => {
    const first = vi.mocked(createReadStream).mock.results.length;
    const finishedBefore = completed;
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise<void>((resolve, reject) => {
        const request = get({ host: '127.0.0.1', port, path: '/large.bin', agent: false }, res => {
          res.once('data', () => { res.destroy(); resolve(); });
          res.on('error', () => {});
        });
        request.once('error', reject);
      });
    }
    const streams = vi.mocked(createReadStream).mock.results.slice(first).map(result => result.value);
    expect(streams).toHaveLength(12);
    await vi.waitFor(() => {
      expect(streams.every(stream => stream.closed && stream.destroyed && stream.fd === null)).toBe(true);
      expect(completed - finishedBefore).toBe(12);
    });
    expect(failures).toEqual([]);
  });

  it('settles a read failure without leaving an unhandled request rejection', async () => {
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    vi.mocked(createReadStream).mockImplementationOnce(() => fs.createReadStream(join(directory, 'removed.bin')));
    const finishedBefore = completed;
    await new Promise<void>((resolve, reject) => {
      const request = get({ host: '127.0.0.1', port, path: '/large.bin', agent: false }, res => {
        res.resume();
        res.once('end', () => reject(new Error('A failed file read must terminate the response')));
        res.once('error', () => resolve());
      });
      request.once('error', () => resolve());
    });
    await vi.waitFor(() => expect(completed - finishedBefore).toBe(1));
    expect(failures).toEqual([]);
  });
});
