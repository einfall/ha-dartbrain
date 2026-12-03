import { useEffect, useState } from 'react';

const ROOT = '/api/dartbrain/profiles';
const PREVIOUS_ROOT = '/api/dartcounter/profiles';

export async function profileRequest<T>(id?: string, options: RequestInit = {}): Promise<T> {
  const suffix = id === undefined ? '' : '/' + encodeURIComponent(id);
  const request: RequestInit = { cache: 'no-store', credentials: 'same-origin', ...options };
  let response = await fetch(ROOT + suffix, request);
  if (response.status === 404) {
    const body = await response.clone().json().catch(() => null);
    if (body?.error?.code === 'not_found') response = await fetch(PREVIOUS_ROOT + suffix, request);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.error === 'string' ? body.error : 'Profile konnten nicht geladen werden.');
  }
  return response.json() as Promise<T>;
}

type LoadResult<T> = { loading: true } | { loading: false; data: T } | { loading: false; error: string };

export function useProfileResource<T>(id?: string, revision?: unknown) {
  const [result, setResult] = useState<LoadResult<T>>({ loading: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult({ loading: true });
    void profileRequest<T>(id, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setResult({ loading: false, data });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({
        loading: false, error: error instanceof Error ? error.message : 'Profile konnten nicht geladen werden.',
      });
    });
    return () => controller.abort();
  }, [id, attempt, revision]);
  return { result, retry: () => setAttempt((value) => value + 1) };
}
