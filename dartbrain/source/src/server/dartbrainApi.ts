import { dartbrainEnv } from './dartbrainPaths';
import { initializeSessionLog } from './sessionLog';
import { handleSessionLogApi } from './sessionLogApi';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { dartbrainDataDir, initializeOperatorKey, loadCameraDebugKey, validOperatorKey } from './dartbrainStorage';
import { boardBinding, MAX_BACKUP_BYTES } from '../shared/backup';
import { applyBackup, backupCatalog, exportSelectedManifest, exportBackup, exportManifest, finishBackupImport, previewBackup } from './backup';
import { handleCameraPreview } from './cameraPreview';
import { handlePrivateModels } from './privateModels';
import { handleCallerApi } from './callerApi';
import { handleTrainingFrame } from './trainingApi';
import {handleCollectionApi} from './trainingCollectionApi';
import {onCollectionChanged,migrateOriginalArchive} from './trainingCollection';
import { saveTrainingSettings, trainingStatus, trainingRevision } from './trainingStore';
import { refreshTrainingScorers } from './scoringDevices';
import { deleteProfile, listProfiles, profileHistory, recentLocalMatch, saveProfile } from './profiles';
import { isWebSocketOriginAllowed } from './websocketOrigin';
import { CONFIG } from './config';
import { displayNames, renameDisplay } from './displayNames';
import { ensureBoardKey } from './dartbrainBoard';
import { isCollectionController } from './collectionAccess';
import { isTrustedSettingsBrowser } from './settingsPeers';
import { isLocalMatchController } from './localMatchAccess';
import { ASSET_PREFIX, InputError, MAX_ASSET_BYTES, mediaKind, serveEffectAsset, storeEffectAsset } from './effectAssets';
import { importEffectAsset, readLimited } from './effectImport';
import { myinstantsAudioUrl, searchMyinstants } from './myinstants';
import { previewOnlineSound } from './onlineSoundPreview';
import { searchVoicy, voicyAudioUrl } from './voicy';
import { readGiphyEmbed } from './giphyEmbed';
import { unavailableLocalResumeIds, watchableMatches } from './watchableMatches';
import { endLocalMatchFromHome } from './wsHandler';
import { cleanUnusedEffects, readEffects, saveEffects } from './effectSettings';
import { initializeMqtt, mqttBoardKey, mqttSettingsRevision, readMqttSettings, saveMqttSettings, testMqttSettings } from './mqtt';
import { allClients, send } from './connections';
import { CAMERA_DIAGNOSTIC_BATCH, CAMERA_DIAGNOSTIC_ENTRY_BYTES, type CameraDiagnosticEntry } from '../shared/cameraDiagnostics';
import { cameraDiagnosticsLog, writeBrowserDiagnostics } from './cameraDiagnostics';

function refreshImportedSettings(): void {
  refreshTrainingScorers();
  for (const [ws, client] of allClients()) if (!client.deviceId) send(ws, { type: 'effects_changed' });
}

let assetSweep: ReturnType<typeof setInterval> | undefined;
let collectionListenerInstalled=false;

function recoverAndClean(): void {
  try {
    if (finishBackupImport()) refreshImportedSettings();
    cleanUnusedEffects();
  } catch { console.warn('DartBrain: Einstellungsimport oder Medienbereinigung ausstehend. Bitte Datenverzeichnis prüfen.'); }
}

export function initializeDartBrain(quiet: boolean): void {
  try {
    initializeOperatorKey();
    if (!quiet && !dartbrainEnv('ADMIN_KEY')) console.log('DartBrain operator key file:', join(dartbrainDataDir(), 'admin.key'));
  } catch { console.warn('DartBrain operator settings unavailable. Check data directory permissions or DARTBRAIN_ADMIN_KEY.'); }
  if(!collectionListenerInstalled){onCollectionChanged(()=>refreshTrainingScorers());collectionListenerInstalled=true;}
  void migrateOriginalArchive().catch(()=>console.warn('Originalarchiv bleibt erhalten; Archivierung muss geprüft werden.'));
  initializeSessionLog();
  initializeMqtt();
  recoverAndClean();
  assetSweep ??= setInterval(recoverAndClean, 60 * 60 * 1000).unref();
}

const prefix = '/api/dartbrain';
const previousProfileRequest = /^\/api\/dartcounter\/profiles(?:\/[^/?]+)?(?:\?|$)/;
const tag = (settings: unknown) => '"' + createHash('sha256').update(JSON.stringify(settings)).digest('hex') + '"';
const cameraDebugKey = loadCameraDebugKey();

