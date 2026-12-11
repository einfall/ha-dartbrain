import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join, resolve } from 'node:path';

const addonDir = resolve(process.env.DARTBRAIN_DIR ?? '/data');
const dataDir = join(addonDir, 'dartbrain');
const config = join(addonDir, 'dartbrain-ha.config.json');

function readOptions() {
  try {
    return JSON.parse(readFileSync(join(addonDir, 'options.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function sslFile(name) {
  if (!/^[\w.-]+$/.test(name) || name === '.' || name === '..') {
    throw new Error('Zertifikat und Schlüssel müssen Dateinamen aus dem Ordner /ssl sein.');
  }
  return resolve('/ssl', name);
}

const { https_port = 3001, certificate = '', private_key = '', settings_clients = [] } = readOptions();
if (!Number.isInteger(https_port) || https_port < 1 || https_port > 65535) {
  throw new Error('https_port muss eine ganze Zahl zwischen 1 und 65535 sein.');
}
if (Boolean(certificate) !== Boolean(private_key)) {
  throw new Error('Gib Zertifikat und privaten Schlüssel gemeinsam an oder lass beide leer.');
}
if (!Array.isArray(settings_clients) || !settings_clients.every(address => typeof address === 'string' && isIP(address))) {
  throw new Error('settings_clients muss eine Liste von IP-Adressen sein.');
}

const https = { enabled: true, port: https_port };
if (certificate) {
  https.cert = sslFile(certificate);
  https.key = sslFile(private_key);
} else {
  // A local reverse proxy can keep trusting this installation certificate across restarts
  // and interface changes. Store the pair privately in the add-on's persistent data.
  const tlsDir = join(dataDir, 'tls');
  const cert = join(tlsDir, 'certificate.pem');
  const key = join(tlsDir, 'private-key.pem');
  if (existsSync(tlsDir)) {
    if (!existsSync(cert) || !existsSync(key)) throw new Error('Das feste DartBrain-Zertifikat braucht beide Dateien unter /data/dartbrain/tls.');
    Object.assign(https, { cert, key });
  }
}

mkdirSync(dataDir, { recursive: true, mode: 0o700 });
writeFileSync(join(dataDir, 'settings-clients.json'), JSON.stringify(settings_clients), { mode: 0o600 });
writeFileSync(config, JSON.stringify({
  server: { http: { enabled: false }, https },
  media: { iceUrls: [] },
}), { mode: 0o600 });

process.env.DARTBRAIN_DIR = addonDir;
process.env.DARTBRAIN_CONFIG = config;
process.env.DARTBRAIN_DATA_DIR = dataDir;
await import('./src/server/start.ts');
