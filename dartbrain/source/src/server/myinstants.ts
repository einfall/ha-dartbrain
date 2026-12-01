import { dartbrainEnv } from './dartbrainPaths';
import { MYINSTANTS_ORIGIN, SOUND_QUERY_LIMIT, type OnlineSound, type OnlineSoundPage } from '../shared/onlineSounds';
import { InputError } from './effectAssets';

function isRecord(input: unknown): input is Record<string, unknown> {
  return input !== null && typeof input === 'object' && !Array.isArray(input);
}

export function myinstantsAudioUrl(source: unknown): URL | null {
  if (typeof source !== 'string' || source.length > 4096) return null;
  try {
    const url = new URL(source, MYINSTANTS_ORIGIN);
    if (url.origin !== MYINSTANTS_ORIGIN || url.username || url.password ||
        !/^\/media\/sounds\/[^/]+\.mp3$/i.test(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

export function parseMyinstantsSound(input: unknown): OnlineSound | null {
  if (!isRecord(input)) return null;
  const { name, slug, sound } = input;
  if (typeof name !== 'string' || !name.trim() || typeof slug !== 'string' ||
      !/^[\p{L}\p{M}\p{N}_-]+$/u.test(slug)) return null;
  const url = myinstantsAudioUrl(sound);
  return url ? { name: name.trim(), slug, sound: url.href } : null;
}

export async function searchMyinstants(query: string, page: number): Promise<OnlineSoundPage> {
  const name = query.trim();
  if (!name || name.length > SOUND_QUERY_LIMIT || !Number.isSafeInteger(page) || page < 1) {
    throw new InputError('Ungültiger Suchbegriff oder ungültige Seite.');
  }

  const endpoint = new URL('/api/v1/instants/', MYINSTANTS_ORIGIN);
  endpoint.search = new URLSearchParams({ name, page: String(page) }).toString();
  const headers = new Headers({ Accept: 'application/json' });
  const token = dartbrainEnv('MYINSTANTS_API_TOKEN')?.trim();
  if (token) headers.set('Authorization', 'Token ' + token);

  try {
    const response = await fetch(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (response.status === 429) throw new InputError('Das Myinstants-Suchlimit ist erreicht. Versuche es später erneut.', 429);
    if (response.status === 401) throw new InputError('Myinstants hat den API-Zugang abgelehnt.', 502);
    if (!response.ok) throw new Error('Search failed');
    const data: unknown = await response.json();
    if (!isRecord(data) || !Array.isArray(data.results)) throw new Error('Invalid search response');
    const results = data.results.map(parseMyinstantsSound).filter(sound => sound !== null);
    return { results, hasMore: typeof data.next === 'string' && data.next.length > 0 };
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('Myinstants ist gerade nicht erreichbar.', 502);
  }
}