export function reportCameraDiagnostics(httpsUrls: readonly string[]): void {
  if (!cameraDebugKey) return;
  console.log('Kameradiagnose-Protokoll:', cameraDiagnosticsLog);
  if (httpsUrls.length === 0) {
    console.log('Für die Kameradiagnose an die HTTPS-Adresse der App anhängen: #kamera-debug=' + cameraDebugKey);
    return;
  }
  console.log('Kameradiagnose auf dem iPad öffnen:');
  for (const url of httpsUrls) console.log(`  ${url}/#kamera-debug=${cameraDebugKey}`);
}

function json(res: ServerResponse, status: number, value: unknown, etag?: string): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...(etag ? { ETag: etag } : {}),
  });
  res.end(JSON.stringify(value));
}

async function readJson(req: IncomingMessage, limit = 128 * 1024): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new InputError('JSON-Anfrage erwartet.', 415);
  const body = await readLimited(req, limit);
  try { return JSON.parse(body.toString('utf8')); } catch { throw new InputError('Ungültiges JSON.'); }
}

function authorizeCameraDiagnostics(req: IncomingMessage): void {
  if (!cameraDebugKey) throw new InputError('Kameradiagnose ist deaktiviert.', 404);
  if (req.method !== 'POST') throw new InputError('Methode für die Kameradiagnose nicht unterstützt.', 405);
  const key = req.headers['x-camera-debug-key'];
  if (typeof key === 'string' && /^[a-f0-9]{32}$/.test(key) &&
      timingSafeEqual(Buffer.from(key), Buffer.from(cameraDebugKey)) &&
      isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) return;
  if (isTrustedSettingsBrowser(req)) return;
  throw new InputError('Kameradiagnose nicht freigegeben.', 403);
}

function validDiagnostic(value: unknown): value is CameraDiagnosticEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<CameraDiagnosticEntry>;
  return typeof entry.session === 'string' && /^[a-f0-9]{16}$/.test(entry.session) &&
    typeof entry.sequence === 'number' && Number.isSafeInteger(entry.sequence) && entry.sequence > 0 &&
    (entry.elapsedMs === undefined || (Number.isSafeInteger(entry.elapsedMs) && entry.elapsedMs >= 0)) &&
    typeof entry.event === 'string' && /^[a-z][a-z0-9.-]{0,79}$/.test(entry.event);
}

async function logCameraDiagnostic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  authorizeCameraDiagnostics(req);
  const body = await readJson(req, CAMERA_DIAGNOSTIC_ENTRY_BYTES * CAMERA_DIAGNOSTIC_BATCH + 16);
  const events: unknown[] = Array.isArray(body) ? body : [body];
  if (!events.length || events.length > CAMERA_DIAGNOSTIC_BATCH || !events.every(validDiagnostic)) {
    throw new InputError('Ungültiges Diagnoseereignis.');
  }
  await writeBrowserDiagnostics(events.map(({ session, sequence, elapsedMs, event, details }) => ({ session, sequence, elapsedMs, event, details })));
  res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
}

function checkVersion(req: IncomingMessage, current: () => unknown): void {
  if (finishBackupImport()) refreshImportedSettings();
  if (req.headers['if-match'] && req.headers['if-match'] !== tag(current())) {
    throw new InputError('Einstellungen wurden zwischenzeitlich geändert. Bitte neu laden.', 409);
  }
}

