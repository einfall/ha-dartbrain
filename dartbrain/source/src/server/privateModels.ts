import { createHash, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readFile, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isLocalAlternativeModel, type LocalAlternativeModelKey } from '../shared/vision/detectorSettings';
import { CONFIG } from './config';
import { findSessionSocket, getClient } from './connections';
import { dartbrainDataDir, validOperatorKey } from './dartbrainStorage';
import { verifiedCameraOwner } from './devices';
import { InputError } from './effectAssets';
import { isLocalMatchController } from './localMatchAccess';
import { isInstallationBrowser, isTrustedSettingsBrowser } from './settingsPeers';
import { isWebSocketOriginAllowed } from './websocketOrigin';

const privateModels = {
  dart_sense: { name: 'dart-sense.onnx', size: 12_090_970, sha256: '764bfe002688e5cf9c7b91fdd3af2b0f529128e4b4ab6836b05343fcafe616c4' },
  deepdarts_d2: { name: 'deepdarts_d2.tflite', size: 23_587_292, sha256: '395cde242447371b5fa8fb37af1117de8425513461db6c3f119bcb5efb279975' },
  deepdarts_d1: { name: 'deepdarts_d1.tflite', size: 23_587_292, sha256: '8bcaa21b54b053649a4b93929a5e97426e8d4f2eeeee3d749ef77a856df91a3b' },
} satisfies Record<LocalAlternativeModelKey, { name: string; size: number; sha256: string }>;
const keys = Object.keys(privateModels) as LocalAlternativeModelKey[];

const lan = new BlockList();
for (const [address, prefix] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) {
  lan.addSubnet(address, prefix);
}
for (const [address, prefix] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) {
  lan.addSubnet(address, prefix, 'ipv6');
}

async function isAuthenticatedIngress(req: IncomingMessage): Promise<boolean> {
  const presented = req.headers['x-dartbrain-model-proxy'];
  if (req.headers['x-ingress-path'] !== '/api/ingress/dartbrain_app'
    || typeof presented !== 'string' || !/^[0-9a-f]{64}$/.test(presented)
    || !isTrustedSettingsBrowser(req)) return false;
  const secret = await readFile(join(dartbrainDataDir(), 'private-model-proxy'), 'utf8').catch(() => '');
  const expected = secret.trim();
  return /^[0-9a-f]{64}$/.test(expected)
    && timingSafeEqual(Buffer.from(presented, 'hex'), Buffer.from(expected, 'hex'));
}

async function authorize(req: IncomingMessage) {
  const peer = req.socket.remoteAddress?.replace(/^::ffff:(?=\d)/, '') ?? '';
  const family = isIP(peer);
  if (!family || !lan.check(peer, family === 4 ? 'ipv4' : 'ipv6')
    || (req.headers['sec-fetch-site'] !== undefined && req.headers['sec-fetch-site'] !== 'same-origin')
    || !isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) {
    throw new InputError('Private Modelle sind nur direkt im Heimnetz verfügbar.', 403);
  }
  if (await isAuthenticatedIngress(req)) return;
  if (req.headers.forwarded !== undefined || req.headers['x-forwarded-for'] !== undefined
    || req.headers['x-forwarded-host'] !== undefined) {
    throw new InputError('Private Modelle sind nur direkt im Heimnetz oder im Home-Assistant-Panel verfügbar.', 403);
  }
  if (validOperatorKey(req.headers.authorization) || isTrustedSettingsBrowser(req) || isLocalMatchController(req)) return;
  if (isInstallationBrowser(req)) {
    const owner = verifiedCameraOwner(req.headers['x-dartbrain-device'], req.headers['x-dartbrain-device-token']);
    const socket = owner && findSessionSocket(owner);
    if (socket && socket.readyState === socket.OPEN && !getClient(socket)?.isSpectator) return;
  }
  throw new InputError('Private Modelle sind nur für verbundene Spielanzeigen und Kameras verfügbar.', 401);
}

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};
const verified = new Map<LocalAlternativeModelKey, string>();

async function openVerifiedModel(directory: string, key: LocalAlternativeModelKey): Promise<FileHandle | null> {
  const expected = privateModels[key];
  const path = join(directory, expected.name);
  let file: FileHandle | undefined;
  try {
    if (!(await lstat(directory)).isDirectory()) return null;
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat({ bigint: true });
    if (stat.isFile() && stat.size === BigInt(expected.size)) {
      const identity = `${path}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
      if (verified.get(key) !== identity) {
        const hash = createHash('sha256');
        for await (const chunk of file.createReadStream({ start: 0, end: expected.size - 1, autoClose: false })) hash.update(chunk);
        if (hash.digest('hex') === expected.sha256) verified.set(key, identity);
      }
      if (verified.get(key) === identity) return file;
    }
  } catch (error) {
    if (file) await file.close();
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
    throw error;
  }
  await file?.close();
  return null;
}

export async function handlePrivateModels(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const prefix = '/private-models';
  if (path !== prefix && !path.startsWith(prefix + '/')) return false;
  await authorize(req);
  if (req.method !== 'GET') throw new InputError('GET erforderlich.', 405);

  const directory = join(dartbrainDataDir(), 'private-models');
  if (path === prefix) {
    const models: LocalAlternativeModelKey[] = [];
    for (const key of keys) {
      const file = await openVerifiedModel(directory, key);
      if (!file) continue;
      await file.close();
      models.push(key);
    }
    res.writeHead(200, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ models }));
  } else {
    const key = path.slice(prefix.length + 1);
    const file = isLocalAlternativeModel(key) ? await openVerifiedModel(directory, key) : null;
    if (!file || !isLocalAlternativeModel(key)) throw new InputError('Private Modelldatei nicht gefunden.', 404);
    const { size } = privateModels[key];
    try {
      res.writeHead(200, { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'X-DartBrain-Model-Bytes': size });
      await pipeline(file.createReadStream({ start: 0, end: size - 1, autoClose: false }), res);
    } finally { await file.close(); }
  }
  return true;
}
