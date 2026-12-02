// These settings belong to the whole server. Give each test its own instance, even when the
// regular suite is pointed at an already-running developer server.
import { expect, test as base } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mqttPacket, { type IPublishPacket } from 'mqtt-packet';

const root = fileURLToPath(new URL('../..', import.meta.url));
export const operatorKey = randomUUID();

interface LocalServer {
  url: string;
  restart: () => Promise<void>;
  readCameraLog: () => Promise<string>;
}

export const test = base.extend<{ dartbrainServer: LocalServer; cameraDebug: boolean; mediaEnabled:boolean; giphyApiKey: string | undefined }>({
  cameraDebug: [false, { option: true }],
  mediaEnabled: [false,{option:true}],
  giphyApiKey: [undefined, { option: true }],
  baseURL: async ({ dartbrainServer }, use) => use(dartbrainServer.url),
  dartbrainServer: async ({ cameraDebug, mediaEnabled,giphyApiKey }, use) => {
    const reservation = createServer();
    reservation.listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const { port } = reservation.address() as AddressInfo;
    await new Promise<void>((resolve) => reservation.close(() => resolve()));

    const directory = await mkdtemp(join(tmpdir(), 'dartbrain-e2e-'));
    const config = join(directory, 'config.json');
    await writeFile(config, JSON.stringify({
      server: { http: { enabled: true, port }, https: { enabled: false } },
      media: { enabled: mediaEnabled },
    }));
    let server: ChildProcess | undefined;
    async function start() {
      let output = '';
      server = spawn(process.execPath, ['--import', 'tsx/esm', 'src/server/index.ts', ...(cameraDebug ? ['--camera-debug'] : [])], {
        cwd: root,
        env: {
          ...process.env, NODE_ENV: 'test', DEV_CLIENT: '1', QUIET: '1',
          DARTBRAIN_CONFIG: config, DARTBRAIN_DATA_DIR: directory, DARTBRAIN_ADMIN_KEY: operatorKey,
          DARTBRAIN_GIPHY_API_KEY: giphyApiKey,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const collect = (data: Buffer) => { output = (output + data).slice(-5000); };
      server.stderr!.on('data', collect);
      server.stdout!.on('data', collect);
      await expect.poll(() => output, { timeout: 20_000 }).toContain('DartBrain server listening on:');
    }
    async function stop(signal: NodeJS.Signals = 'SIGTERM') {
      if (!server || server.exitCode !== null || server.signalCode !== null) return;
      const exited = once(server, 'exit');
      server.kill(signal);
      const timeout = setTimeout(() => server?.kill('SIGKILL'), 2000);
      try { await exited; } finally { clearTimeout(timeout); }
    }
    try {
      await start();
      await use({ url: `http://127.0.0.1:${port}`, restart: async () => { await stop('SIGKILL'); await start(); },
        readCameraLog: () => readFile(join(directory, 'camera-debug.log'), 'utf8') });
    } finally {
      await stop();
      await rm(directory, { recursive: true, force: true });
    }
  },
});

export async function startTestBroker() {
  const messages: IPublishPacket[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const parser = mqttPacket.parser();
    parser.on('packet', (packet) => {
      if (packet.cmd === 'connect') {
        connections++;
        const authenticated = packet.username === 'board' && packet.password?.toString() === 'test-only';
        socket.write(mqttPacket.generate({ cmd: 'connack', sessionPresent: false, returnCode: authenticated ? 0 : 4 }));
      }
      if (packet.cmd === 'publish') {
        messages.push(packet);
        if (packet.qos === 1 && packet.messageId !== undefined) socket.write(mqttPacket.generate({ cmd: 'puback', messageId: packet.messageId }));
      }
      if (packet.cmd === 'pingreq') socket.write(mqttPacket.generate({ cmd: 'pingresp' }));
    });
    socket.on('data', (chunk) => parser.parse(Buffer.from(chunk)));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: (server.address() as AddressInfo).port, messages, connections: () => connections,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
