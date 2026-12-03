import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Group, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import { giphyIds, giphySelection, type EffectVisual } from '../../../shared/dartEffects';
import type { OnlineSound, SoundProvider } from '../../../shared/onlineSounds';
import { GiphySearch } from './GiphySearch';
import { OnlineSoundSearch } from './OnlineSoundSearch';
import { CallerSoundPicker } from './CallerSoundPicker';
import { errorText, jsonOptions, settingsRequest } from './settingsApi';

interface Props {
  kind: 'sound' | 'visual';
  active?: boolean;
  giphyKey: string;
  asset: EffectVisual | null;
  onChange: (asset: EffectVisual | null) => void;
  onBusy: (delta: number) => void;
}

export function MediaSourcePicker({ kind, active = true, giphyKey, asset, onChange, onBusy }: Props) {
  const localAsset = asset?.kind === 'asset' ? asset : undefined;
  const [source, setSource] = useState(() => {
    if (kind === 'sound') {
      if (localAsset?.caller) return 'caller';
      if (localAsset?.voicy) return 'voicy';
      return !asset || localAsset?.myinstants ? 'myinstants' : 'upload';
    }
    return asset?.kind === 'asset' ? 'upload' : 'giphy';
  });
  const [url, setUrl] = useState('');
  const [error, setError] = useState<{ message: string; slug?: string } | null>(null);
  const [pending, setPending] = useState<{ slug?: string } | null>(null);
  const processing = pending !== null;
  const job = useRef<AbortController | null>(null);
  const gifIds = giphyIds(asset);
  const label = kind === 'sound' ? 'Sound' : 'GIF / Video';
  const options = [
    { value: 'upload', label: 'Datei hochladen' },
    { value: 'url', label: 'Direktlink importieren' },
    ...(kind === 'visual' ? [{ value: 'giphy', label: 'GIPHY durchsuchen' }] : [
      { value: 'myinstants', label: 'Myinstants durchsuchen' },
      { value: 'voicy', label: 'Voicy durchsuchen' },
      { value: 'caller', label: 'Caller' },
    ]),
  ];

  useEffect(() => () => job.current?.abort(), []);

  async function importMedia(media: File | string, online?: { provider: SoundProvider; sound: OnlineSound }) {
    if (job.current) return;
    setError(null);
    const file = typeof media === 'string' ? null : media;
    if (file && (file.size === 0 || file.size > 24 * 1024 * 1024)) {
      setError({ message: 'Die Datei muss zwischen 1 Byte und 24 MiB groß sein.' });
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    setPending({ slug: online?.sound.slug });
    onBusy(1);
    try {
      const route = file ? '/assets?kind=' + kind : '/imports';
      const options: RequestInit = file
        ? { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }
        : jsonOptions('POST', { kind, url: typeof media === 'string' ? media.trim() : '' });
      const { data } = await settingsRequest<EffectVisual>(route, { ...options, signal: controller.signal });
      if (!controller.signal.aborted) {
        onChange(online && data.kind === 'asset' ? { ...data, [online.provider]: online.sound } : data);
        setUrl('');
      }
    } catch (e) {
      if (!controller.signal.aborted) setError({ message: errorText(e), slug: online?.sound.slug });
    } finally {
      onBusy(-1);
      job.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  }

  return (
    <Stack gap="xs">
      <NativeSelect label={'Quelle für ' + label} value={source} disabled={processing} data={options}
        onChange={(e) => { setSource(e.currentTarget.value); setError(null); }} />
      {source === 'upload' && (
        <input type="file" aria-label={label + ' hochladen'} disabled={processing}
          accept={kind === 'sound' ? 'audio/*' : 'image/gif,video/mp4,video/webm'}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void importMedia(file);
          }} />
      )}
      {(source === 'myinstants' || source === 'voicy') && active && (
        <OnlineSoundSearch key={source} provider={source} disabled={processing} selected={localAsset?.[source]} pendingSlug={pending?.slug}
          failedImport={error?.slug ? error : undefined} onChoose={sound => void importMedia(sound.sound, { provider: source, sound })} />
      )}
      {source === 'caller' && active && <CallerSoundPicker asset={localAsset ?? null} disabled={processing}
        onChange={onChange} onBusy={onBusy} />}
      {source === 'url' && (
        <Group align="end" gap="xs">
          <TextInput label={'Medien-URL für ' + label} type="url" value={url} style={{ flex: 1 }}
            onChange={(e) => setUrl(e.currentTarget.value)} />
          <Button variant="default" disabled={!url.trim() || processing}
            onClick={() => void importMedia(url)}>Importieren</Button>
        </Group>
      )}
      {source === 'giphy' && <GiphySearch apiKey={giphyKey.trim()} selectedIds={gifIds}
        onToggle={id => {
          onChange(giphySelection(gifIds.includes(id) ? gifIds.filter(item => item !== id) : [...gifIds, id]));
          setError(null);
        }} />}
      {processing && !pending?.slug && <Text size="xs" role="status">Medium wird importiert …</Text>}
      {!processing && asset && !localAsset?.myinstants && !localAsset?.voicy && source !== 'giphy' && source !== 'caller' &&
        <Text size="xs" c="dimmed" role="status">{label} ist hinterlegt.</Text>}
      {error && !error.slug && <Alert role="alert" color="red">{error.message}</Alert>}
    </Stack>
  );
}
