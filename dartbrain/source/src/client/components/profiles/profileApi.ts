import { useEffect, useState } from 'react';

const ROOT = '/api/dartbrain/profiles';

export async function profileRequest<T>(id?: string, options: RequestInit = {}): Promise<T> {
  const path = id === undefined ? ROOT : ROOT + '/' + encodeURIComponent(id);
  const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...options });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.error === 'string' ? body.error : 'Profile konnten nicht geladen werden.');
  }
  return response.json() as Promise<T>;
}

type LoadResult<T> = { loading: true } | { loading: false; data: T } | { loading: false; error: string };

export function useProfileResource<T>(id?: string, revision?: string) {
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
