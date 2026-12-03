import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ActionIcon, Alert, Button, Checkbox, Divider, Group, NativeSelect, Paper, Progress, SimpleGrid, Slider, Stack, Switch, Text, TextInput } from '@mantine/core';
import { CALLER_API_PREFIX, CALLER_MAX_ZIP_BYTES, type CallerLibraryEntry } from '../../../shared/callerLibrary';
import type { CallerSettings as Settings } from '../../../shared/callerSettings';
import { playCallerPreview, unlockCallerAudio } from '../../effects/callerPlayback';
import { refreshCallerSettings, saveCallerSettings, useCallerSettings } from '../../effects/callerPreferences';
import { useCallerLibrary } from '../../hooks/useCallerLibrary';
import { TrashIcon } from '../AppIcons';
import { CallerLibraryIcon } from './CallerLibraryIcons';
import { errorText, jsonOptions, settingsRequest } from './settingsApi';
import './callerLibrary.css';

const bytesText = (bytes: number) => (bytes / 1_000_000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: bytes < 1_000_000 ? 3 : 1 }) + ' MB';
const activeJob = (entry: CallerLibraryEntry) => entry.job?.status === 'queued' || entry.job?.status === 'running';

export function CallerSettings() {
  const settings = useCallerSettings();
  const library = useCallerLibrary();
  const installed = library.callers.filter(entry => entry.manifest !== null);
  const [volume, setVolume] = useState(settings.volume);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = useRef<AbortController | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importTarget, setImportTarget] = useState('');
  const [importName, setImportName] = useState('');
  const [includePackages, setIncludePackages] = useState(false);
  const [exportIds, setExportIds] = useState<string[]>([]);
  const [exported, setExported] = useState<{ url: string; name: string } | null>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  useEffect(() => { setVolume(settings.volume); }, [settings.volume]);
  useEffect(() => () => preview.current?.abort(), []);
  useEffect(() => () => { if (exported) URL.revokeObjectURL(exported.url); }, [exported]);

  async function save(patch: Partial<Settings>) {
    if (saving) return;
    setSaving(true); setError(''); setNotice('');
    try { await saveCallerSettings({ ...settings, ...patch }); }
    catch (error) { setError(errorText(error)); }
    finally { setSaving(false); }
  }
  async function act(key: string, route: string, options: RequestInit) {
    if (pending) return false;
    setPending(key); setError(''); setNotice('');
    try { await settingsRequest<unknown>(route, options); await library.refresh(); await refreshCallerSettings(); return true; }
    catch (error) { setError(errorText(error)); return false; }
    finally { setPending(null); }
  }
  async function sample(entry: CallerLibraryEntry) {
    if (!entry.manifest) return;
    if (previewId === entry.source.id) { preview.current?.abort(); setPreviewId(null); return; }
    unlockCallerAudio(); preview.current?.abort();
    const controller = new AbortController(); preview.current = controller;
    setPreviewId(entry.source.id); setError(''); setNotice('');
    try {
      const result = await playCallerPreview(entry.source.id, library.callers, volume, controller.signal);
      if (controller.signal.aborted) return;
      if (result.result === 'played') setNotice('Hörprobe lokal abgespielt · ' + entry.source.name + '. Lautstärke und Audioausgang am Gerät prüfen.');
      else if (result.result === 'blocked') setError('Der Browser hat die Hörprobe blockiert. Bitte erneut auf Abspielen tippen.');
      else if (result.result !== 'aborted') setError('Für dieses Paket konnte keine lokale Hörprobe abgespielt werden.');
    } catch (error) { if (!controller.signal.aborted) setError(errorText(error)); }
    finally { if (preview.current === controller) { preview.current = null; setPreviewId(null); } }
  }
  async function importZip(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file) return;
    if (!file.size || file.size > CALLER_MAX_ZIP_BYTES) { setError('Bitte eine ZIP-Datei mit höchstens 64 MiB auswählen.'); return; }
    const params = new URLSearchParams();
    if (importTarget) params.set('id', importTarget); else if (importName.trim()) params.set('name', importName.trim());
    await act('import', '/callers/import' + (params.size ? '?' + params : ''), {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file,
    });
  }
  async function prepareExport() {
    if (pending) return;
    setPending('export'); setError(''); setNotice(''); setExported(null);
    try {
      const selectedIds = installed.filter(entry => exportIds.includes(entry.source.id)).map(entry => entry.source.id);
      if (includePackages && !selectedIds.length) throw new Error('Bitte mindestens ein lokales Stimmenpaket für die Sicherung auswählen.');
      const params = new URLSearchParams({ includePackages: includePackages ? '1' : '0' });
      if (includePackages) params.set('ids', selectedIds.join(','));
      const response = await fetch(CALLER_API_PREFIX + '/export?' + params, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body.error === 'string' ? body.error : 'Caller-Sicherung konnte nicht erstellt werden.');
      }
      const blob = await response.blob();
      setExported({ url: URL.createObjectURL(blob), name: 'DartBrain-Caller-' + new Date().toISOString().slice(0, 10) + (includePackages ? '.zip' : '.json') });
    } catch (error) { setError(errorText(error)); }
    finally { setPending(null); }
  }
  function chooseRestore(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file) return;
    if (!file.size || file.size > 256 * 1024 * 1024) { setError('Die Caller-Sicherung muss zwischen 1 Byte und 256 MiB groß sein.'); return; }
    setRestoreFile(file); setError(''); setNotice('');
  }
  async function restore() {
    const file = restoreFile;
    if (!file) return;
    if (await act('restore', '/callers/restore', { method: 'POST', headers: { 'Content-Type': file.name.toLowerCase().endsWith('.zip') ? 'application/zip' : 'application/json' }, body: file })) {
      await refreshCallerSettings();
      setRestoreFile(null);
      setNotice('Caller-Sicherung verarbeitet. Prüfe die lokal verfügbaren Stimmen und die aktive Auswahl.');
    }
  }

  const selected = installed.find(entry => entry.source.id === settings.activeCallerId);
  return <Stack gap="md" data-testid="caller-settings">
    <Group gap="xs"><CallerLibraryIcon kind="voice" /><Text fw={700}>Caller</Text></Group>
    <Text size="sm" c="dimmed">Ansagen verwenden ausschließlich lokal gespeicherte Audiodateien. Downloads laufen im Hintergrund. Bereits zugewiesene Treffer-Sounds haben für dasselbe Ereignis Vorrang.</Text>
    <Switch label="Caller aktivieren" checked={settings.enabled} disabled={saving || !installed.length} onChange={event => {
      const enabled = event.currentTarget.checked;
      void save({ enabled, ...(enabled && !selected && installed.length ? { activeCallerId: installed[0].source.id } : {}) });
    }} />
    <NativeSelect label="Aktive Stimme" value={selected ? settings.activeCallerId : ''} disabled={saving || !installed.length}
      data={[{ value: '', label: installed.length ? 'Lokale Stimme auswählen' : 'Zuerst ein Stimmenpaket herunterladen', disabled: true }, ...installed.map(entry => ({ value: entry.source.id, label: entry.source.name }))]}
      onChange={event => void save({ activeCallerId: event.currentTarget.value })} />
    <Switch label="Zufällige Caller-Stimme" checked={settings.random} disabled={saving || !installed.length}
      description="Verwendet nur lokal verfügbare Stimmen; zusammengehörige Ansageteile bleiben in derselben Stimme." onChange={event => void save({ random: event.currentTarget.checked })} />
    <Stack gap={4}>
      <Group justify="space-between"><Text size="sm" fw={500}>Lautstärke</Text><Text size="sm" fw={600}>{volume} %</Text></Group>
      <Slider thumbLabel="Caller-Lautstärke" min={0} max={100} step={1} value={volume} disabled={saving} label={value => value + ' %'} onChange={setVolume} onChangeEnd={value => void save({ volume: value })} />
      <Text size="xs" c="dimmed">Zusätzlich wirken Lautstärke und Audioausgang des Geräts. Treffer-Effekte behalten ihre bisherige Lautstärke.</Text>
    </Stack>
    <Switch label="Einzelwurfansagen" checked={settings.everyDart} disabled={saving} onChange={event => void save({ everyDart: event.currentTarget.checked })} />
    <Switch label="Gesamtpunktzahl nach einer Aufnahme ansagen" checked={settings.totals} disabled={saving} onChange={event => void save({ totals: event.currentTarget.checked })} />
    <Switch label="Checkout-Ansagen" checked={settings.checkouts} disabled={saving} onChange={event => void save({ checkouts: event.currentTarget.checked })} description="Kombiniert verfügbare lokale Ansagen wie „You require“ und die Restpunktzahl." />
    <Switch label="Spielereignisse ansagen" checked={settings.events} disabled={saving} onChange={event => void save({ events: event.currentTarget.checked })} description="Spielbeginn, Überworfen sowie Leg-, Satz- und Matchgewinn, soweit im Paket vorhanden." />
    <Switch label="Spielerwechsel ansagen" checked={settings.players} disabled={saving} onChange={event => void save({ players: event.currentTarget.checked })} />
    {selected && <Button variant="default" leftSection={<CallerLibraryIcon kind={previewId === selected.source.id ? 'stop' : 'play'} />} onClick={() => void sample(selected)}>{previewId === selected.source.id ? 'Hörprobe stoppen' : 'Hörprobe abspielen'}</Button>}
    <Divider /><Text fw={700}>Stimmenbibliothek</Text>
    {library.loading && <Text role="status" size="sm">Stimmenbibliothek wird geladen …</Text>}
    {library.error && <Alert color="orange" role="alert">{library.error}<Button variant="subtle" size="xs" onClick={() => void library.refresh()}>Erneut laden</Button></Alert>}
    <div>{library.callers.map(entry => {
      const local = entry.manifest !== null, running = activeJob(entry), id = entry.source.id, job = entry.job;
      return <section className="caller-library__row" key={id} aria-label={'Stimmenpaket ' + entry.source.name}>
        <div className="caller-library__line">
          <span className="caller-library__state" data-local={local} title={local ? 'Lokal gespeichert' : 'Nicht heruntergeladen'}><CallerLibraryIcon kind={local ? 'local' : 'cloud'} /></span>
          <div className="caller-library__name"><Text size="sm" fw={600}>{entry.source.name}</Text>
            <Text size="xs" c="dimmed" data-testid={'caller-status-' + id}>{local ? entry.manifest!.fileCount.toLocaleString('de-DE') + (entry.manifest!.fileCount === 1 ? ' Datei · ' : ' Dateien · ') + bytesText(entry.manifest!.totalBytes) + ' · Lokal verfügbar' : 'Nicht heruntergeladen'}</Text></div>
          <div className="caller-library__actions">
            {local && <ActionIcon size={34} variant="subtle" color="gray" aria-label={'Hörprobe ' + entry.source.name} title={'Hörprobe ' + entry.source.name} onClick={() => void sample(entry)}><CallerLibraryIcon kind={previewId === id ? 'stop' : 'play'} /></ActionIcon>}
            {entry.source.type !== 'import' && <ActionIcon size={34} variant="subtle" color="gray" disabled={running || !!pending} aria-label={(local ? 'Erneut herunterladen: ' : 'Herunterladen: ') + entry.source.name} title={local ? 'Erneut herunterladen und nach Prüfung ersetzen' : 'Herunterladen'} loading={pending === id} onClick={() => void act(id, '/callers/' + id + '/download', jsonOptions('POST', {}))}><CallerLibraryIcon kind="download" /></ActionIcon>}
            {(local || entry.source.type === 'import') && <ActionIcon size={34} variant="subtle" color="red" disabled={running || !!pending} aria-label={'Löschen: ' + entry.source.name} title={local ? 'Lokales Stimmenpaket löschen' : 'Importeintrag löschen'} onClick={() => setRemoveId(id)}><TrashIcon /></ActionIcon>}
          </div>
        </div>
        {running && job && <Stack gap={3} className="caller-library__progress" role="status" aria-label={'Downloadfortschritt ' + entry.source.name}>
          <Progress value={job.total ? Math.min(100, 100 * job.completed / job.total) : 0} animated />
          <Text size="xs">{job.status === 'queued' ? 'Wartet auf Download …' : job.operation === 'import' ? 'ZIP wird geprüft …' : 'Wird heruntergeladen …'} {job.total > 0 ? job.completed.toLocaleString('de-DE') + ' / ' + job.total.toLocaleString('de-DE') + ' geprüft' : 'Dateiliste wird ermittelt'} · {job.downloaded.toLocaleString('de-DE')} Dateien · {bytesText(job.bytes)}</Text>
          {job.missing > 0 && <Text size="xs" c="dimmed">{job.missing.toLocaleString('de-DE')} Dateien nicht angeboten</Text>}
          {local && <Text size="xs" c="dimmed">Das vorhandene lokale Paket bleibt bis zur erfolgreichen Prüfung nutzbar.</Text>}
        </Stack>}
        {job && !running && (job.status === 'error' || job.errors.length > 0) && <Alert className="caller-library__error" color={job.status === 'error' ? 'red' : 'orange'} role="alert">
          {job.status === 'error' ? 'Paket konnte nicht übernommen werden.' : 'Download mit Hinweisen abgeschlossen.'} {local ? 'Das lokale Paket bleibt verfügbar.' : ''}
          {job.errors.slice(0, 3).map((message, index) => <Text key={index} size="xs">{message}</Text>)}
          {job.errors.length > 3 && <Text size="xs">{job.errors.length - 3} weitere Hinweise</Text>}
        </Alert>}
        {removeId === id && <Paper withBorder p="sm" mt="sm"><Stack gap="xs"><Text size="sm">{local ? entry.source.name + ' lokal löschen? Bereits zugewiesene Treffer-Sounds bleiben erhalten.' : 'Importeintrag „' + entry.source.name + '“ entfernen?'}</Text><Group><Button size="xs" variant="default" onClick={() => setRemoveId(null)}>Abbrechen</Button><Button size="xs" color="red" onClick={() => { setRemoveId(null); void act(id, '/callers/' + id, { method: 'DELETE' }); }}>{local ? 'Paket löschen' : 'Importeintrag löschen'}</Button></Group></Stack></Paper>}
      </section>;
    })}</div>
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Button variant="default" leftSection={<CallerLibraryIcon kind="download" />} disabled={!!pending || library.callers.some(activeJob)} onClick={() => void act('all', '/callers/download-all', jsonOptions('POST', {}))}>Alle Stimmenpakete herunterladen</Button>
      <Button variant="default" leftSection={<CallerLibraryIcon kind="zip" />} onClick={() => setImportOpen(open => !open)}>ZIP-Stimmenpaket importieren</Button>
    </SimpleGrid>
    {importOpen && <Paper withBorder p="sm"><Stack gap="sm">
      <NativeSelect label="ZIP importieren als" value={importTarget} data={[{ value: '', label: 'Neues Stimmenpaket' }, ...library.callers.map(entry => ({ value: entry.source.id, label: entry.source.name }))]} onChange={event => setImportTarget(event.currentTarget.value)} />
      {!importTarget && <TextInput label="Name für importiertes Paket" value={importName} maxLength={100} placeholder="Mein Caller" onChange={event => setImportName(event.currentTarget.value)} />}
      <Text size="xs" c="dimmed">ZIP bis 64 MiB. Ein vorhandenes Paket wird erst nach erfolgreicher Prüfung ersetzt; enthaltene Audiodateien bleiben dauerhaft auf dem Server.</Text>
      <input type="file" aria-label="Caller-ZIP auswählen" accept=".zip,application/zip" disabled={!!pending} onChange={event => void importZip(event)} />
    </Stack></Paper>}
    <Divider /><Text fw={600} size="sm">Caller sichern und wiederherstellen</Text>
    <Checkbox label="Lokale Stimmenpakete in Sicherung einschließen" checked={includePackages} onChange={event => {
      const checked = event.currentTarget.checked;
      setIncludePackages(checked); if (checked) setExportIds(installed.map(entry => entry.source.id)); setExported(null);
    }} />
    {includePackages && <Stack gap="xs" pl="md">{installed.length ? installed.map(entry => <Checkbox key={entry.source.id}
      label={'Stimme sichern: ' + entry.source.name} description={bytesText(entry.manifest!.totalBytes)} checked={exportIds.includes(entry.source.id)}
      onChange={event => { const checked = event.currentTarget.checked; setExportIds(ids => checked ? [...ids, entry.source.id] : ids.filter(id => id !== entry.source.id)); setExported(null); }} />)
      : <Text size="sm" c="dimmed">Noch keine lokalen Stimmenpakete verfügbar.</Text>}</Stack>}
    <Group><Button variant="default" disabled={!!pending} loading={pending === 'export'} onClick={() => void prepareExport()}>Caller exportieren</Button>{exported && <Button component="a" variant="light" href={exported.url} download={exported.name}>Caller-Sicherung herunterladen</Button>}</Group>
    <Text size="xs" c="dimmed">Eine Sicherung ohne Pakete enthält nur Caller-Einstellungen. Nur bereits lokal vorhandene Stimmen können danach aktiviert werden.</Text>
    <input type="file" aria-label="Caller-Sicherung importieren" accept=".json,.zip,application/json,application/zip" disabled={!!pending} onChange={chooseRestore} />
    {restoreFile && <Paper withBorder p="sm"><Stack gap="xs">
      <Text size="sm">Caller-Einstellungen und enthaltene Stimmenpakete aus „{restoreFile.name}“ wiederherstellen? Vorhandene Pakete werden erst nach erfolgreicher Prüfung ersetzt.</Text>
      <Group><Button size="xs" variant="default" disabled={!!pending} onClick={() => setRestoreFile(null)}>Abbrechen</Button>
        <Button size="xs" disabled={!!pending} onClick={() => void restore()}>Caller-Sicherung wiederherstellen</Button></Group>
    </Stack></Paper>}
    {pending && <Text size="sm" role="status">{pending === 'import' || pending === 'restore' ? 'Datei wird übertragen und geprüft …' : pending === 'export' ? 'Sicherung wird erstellt …' : 'Auftrag wird übermittelt …'}</Text>}
    {error && <Alert color="red" role="alert">{error}</Alert>}{notice && <Alert color="green" role="status">{notice}</Alert>}
  </Stack>;
}
