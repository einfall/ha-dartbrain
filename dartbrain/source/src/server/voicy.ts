import { SOUND_QUERY_LIMIT, type OnlineSound, type OnlineSoundPage } from '../shared/onlineSounds';
import { InputError } from './effectAssets';

const FILE_ORIGIN = 'https://files.voicy.network';
const SOUND_PATH = /^\/Content\/Clips\/Sound\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.mp3$/i;
const PAGE_SIZE = 100;

function isRecord(input: unknown): input is Record<string, unknown> {
  return input !== null && typeof input === 'object' && !Array.isArray(input);
}

export function voicyAudioUrl(input: unknown): URL | null {
  if (typeof input !== 'string' || input.length > 4096) return null;
  try {
    const url = new URL(input);
    if (url.origin !== FILE_ORIGIN || url.username || url.password || url.search || url.hash ||
        !url.pathname.startsWith('/public/') || !SOUND_PATH.test(url.pathname.slice('/public'.length))) return null;
    return url;
  } catch {
    return null;
  }
}

export function parseVoicySound(input: unknown): OnlineSound | null {
  if (!isRecord(input)) return null;
  const { name, slug, sound } = input;
  if (typeof name !== 'string' || !name.trim() || typeof slug !== 'string' || !/^[a-z0-9_-]+$/i.test(slug)) return null;
  const url = voicyAudioUrl(sound);
  return url ? { name: name.trim(), slug, sound: url.href } : null;
}

function readClip(input: unknown): OnlineSound | null {
  if (!isRecord(input)) return null;
  const { name, reference, source, sourceReference } = input;
  const path = typeof source === 'string' && SOUND_PATH.test(source) ? source
    : typeof sourceReference === 'string' ? '/Content/Clips/Sound/' + sourceReference + '.mp3' : '';
  return parseVoicySound({ name, slug: reference, sound: FILE_ORIGIN + '/public' + path });
}

export async function searchVoicy(query: string, page: number): Promise<OnlineSoundPage> {
  const name = query.trim();
  if (!name || name.length > SOUND_QUERY_LIMIT || !Number.isSafeInteger(page) || page < 1) {
    throw new InputError('Ungültiger Suchbegriff oder ungültige Seite.');
  }

  const endpoint = new URL('https://server.voicy.network/api/clips');
  endpoint.search = new URLSearchParams({
    Type: '0', Search: name, Quantity: String(PAGE_SIZE), Index: String(page - 1), NSFW: 'true',
  }).toString();
  try {
    const response = await fetch(endpoint, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (response.status === 429) throw new InputError('Das Voicy-Suchlimit ist erreicht. Versuche es später erneut.', 429);
    if (!response.ok) throw new Error('Search failed');
    const data: unknown = await response.json();
    if (!isRecord(data) || data.error !== false || !Array.isArray(data.data)) throw new Error('Invalid search response');
    return { results: data.data.map(readClip).filter(sound => sound !== null), hasMore: data.data.length >= PAGE_SIZE };
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('Voicy ist gerade nicht erreichbar.', 502);
  }
}
