import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Group, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import type { CallerManifest } from '../../../shared/callerLibrary';
import type { EffectAsset, EffectVisual } from '../../../shared/dartEffects';
import { previewCallerFile, unlockCallerAudio } from '../../effects/callerPlayback';
import { useCallerSettings } from '../../effects/callerPreferences';
import { getCallerManifest, useCallerLibrary } from '../../hooks/useCallerLibrary';
import { CallerLibraryIcon } from './CallerLibraryIcons';
import { errorText, jsonOptions, settingsRequest } from './settingsApi';

const MAX_OPTIONS = 100;
export function CallerSoundPicker({ asset, disabled, onChange, onBusy }: {
  asset: EffectAsset | null; disabled: boolean; onChange: (asset: EffectVisual) => void; onBusy: (delta: number) => void;
}) {
  const library = useCallerLibrary();
  const settings = useCallerSettings();
  const installed = library.callers.filter(entry => entry.manifest !== null);
  const [packId, setPackId] = useState(asset?.caller?.id ?? '');
  const selected = installed.find(entry => entry.source.id === packId);
  const [manifest, setManifest] = useState<CallerManifest | null>(null);
  const [fileId, setFileId] = useState(asset?.caller?.fileId ?? '');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const operation = useRef<AbortController | null>(null);
  const preview = useRef<AbortController | null>(null);
  useEffect(() => () => { operation.current?.abort(); preview.current?.abort(); }, []);
  useEffect(() => {
    if (!packId && installed.length) setPackId(installed[0].source.id);
  }, [packId, installed.map(entry => entry.source.id).join(',')]);
  useEffect(() => {
    let disposed = false;
    preview.current?.abort(); setPreviewing(false); setError(''); setNotice(''); setManifest(null);
    if (!selected?.manifest) { setLoading(false); return; }
    setLoading(true);
    void getCallerManifest(selected.source.id, selected.manifest.revision).then(data => {
      if (disposed) return;
      setManifest(data);
      setFileId(current => data.files.some(file => file.id === current) ? current : data.triggers['180']?.[0] ?? data.files[0]?.id ?? '');
    }).catch(error => { if (!disposed) setError(errorText(error)); }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [selected?.source.id, selected?.manifest?.revision]);
  const file = manifest?.files.find(item => item.id === fileId);
  const matching = useMemo(() => {
    if (!manifest) return [];
    const text = query.trim().toLocaleLowerCase('de-DE');
    const triggered = new Set(Object.entries(manifest.triggers).filter(([trigger]) => trigger.toLocaleLowerCase('de-DE').includes(text)).flatMap(([, ids]) => ids));
    return text ? manifest.files.filter(file => file.name.toLocaleLowerCase('de-DE').includes(text) || triggered.has(file.id)) : manifest.files;
  }, [manifest, query]);
  const fileTriggers = useMemo(() => {
    const names = new Map<string, string[]>();
    for (const [trigger, ids] of Object.entries(manifest?.triggers ?? {})) {
      for (const id of ids) {
        const values = names.get(id) ?? [];
        if (values.length < 3) { values.push(trigger); names.set(id, values); }
      }
    }
    return names;
  }, [manifest]);
  const visible = matching.slice(0, MAX_OPTIONS);
  const choices = file && !visible.some(item => item.id === file.id) ? [file, ...visible] : visible;

  async function listen() {
    if (!file) return;
    if (previewing) { preview.current?.abort(); setPreviewing(false); return; }
    unlockCallerAudio(); preview.current?.abort();
    const controller = new AbortController(); preview.current = controller;
    setPreviewing(true); setError(''); setNotice('');
    try {
      const result = await previewCallerFile(file, settings.volume, controller.signal);
      if (controller.signal.aborted) return;
      if (result.result === 'played') setNotice('Lokale Datei abgespielt.');
      else if (result.result === 'blocked') setError('Der Browser hat die Hörprobe blockiert. Bitte erneut antippen.');
      else if (result.result !== 'aborted') setError('Die lokale Datei konnte nicht abgespielt werden.');
    } catch (error) { if (!controller.signal.aborted) setError(errorText(error)); }
    finally { if (preview.current === controller) { preview.current = null; setPreviewing(false); } }
  }
  async function choose() {
    if (!file || !selected || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setCopying(true); setError(''); setNotice(''); onBusy(1);
    try {
      const { data } = await settingsRequest<EffectAsset>('/callers/' + selected.source.id + '/effect/' + file.id, {
        ...jsonOptions('POST', {}), signal: controller.signal,
      });
      if (!controller.signal.aborted) { onChange(data); setNotice('Caller-Datei für diese Regel übernommen. Bitte die Treffer-Effekte speichern.'); }
    } catch (error) { if (!controller.signal.aborted) setError(errorText(error)); }
    finally { operation.current = null; setCopying(false); onBusy(-1); }
  }
  return <Stack gap="xs">
    <Text size="xs" c="dimmed">Wähle eine lokale Caller-Datei. Sie wird als eigener Effektsound gespeichert und bleibt auch beim Löschen des Stimmenpakets erhalten.</Text>
    {library.loading && <Text size="xs" role="status">Lokale Stimmen werden geladen …</Text>}
    {!library.loading && installed.length === 0 && <Text size="sm">Noch keine lokale Stimme. Lade zuerst unter Einstellungen → Caller ein Stimmenpaket herunter oder importiere eine ZIP-Datei.</Text>}
    {installed.length > 0 && <>
      <NativeSelect label="Caller-Stimmenpaket" value={selected ? packId : ''} disabled={disabled || copying}
        data={[{ value: '', label: 'Lokales Stimmenpaket auswählen', disabled: true }, ...installed.map(entry => ({ value: entry.source.id, label: entry.source.name }))]}
        onChange={event => { setPackId(event.currentTarget.value); setQuery(''); }} />
      {loading && <Text size="xs" role="status">Dateiliste wird geladen …</Text>}
      {manifest && <>
        <TextInput label="Caller-Dateien durchsuchen" value={query} maxLength={100} disabled={disabled || copying}
          placeholder="Dateiname oder Trigger, z. B. 180, t20, gameshot" onChange={event => setQuery(event.currentTarget.value)} />
        <NativeSelect label="Caller-Audiodatei" value={file?.id ?? ''} disabled={disabled || copying || !choices.length}
          data={choices.map(file => ({ value: file.id, label: (fileTriggers.get(file.id)?.join(' / ') ? fileTriggers.get(file.id)!.join(' / ') + ' · ' : '') + file.name }))}
          onChange={event => { preview.current?.abort(); setPreviewing(false); setFileId(event.currentTarget.value); setNotice(''); }} />
        <Text size="xs" c="dimmed">{matching.length.toLocaleString('de-DE')} Treffer · {manifest.files.length.toLocaleString('de-DE')} Dateien im Paket.{matching.length > MAX_OPTIONS ? ' Die ersten 100 Treffer werden angezeigt; grenze die Suche weiter ein.' : ''}</Text>
        <Group>
          <Button size="xs" variant="default" leftSection={<CallerLibraryIcon kind={previewing ? 'stop' : 'play'} />} disabled={!file || disabled || copying} onClick={() => void listen()}>{previewing ? 'Hörprobe stoppen' : 'Caller-Datei anhören'}</Button>
          <Button size="xs" variant="light" loading={copying} disabled={!file || disabled || copying} onClick={() => void choose()}>Für Treffer verwenden</Button>
        </Group>
      </>}
    </>}
    {(error || library.error) && <Alert color="red" role="alert">{error || library.error}</Alert>}
    {notice && <Text size="xs" role="status">{notice}</Text>}
  </Stack>;
}
