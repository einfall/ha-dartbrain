import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { connect, type MqttClient } from 'mqtt';
import type { BackupMqtt } from '../shared/backup';
import type { DartHitEvent, FinalizedVisitEvent } from '../shared/dartEvents';
import type { GameEvent } from '../shared/gameEvents';
import type { MatchState, ModeView } from '../shared/types';
import { standingsOf } from '../shared/matchFormat';
import { defaultMqttAutomation, mqttEventTypes, type MqttAutomation } from '../shared/mqttAutomation';
import { dartbrainDataDir, writePrivateJson } from './dartbrainStorage';

interface Settings {
  enabled: boolean;
  tls: boolean;
  host: string;
  port: number;
  username: string;
  password: string;
  topic: string;
  visitTopic: string;
  transport?: 'websocket';
  path?: string;
  automation?: MqttAutomation;
}

interface StoredSettings extends Settings {
  revision: string;
  /** Hash of the configuring display's persistent board cookie. Never sent to frontends. */
  boardKey: string;
}

const initial: StoredSettings = {
  enabled: false, tls: false, host: '', port: 1883, username: '', password: '',
  topic: 'dartbrain/wurf', visitTopic: 'dartbrain/aufnahme', boardKey: '', revision: 'initial',
};
let settings = initial;
let active: MqttClient | undefined;
let activity = { sent: 0, skipped: 0 };
let latestState: object | undefined;

export function mqttSettingsRevision(): string {
  return settings.revision;
}

export function mqttBoardKey(): string | null { return settings.boardKey || null; }

export function readMqttSettings() {
  const { password, boardKey, revision, ...fields } = settings;
  const status = !fields.enabled ? 'disabled' : active?.connected ? 'connected'
    : active?.reconnecting || !active ? 'disconnected' : 'connecting';
  return { ...fields, automation: fields.automation ?? defaultMqttAutomation, hasPassword: Boolean(password), status, activity };
}