export async function handleDartBrain(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const requestUrl = req.url ?? '';
  const legacyProfile = previousProfileRequest.test(requestUrl);
  if (!requestUrl.startsWith(prefix + '/') && !legacyProfile) return false;
  try {
    const url = new URL(requestUrl, 'http://localhost');
    const path = url.pathname.slice(legacyProfile ? '/api/dartcounter'.length : prefix.length);
    if (await handleCameraPreview(req, res, path)) return true;
    if (await handlePrivateModels(req, res, path)) return true;
    if (path === '/camera-debug') {
      await logCameraDiagnostic(req, res);
      return true;
    }
    if (path === '/camera-debug/status') {
      authorizeCameraDiagnostics(req);
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return true;
    }
    if (url.pathname.startsWith(ASSET_PREFIX)) {
      serveEffectAsset(req, res, url.pathname.slice(ASSET_PREFIX.length));
      return true;
    }
    if (path.startsWith('/training/') && await handleTrainingFrame(req, res, path)) return true;
    if (path === '/recent-local-match' && req.method === 'GET') {
      if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
      json(res, 200, recentLocalMatch());
      return true;
    }
    if (path === '/watchable-matches' && req.method === 'GET') {
      if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
      const requested = url.searchParams.get('resumeIds');
      const resumeIds = requested ? requested.split(',') : [];
      if (resumeIds.length > 100 || resumeIds.some(id => !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id))) {
        throw new InputError('Ungültige Liste gespeicherter Spielsessions.');
      }
      json(res, 200, { matches: watchableMatches(), unavailableResumeIds: unavailableLocalResumeIds(resumeIds) });
      return true;
    }
    const profileRoute = /^\/profiles(?:\/([^/]+))?$/.exec(path);
    if (profileRoute) {
      if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
      const id = profileRoute[1];
      if (req.method === 'GET') json(res, 200, id ? profileHistory(id) : listProfiles());
      else if (!id && req.method === 'POST') json(res, 201, saveProfile(await readJson(req)));
      else if (id && req.method === 'PUT') json(res, 200, saveProfile(await readJson(req), id));
      else if (id && req.method === 'DELETE') {
        deleteProfile(id);
        json(res, 200, { deleted: true });
      }
      else throw new InputError('Methode für Spielerprofile nicht unterstützt.', 405);
      return true;
    }
    if (path.startsWith('/giphy/') && req.method === 'GET') {
      if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
      json(res, 200, await readGiphyEmbed(path.slice('/giphy/'.length)));
      return true;
    }
    if (path === '/effects' && req.method === 'GET') {
      ensureBoardKey(req, res);
      const settings = readEffects();
      json(res, 200, settings, tag(settings));
      return true;
    }
    if (await handleCallerApi(req, res, path, url, false)) return true;
    const collectionRoute = /^\/training\/(status|sessions|images|datasets|capture)(?:\/|$)/.test(path);
    if (collectionRoute && isCollectionController(req)) {
      if (await handleCollectionApi(req, res, path, url)) return true;
    }
    const endLocalRoute = /^\/local-matches\/([^/]+)\/end$/.exec(path);
    if (endLocalRoute) {
      if (!isTrustedSettingsBrowser(req) && !validOperatorKey(req.headers.authorization) && !isLocalMatchController(req)) {
        throw new InputError('Spiel beenden ist nur auf einer verbundenen Spielanzeige dieser Installation verfügbar.', 401);
      }
      if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
      if (req.method !== 'POST') throw new InputError('Methode zum Beenden der Partie nicht unterstützt.', 405);
      const matchId = endLocalRoute[1];
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(matchId)) throw new InputError('Ungültige Spielsession.');
      const input = await readJson(req, 1024) as { confirm?: unknown } | null;
      if (!input || input.confirm !== true) throw new InputError('Das Beenden der Partie muss bestätigt werden.');
      json(res, 200, endLocalMatchFromHome(matchId));
      return true;
    }
    if (!isTrustedSettingsBrowser(req) && !validOperatorKey(req.headers.authorization)) {
      throw new InputError('Einstellungen sind nur auf freigegebenen Geräten verfügbar.', 401);
    }
    if (await handleCallerApi(req, res, path, url, true)) return true;
    if (await handleSessionLogApi(req, res, path, url, refreshTrainingScorers)) return true;
    if(await handleCollectionApi(req,res,path,url))return true;
    if (path === '/backup/catalog' || path === '/backup' || path === '/backup/manifest' || path === '/backup/preview' || path === '/backup/apply') {
      if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
      if (finishBackupImport()) refreshImportedSettings();
      if (path === '/backup/catalog' && req.method === 'GET') {
        json(res, 200, backupCatalog());
      } else if (path === '/backup/manifest' && req.method === 'POST') {
        json(res, 200, exportSelectedManifest(await readJson(req)));
      } else if (path === '/backup' && req.method === 'GET') {
        res.setHeader('Content-Disposition', 'attachment; filename="DartBrain-Sicherung.json"');
        json(res, 200, exportBackup());
      } else if (path === '/backup/manifest' && req.method === 'GET') {
        json(res, 200, exportManifest(url.searchParams.get('media') !== '0'));
      } else if (path === '/backup/preview' && req.method === 'POST') {
        const raw = await readJson(req, MAX_BACKUP_BYTES + 1024 * 1024) as { backup?: unknown } | null;
        json(res, 200, previewBackup(raw?.backup, ensureBoardKey(req, res)));
      } else if (path === '/backup/apply' && req.method === 'POST') {
        const applied = applyBackup(await readJson(req, MAX_BACKUP_BYTES + 1024 * 1024), ensureBoardKey(req, res));
        if (applied.settingsApplied || applied.effectsApplied) refreshImportedSettings();
        json(res, 200, applied);
      } else throw new InputError('Methode für die Sicherung nicht unterstützt.', 405);
    } else if (path === '/board-name' && req.method === 'PUT') {
      if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
      json(res, 200, { name: renameDisplay(ensureBoardKey(req, res), await readJson(req)) });
    } else if (path === '/training' && req.method === 'GET') {
      json(res, 200, trainingStatus(ensureBoardKey(req, res)), tag(trainingRevision()));
    } else if (path === '/training' && req.method === 'PUT') {
      const raw = await readJson(req);
      checkVersion(req, trainingRevision);
      const currentBoard = ensureBoardKey(req, res);
      const owner = trainingRevision().boardKey;
      const move = (raw as { bindThisBoard?: boolean })?.bindThisBoard === true;
      saveTrainingSettings(raw, move || !owner ? currentBoard : owner);
      const status = trainingStatus(currentBoard);
      refreshTrainingScorers();
      json(res, 200, status, tag(trainingRevision()));
    } else if (path === '/effects' && req.method === 'PUT') {
      const raw = await readJson(req);
      checkVersion(req, readEffects);
      const saved = saveEffects(raw);
      json(res, 200, saved, tag(saved));
      for (const [ws, client] of allClients()) if (!client.deviceId) send(ws, { type: 'effects_changed' });
    } else if (path === '/mqtt' && req.method === 'GET') {
      const board = ensureBoardKey(req, res);
      json(res, 200, { ...readMqttSettings(), binding: boardBinding(mqttBoardKey(), board), names: displayNames(mqttBoardKey(), board) }, tag(mqttSettingsRevision()));
    } else if ((path === '/mqtt' && req.method === 'PUT') || (path === '/mqtt/test' && req.method === 'POST')) {
      const raw = await readJson(req);
      try {
        if (path === '/mqtt') {
          checkVersion(req, mqttSettingsRevision);
          const board = ensureBoardKey(req, res);
          const owner = mqttBoardKey();
          const move = (raw as { bindThisBoard?: boolean })?.bindThisBoard === true;
          const saved = saveMqttSettings(raw, move || !owner ? board : owner);
          json(res, 200, { ...saved, binding: boardBinding(mqttBoardKey(), board), names: displayNames(mqttBoardKey(), board) }, tag(mqttSettingsRevision()));
        }
        else { await testMqttSettings(raw); json(res, 200, { ok: true }); }
      } catch (error) {
        if (error instanceof InputError || (error as NodeJS.ErrnoException)?.code) throw error;
        throw new InputError(error instanceof Error ? error.message : 'MQTT-Anfrage fehlgeschlagen.');
      }
    } else if (path === '/assets' && req.method === 'POST') {
      const kind = mediaKind(url.searchParams.get('kind'));
      json(res, 201, storeEffectAsset(await readLimited(req, MAX_ASSET_BYTES), kind));
    } else if (path === '/myinstants/search' && req.method === 'GET') {
      json(res, 200, await searchMyinstants(url.searchParams.get('name') ?? '', Number(url.searchParams.get('page') ?? 1)));
    } else if (path === '/voicy/search' && req.method === 'GET') {
      json(res, 200, await searchVoicy(url.searchParams.get('name') ?? '', Number(url.searchParams.get('page') ?? 1)));
    } else if ((path === '/myinstants/preview' || path === '/voicy/preview') && req.method === 'GET') {
      const source = url.searchParams.get('sound');
      const voicy = path === '/voicy/preview';
      await previewOnlineSound(req, res, voicy ? voicyAudioUrl(source) : myinstantsAudioUrl(source), voicy);
    } else if (path === '/imports' && req.method === 'POST') {
      const raw = await readJson(req) as { kind?: unknown; url?: unknown } | null;
      json(res, 201, await importEffectAsset(raw?.url, mediaKind(raw?.kind)));
    } else throw new InputError('Unbekannter DartBrain-Endpunkt.', 404);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) json(res, error instanceof InputError ? error.status : 500,
      { error: error instanceof InputError ? error.message : 'DartBrain-Einstellungen oder Mediendatei konnten nicht verarbeitet werden.' });
    else if(!res.destroyed)res.destroy();
  }
  return true;
}
