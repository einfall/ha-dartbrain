import { useEffect, useRef, useState } from 'react';
import { Alert, Anchor, Badge, Button, Group, Paper, Stack, Text, TextInput } from '@mantine/core';
import { MYINSTANTS_ORIGIN, VOICY_ORIGIN, SOUND_QUERY_LIMIT, type OnlineSound, type OnlineSoundPage, type SoundProvider } from '../../../shared/onlineSounds';
import { errorText, settingsRequest } from './settingsApi';

const providers = {
  myinstants: { name: 'Myinstants', origin: MYINSTANTS_ORIGIN, query: 'dart' },
  voicy: { name: 'Voicy', origin: VOICY_ORIGIN, query: 'double' },
};

interface SearchResults extends OnlineSoundPage {
  query: string;
  page: number;
}

function releasePreview(preview: HTMLAudioElement | null) {
  if (!preview) return;
  preview.onended = null;
  preview.onerror = null;
  preview.pause();
  preview.removeAttribute('src');
  preview.load();
}

export function OnlineSoundSearch({ provider, disabled, selected, pendingSlug, failedImport, onChoose }: {
  provider: SoundProvider;
  disabled: boolean;
  selected?: OnlineSound;
  pendingSlug?: string;
  failedImport?: { slug?: string; message: string };
  onChoose: (sound: OnlineSound) => void;
}) {
  const service = providers[provider];
  const [query, setQuery] = useState(service.query);
  const [matches, setMatches] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => {
    request.current?.abort();
    const preview = audio.current;
    audio.current = null;
    releasePreview(preview);
  }, []);

  function stopPreview() {
    const preview = audio.current;
    audio.current = null;
    releasePreview(preview);
    setPlaying(null);
  }

  function togglePreview(result: OnlineSound) {
    stopPreview();
    if (playing === result.slug) return;
    setFailedPreview(null);
    const url = '/api/dartbrain/' + provider + '/preview?' + new URLSearchParams({ sound: result.sound });
    const preview = new Audio(url);
    audio.current = preview;
    setPlaying(result.slug);
    const fail = () => {
      if (audio.current !== preview) return;
      stopPreview();
      setFailedPreview(result.slug);
    };
    preview.onended = () => { if (audio.current === preview) stopPreview(); };
    preview.onerror = fail;
    void preview.play().catch(fail);
  }

  async function search(term: string, page: number) {
    if (disabled || request.current || !term.trim()) return;
    const name = term.trim();
    const job = new AbortController();
    request.current = job;
    stopPreview();
    setFailedPreview(null);
    setLoading(true);
    setError('');
    if (page === 1) setMatches(null);
    try {
      const params = new URLSearchParams({ name, page: String(page) });
      const { data } = await settingsRequest<OnlineSoundPage>('/' + provider + '/search?' + params, { signal: job.signal });
      if (!job.signal.aborted) {
        setMatches(previous => {
          const results = [...(page === 1 ? [] : previous?.results ?? []), ...data.results];
          return {
            query: name, page, hasMore: data.hasMore,
            results: [...new Map(results.map(result => [result.slug, result])).values()],
          };
        });
      }
    } catch (error) {
      if (!job.signal.aborted) setError(errorText(error));
    } finally {
      request.current = null;
      if (!job.signal.aborted) setLoading(false);
    }
  }

  return (
    <Stack gap="xs">
      <form onSubmit={event => { event.preventDefault(); void search(query, 1); }}>
        <Group align="end" gap="xs">
          <TextInput label="Suchbegriff" value={query} maxLength={SOUND_QUERY_LIMIT} style={{ flex: 1, minWidth: 0 }}
            onChange={event => setQuery(event.currentTarget.value)} />
          <Button type="submit" variant="default" loading={loading && !matches} disabled={disabled || loading || !query.trim()}>
            Suchen
          </Button>
        </Group>
      </form>
      <Group gap={6}>
        {provider === 'myinstants' && <img src="/images/powered-by-myinstants.png" alt="" width={18} height={18} />}
        <Anchor href={service.origin} target="_blank" rel="noopener noreferrer" size="xs">Powered by {service.name}</Anchor>
      </Group>
      {matches && matches.results.length === 0 && !loading && <Text size="sm" role="status">Keine Sounds gefunden.</Text>}
      {matches && matches.results.length > 0 && (
        <Stack gap={6} role="list" aria-label={service.name + '-Suchergebnisse'}>
          {matches.results.map(result => {
            const chosen = selected?.slug === result.slug && selected.sound === result.sound;
            return (
              <Paper key={result.slug} role="listitem" p="xs" withBorder
                bg={chosen ? 'var(--dartbrain-tone-accent-bg)' : 'var(--dartbrain-surface-sunken)'}
                style={chosen ? { borderColor: 'var(--dartbrain-accent)' } : undefined}>
                <Group gap="xs" justify="space-between">
                  <Stack gap={0} style={{ flex: '1 1 8rem', minWidth: 0 }}>
                    <Text size="sm" fw={600} truncate title={result.name}>{result.name}</Text>
                    {provider === 'myinstants' && <Anchor href={service.origin + '/de/instant/' + encodeURIComponent(result.slug) + '/'}
                      size="xs" target="_blank" rel="noopener noreferrer">Quelle auf Myinstants</Anchor>}
                    <Anchor href={result.sound} size="xs" target="_blank" rel="noopener noreferrer"
                      style={{ overflowWrap: 'anywhere' }}>{result.sound}</Anchor>
                  </Stack>
                  <Group gap={6}>
                    <Button size="xs" variant="default" disabled={disabled}
                      aria-label={result.name + (playing === result.slug ? ' stoppen' : ' abspielen')}
                      onClick={() => togglePreview(result)}>{playing === result.slug ? 'Stopp' : 'Abspielen'}</Button>
                    {chosen ? (
                      <Badge size="lg" variant="filled" role="status">✓ Ausgewählt</Badge>
                    ) : (
                      <Button size="xs" variant="light" disabled={disabled} loading={pendingSlug === result.slug}
                        aria-label={result.name + ' übernehmen'} onClick={() => { stopPreview(); onChoose(result); }}>
                        Übernehmen
                      </Button>
                    )}
                  </Group>
                </Group>
                {failedPreview === result.slug && <Text size="xs" mt={4} c="red" role="alert">
                  Vorschau nicht verfügbar. Öffne den MP3-Link, um den Sound direkt zu hören.
                </Text>}
                {failedImport?.slug === result.slug && <Text size="xs" mt={4} c="red" role="alert">
                  {failedImport.message}
                </Text>}
              </Paper>
            );
          })}
        </Stack>
      )}
      {matches?.hasMore && (
        <Button size="xs" variant="subtle" disabled={disabled} loading={loading}
          onClick={() => void search(matches.query, matches.page + 1)}>Weitere Ergebnisse</Button>
      )}
      {error && <Alert role="alert" color="red">{error}</Alert>}
    </Stack>
  );
}