function automationSettings(value: unknown): MqttAutomation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ungültige Automatisierung.');
  const { baseTopic, events, state, discovery } = value as Partial<MqttAutomation>;
  const topic = typeof baseTopic === 'string' ? baseTopic.trim().replace(/\/+$/, '') : '';
  if (!topic || /[+#\u0000-\u001f]/.test(topic) || Buffer.byteLength(topic) > 1024) throw new Error('Das Basis-Topic ist ungültig.');
  if (!events || !mqttEventTypes.every(event => typeof events[event] === 'boolean') || typeof state !== 'boolean' || typeof discovery !== 'boolean') {
    throw new Error('Ungültige Ereignisauswahl.');
  }
  return { baseTopic: topic, events: Object.fromEntries(mqttEventTypes.map(event => [event, events[event]])) as MqttAutomation['events'], state, discovery };
}

/** Full settings form; the password is write-only and may be omitted on later edits. */
function validated(raw: unknown, previous: Settings): Settings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('MQTT-Einstellungen fehlen.');
  const data = raw as Record<string, unknown>;
  if (typeof data.enabled !== 'boolean' || typeof data.tls !== 'boolean')
    throw new Error('Ungültige MQTT-Schalter.');
  if (typeof data.port !== 'number' || !Number.isInteger(data.port) || data.port < 1 || data.port > 65535)
    throw new Error('Der Port muss zwischen 1 und 65535 liegen.');
  if (typeof data.host !== 'string' || typeof data.username !== 'string' || typeof data.topic !== 'string')
    throw new Error('Host, Benutzername und Topic müssen Text sein.');
  let host = data.host.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']') && isIP(host.slice(1, -1)) === 6) host = host.slice(1, -1);
  if ((data.enabled && !host) || (host && !isIP(host) && !/^(?=.{1,253}$)[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?$/.test(host)))
    throw new Error('Bitte nur die IP-Adresse oder den Hostnamen des Brokers eingeben.');
  const topic = data.topic.trim();
  if (!topic || /[+#\u0000-\u001f]/.test(topic) || Buffer.byteLength(topic) > 65535)
    throw new Error('Ein gültiges MQTT-Topic ohne Platzhalter angeben.');
  // Older configurations have only a hit topic; preserve it even if it uses the new default.
  const visitValue = data.visitTopic === undefined
    ? (topic === previous.visitTopic ? '' : previous.visitTopic) : data.visitTopic;
  if (typeof visitValue !== 'string') throw new Error('Das Aufnahme-Topic muss Text sein.');
  const visitTopic = visitValue.trim();
  if (visitTopic && (visitTopic === topic || /[+#\u0000-\u001f]/.test(visitTopic) || Buffer.byteLength(visitTopic) > 65535))
    throw new Error('Ein eigenes Aufnahme-Topic ohne Platzhalter angeben oder das Feld leeren.');
  if (data.password !== undefined && typeof data.password !== 'string')
    throw new Error('Ungültiges MQTT-Passwort.');
  const username = data.username.trim();
  if (data.transport !== undefined && data.transport !== 'tcp' && data.transport !== 'websocket') throw new Error('Unbekanntes MQTT-Protokoll.');
  const transport = data.transport === 'websocket' ? 'websocket' : undefined;
  const path = transport ? data.path ?? '/mqtt' : undefined;
  if (path !== undefined && (typeof path !== 'string' || !/^\/(?!\/)[^\s?#]{0,1023}$/.test(path))) throw new Error('Der WebSocket-Pfad ist ungültig.');
  if (username.includes('\0') || Buffer.byteLength(username) > 65535)
    throw new Error('Ungültiger MQTT-Benutzername.');
  const sameBroker = host === previous.host && data.port === previous.port && data.tls === previous.tls && username === previous.username &&
    transport === previous.transport && path === previous.path;
  if (data.password === undefined && !sameBroker && previous.password)
    throw new Error('Neue Brokerdaten: Bitte das Passwort erneut eingeben oder ausdrücklich leeren.');
  const password = typeof data.password === 'string' ? data.password : previous.password;
  if (Buffer.byteLength(password) > 65535 || (password && !username))
    throw new Error('Für ein Passwort wird ein gültiger Benutzername benötigt.');
  return { enabled: data.enabled, tls: data.tls, host, port: data.port, username, password, topic, visitTopic,
    ...(transport && { transport, path: path as string }),
    ...(data.automation === undefined ? previous.automation && { automation: previous.automation } : { automation: automationSettings(data.automation) }) };
}

function open(settings: Settings, reconnect: boolean): MqttClient {
  return connect({
    manualConnect: true,
    protocolVersion: 4, protocol: settings.transport === 'websocket' ? (settings.tls ? 'wss' : 'ws') : (settings.tls ? 'mqtts' : 'mqtt'),
    path: settings.path,
    host: settings.host, port: settings.port, username: settings.username || undefined,
    password: settings.password || undefined, rejectUnauthorized: true,
    clean: true, queueQoSZero: false, connectTimeout: 5000,
    reconnectPeriod: reconnect ? 3000 : 0, reconnectOnConnackError: reconnect,
  });
}

function useSettings(next: StoredSettings): void {
  const before = settings;
  const clientBefore = active;
  if (clientBefore?.connected && before.automation?.discovery && (!next.enabled || !next.automation?.discovery || before.boardKey !== next.boardKey ||
    before.host !== next.host || before.port !== next.port || before.transport !== next.transport || before.path !== next.path || before.tls !== next.tls)) {
    clientBefore.publish(discoveryTopic(before), '', { qos: 1, retain: true }, () => clientBefore.end(true));
    const timer = setTimeout(() => clientBefore.end(true), 2000);
    timer.unref();
    clientBefore.once('end', () => clearTimeout(timer));
  } else clientBefore?.end(true);
  active = undefined;
  if (before.boardKey !== next.boardKey) latestState = undefined;
  settings = next;
  if (!next.enabled) return;
  const client = open(next, true);
  active = client;
  // MQTT.js handles reconnects. A down broker must never interrupt scoring.
  client.on('error', () => {});
  client.on('connect', () => {
    if (client !== active || !next.automation) return;
    if (next.automation.discovery) publishDiscovery(client, next);
    if (next.automation.state && latestState) client.publish(next.automation.baseTopic + '/state', JSON.stringify(latestState), { qos: 0 });
  });
  client.connect();
}

function discoveryTopic(settings: StoredSettings): string {
  // Home Assistant uses the topic as a persistent discovery identity.
  return 'homeassistant/event/dartcounter_' + createHash('sha256').update(settings.boardKey).digest('hex').slice(0, 12) + '/config';
}

function publishDiscovery(client: MqttClient, settings: StoredSettings): void {
  const topic = discoveryTopic(settings);
  const id = topic.split('/')[2];
  client.publish(topic, JSON.stringify({ unique_id: id, name: 'DartBrain-Ereignisse', state_topic: settings.automation!.baseTopic + '/events',
    event_types: mqttEventTypes, device: { identifiers: [id], name: 'DartBrain' } }), { qos: 1, retain: true });
}

export function initializeMqtt(): void {
  try {
    const raw = JSON.parse(readFileSync(join(dartbrainDataDir(), 'mqtt.json'), 'utf8'));
    if (!(raw?.boardKey === '' && raw.enabled === false) && (typeof raw?.boardKey !== 'string' || !/^[0-9a-f]{64}$/.test(raw.boardKey))) {
      throw new Error('Invalid saved board identity');
    }
    useSettings({
      ...validated(raw, initial), boardKey: raw.boardKey,
      revision: typeof raw.revision === 'string' ? raw.revision : 'legacy',
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('Gespeicherte MQTT-Einstellungen konnten nicht geladen werden.');
    }
  }
}

export function saveMqttSettings(body: unknown, boardKey: string) {
  if (!(boardKey === '' && (body as Partial<Settings> | null)?.enabled === false) && !/^[0-9a-f]{64}$/.test(boardKey)) throw new Error('Die Identität der Spielanzeige fehlt.');
  const next = { ...validated(body, settings), boardKey, revision: randomUUID() };
  writePrivateJson('mqtt.json', next);
  useSettings(next);
  return readMqttSettings();
}

/** Portable broker options deliberately omit the saved password and the owner cookie. */
export function exportBrokerSettings(): BackupMqtt {
  const { host, port, topic, visitTopic, username, enabled, tls, password, transport, path, automation } = settings;
  return { host, port, topic, visitTopic, username, enabled, tls, needsPassword: Boolean(password),
    ...(transport && { transport, path }), ...(automation && { automation }) };
}

/** Never reuse a local credential with a different destination, identity or TLS policy. */
export function brokerOptionsForRestore(raw: BackupMqtt) {
  if (typeof raw.needsPassword !== 'boolean') throw new Error('Ungültige MQTT-Sicherung.');
  const next = validated({ host: raw.host, port: raw.port, topic: raw.topic, visitTopic: raw.visitTopic,
    enabled: raw.enabled, username: raw.username, tls: raw.tls, transport: raw.transport, path: raw.path, automation: raw.automation }, initial);
  const sameBroker = next.host === settings.host && next.port === settings.port
    && next.tls === settings.tls && next.username === settings.username && next.transport === settings.transport && next.path === settings.path;
  next.password = sameBroker ? settings.password : '';
  if (raw.needsPassword && !next.password) next.enabled = false;
  return next;
}

/** A temporary clean session tests the form without touching the running publisher or emitting a dart. */
export async function testMqttSettings(body: unknown): Promise<void> {
  const next = validated(body, settings);
  if (!next.host) throw new Error('Die Broker-Adresse fehlt.');
  const client = open(next, false);
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (reason?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.end(true);
      if (reason) reject(new Error(reason));
      else resolve();
    };
    const timer = setTimeout(() => finish('Der MQTT-Broker antwortet nicht.'), 6000);
    client.once('connect', () => finish());
    client.on('error', () => finish('MQTT-Verbindung fehlgeschlagen. Adresse, TLS und Zugangsdaten prüfen.'));
    client.once('close', () => finish('Der MQTT-Broker hat die Verbindung geschlossen.'));
    try { client.connect(); } catch { finish('MQTT-Verbindung konnte nicht gestartet werden.'); }
  });
}

export function publishDartEvent(event: DartHitEvent | FinalizedVisitEvent | GameEvent, boardKey: string | undefined | null): void {
  if (!settings.enabled || !boardKey || boardKey !== settings.boardKey) return;
  const automation = settings.automation;
  if (automation && !automation.events[event.event_type]) return;
  const legacy = event.event_type === 'dart_hit' ? settings.topic : event.event_type === 'visit_finalized' ? settings.visitTopic : '';
  const topics = new Set([legacy, automation ? automation.baseTopic + '/events' : ''].filter(Boolean));
  if (!topics.size) return;
  if (!active?.connected) { activity.skipped++; return; }
  for (const topic of topics) active.publish(topic, JSON.stringify(event), { qos: 0, retain: false });
  activity.sent++;
}

export function publishMqttState(match: MatchState, view: ModeView, boardKey: string): void {
  if (!settings.enabled || !settings.automation?.state || boardKey !== settings.boardKey) return;
  const standings = standingsOf(match.legs, match.settings);
  latestState = { match_id: match.id, status: match.status, mode: match.settings.mode, leg: match.legs.length + Number(match.status === 'in_progress'),
    current_player_id: match.players[match.currentPlayerIndex]?.id, settings: match.settings,
    players: match.players.map(player => ({ id: player.id, name: player.name, score: view.playerScores[player.id],
      legs: standings.legWins[player.id] ?? 0, sets: standings.setWins[player.id] ?? 0 })),
    darts: match.currentVisit?.darts.map(dart => ({ field: dart.score.label, points: dart.score.points })) ?? [] };
  if (active?.connected) active.publish(settings.automation.baseTopic + '/state', JSON.stringify(latestState), { qos: 0 });
}
