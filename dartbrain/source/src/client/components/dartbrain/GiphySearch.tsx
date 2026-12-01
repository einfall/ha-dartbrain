import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Box, Button, Group, SimpleGrid, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { MAX_GIPHY_SELECTION } from '../../../shared/dartEffects';
import type { GiphyGif } from '../../effects/playback';

function webUrl(value: string | undefined) {
  if (!value) return undefined;
  try { return new URL(value).protocol === 'https:' ? value : undefined; }
  catch { return undefined; }
}

function GifView({ gif, large = false }: { gif: GiphyGif; large?: boolean }) {
  const variants = gif.images;
  const image = large ? variants?.original ?? variants?.fixed_width
    : variants?.fixed_width ?? variants?.fixed_height ?? variants?.original;
  const video = webUrl(image?.mp4);
  const url = webUrl(image?.url);
  const style = {
    display: 'block', width: '100%', height: large ? 'min(35dvh, 18rem)' : '6rem',
    objectFit: 'contain' as const, background: '#171717',
  };
  return (
    <>
      {video ? <video aria-label={gif.title || 'GIF'} crossOrigin="anonymous" src={video}
          muted autoPlay playsInline loop style={style} />
        : url ? <img alt={gif.title || 'GIF'} crossOrigin="anonymous" src={url}
            loading={large ? 'eager' : 'lazy'} style={style} />
        : <Text size="xs">Vorschau nicht verfügbar.</Text>}
      <Text size="xs" truncate>{gif.user?.display_name || gif.username || gif.source_tld || gif.source || gif.title}</Text>
    </>
  );
}

export function GiphySearch({ apiKey, selectedIds, onToggle }: {
  apiKey: string;
  selectedIds: readonly string[];
  onToggle: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [gifs, setGifs] = useState<GiphyGif[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [view, setView] = useState<GiphyGif | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const selectionFull = selectedIds.length >= MAX_GIPHY_SELECTION;

  useEffect(() => {
    if (!query.trim() || !apiKey) {
      setLoading(false);
      setError('');
      setNext(null);
      setGifs([]);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          q: query, api_key: apiKey, lang: 'de', rating: 'g', limit: '12', offset: String(offset),
        });
        const response = await fetch('https://api.giphy.com/v1/gifs/search?' + params, {
          signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        if (!response.ok) throw new Error(
          response.status === 429 ? 'GIPHY-Suchlimit erreicht. Bitte später erneut versuchen.'
            : response.status === 403 || response.status === 401 ? 'GIPHY hat den App-Schlüssel abgelehnt.'
            : 'GIPHY ist gerade nicht erreichbar.'
        );
        const result = await response.json() as { data: GiphyGif[]; pagination?: { total_count: number } };
        if (controller.signal.aborted) return;
        if (!Array.isArray(result.data)) throw new Error('Die GIPHY-Suche konnte nicht geladen werden.');
        const end = offset + result.data.length;
        setGifs((prior) => offset ? [...prior, ...result.data] : result.data);
        setNext(result.data.length && end < (result.pagination?.total_count ?? end) && end <= 4999 ? end : null);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Suche fehlgeschlagen.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, offset === 0 ? 300 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [apiKey, query, offset]);

  if (!apiKey) return <Text size="sm">Die GIPHY-Suche ist am Server noch nicht eingerichtet.</Text>;
  return (
    <Stack gap="xs">
      <TextInput label="GIFs suchen" type="search" maxLength={50} value={query} onChange={(e) => {
        setOffset(0); setNext(null); setView(null); setGifs([]); setQuery(e.currentTarget.value);
      }} />
      <img src="/images/powered-by-giphy.png" alt="Powered by GIPHY" width={132}
        style={{ alignSelf: 'flex-start', height: 'auto', backgroundColor: '#161616' }} />
      {selectedIds.length > 0 && <Text size="xs" c="dimmed" role="status">
        {selectedIds.length === 1 ? '1 GIF ausgewählt' : selectedIds.length + ' GIFs ausgewählt'}
      </Text>}
      {view ? (
        <Stack gap="xs">
          <GifView gif={view} large />
          <Group>
            <Button size="xs" disabled={selectionFull && !selectedIds.includes(view.id)}
              onClick={() => { onToggle(view.id); setView(null); }}>
              {selectedIds.includes(view.id) ? 'Aus Auswahl entfernen' : 'Für diesen Treffer verwenden'}
            </Button>
            <Button variant="default" size="xs" onClick={() => setView(null)}>Zur Trefferliste</Button>
          </Group>
        </Stack>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
            {gifs.map((gif, index) => {
              const label = gif.title || gif.id;
              const selected = selectedIds.includes(gif.id);
              const action = selected ? ' abwählen' : ' auswählen';
              return (
                <Box key={gif.id + '-' + index} pos="relative" miw={0}>
                  <UnstyledButton display="block" w="100%" aria-label={'Vorschau: ' + label} onClick={() => setView(gif)}>
                    <GifView gif={gif} />
                  </UnstyledButton>
                  <ActionIcon size={34} radius="xl" pos="absolute" top={5} right={5}
                    variant={selected ? 'filled' : 'default'} disabled={selectionFull && !selected}
                    aria-label={label + action} aria-pressed={selected} title={label + action} onClick={() => onToggle(gif.id)}>
                    <Text span size="lg" fw={700} aria-hidden="true">{selected ? '✓' : '+'}</Text>
                  </ActionIcon>
                </Box>
              );
            })}
          </SimpleGrid>
          {loading && <Text size="xs" role="status">GIFs werden gesucht …</Text>}
          {!loading && !error && query.trim() && !gifs.length && <Text size="sm">Keine GIFs gefunden.</Text>}
          {next !== null && <Button size="xs" variant="light" disabled={loading} onClick={() => setOffset(next)}>
            Weitere GIFs laden
          </Button>}
        </>
      )}
      {error && <Alert color="red" role="alert">{error}</Alert>}
    </Stack>
  );
}
