import { useEffect, useState, type ChangeEvent } from 'react';
import { Alert, Button, Checkbox, Divider, Group, Paper, Stack, Text, Title } from '@mantine/core';
import type { BackupApplied, BackupCatalog, BackupPreview, BackupPreviewProfile, BindingChoice, PortableBackup, ProfileChoice, SelectiveBackupManifest } from '../../../shared/backup';
import { applyBrowserBackup, parseBrowserBackup, readBrowserBackup, type BrowserBackup } from './browserBackup';
import { backupAssetRequestUrl, canonicalBackupAssetUrl, makeBackupArchive, openBackupArchive, type OpenBackup } from './backupArchive';
import { BindingSelector } from './BoardBinding';
import { errorText, jsonOptions, settingsRequest, SettingsError } from './settingsApi';

const dateTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'medium' });
const bytesText = (size: number) => {
  const unit = size >= 1024 ** 3 ? 3 : size >= 1024 ** 2 ? 2 : 1;
  return (size / 1024 ** unit).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + [' B', ' KiB', ' MiB', ' GiB'][unit];
};
const statusText: Record<BackupPreviewProfile['status'], string> = {
  new: 'Neues Profil', newer: 'Die Sicherung ist neuer', older: 'Das lokale Profil ist neuer',
  same: 'Profil bereits vorhanden', different: 'Abweichende Daten ohne eindeutigen Zeitvergleich',
  name_conflict: 'Gleichnamiges Profil vorhanden',
};
type Decisions = Record<string, ProfileChoice>;
interface ImportFile extends OpenBackup {
  name: string;
  size: number;
  browser?: BrowserBackup;
  preview: BackupPreview;
}
const defaultDecisions = (preview: BackupPreview): Decisions => Object.fromEntries(preview.profiles.map(p => [p.id, 'import' as const]));

export function BackupEditor() {
  const [catalog, setCatalog] = useState<BackupCatalog>();
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [profileIds, setProfileIds] = useState<string[]>([]);
  const [exportEffects, setExportEffects] = useState(true);
  const [exportSettings, setExportSettings] = useState(true);
  const [includeMedia, setIncludeMedia] = useState(true);
  const [exported, setExported] = useState<{ blob: Blob; filename: string; info: string }>();
  const [url, setUrl] = useState('');
  const [incoming, setIncoming] = useState<ImportFile>();
  const [decisions, setDecisions] = useState<Decisions>({});
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const [bindings, setBindings] = useState<Record<'mqtt' | 'training', BindingChoice>>({ mqtt: 'keep', training: 'keep' });
  const [progress, setProgress] = useState('');
  const [effects, setEffects] = useState(false);
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState<'export' | 'preview' | 'import'>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadCatalog() {
    setCatalogLoading(true);
    try {
      const { data } = await settingsRequest<BackupCatalog>('/backup/catalog');
      setCatalog(data); setProfileIds(data.profiles.map(p => p.id));
    } catch (e) { setError(errorText(e)); } finally { setCatalogLoading(false); }
  }
  useEffect(() => { void loadCatalog(); }, []);
  useEffect(() => {
    if (!exported) { setUrl(''); return; }
    const next = URL.createObjectURL(exported.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [exported]);

  const exportProfiles = catalog?.profiles.filter(p => profileIds.includes(p.id)) ?? [];
  const selected = incoming?.preview.profiles.filter(p => decisions[p.id] === 'import') ?? [];
  const replacements = selected.filter(p => p.replaceTarget);
  const selectedMatches = selected.reduce((sum, p) => sum + p.matches, 0);
  function changeDecision(id: string, checked: boolean) {
    setDecisions(old => ({ ...old, [id]: checked ? 'import' : 'skip' })); setOverwriteConfirmed(false);
  }

  async function prepareExport() {
    if (!catalog || busy || (!profileIds.length && !exportEffects && !exportSettings)) return;
    setBusy('export'); setError(''); setNotice(''); setExported(undefined);
    try {
      const { data } = await settingsRequest<SelectiveBackupManifest>('/backup/manifest', jsonOptions('POST', {
        profileIds, effects: exportEffects, settings: exportSettings, includeMedia,
      }));
      const backup = exportSettings ? { ...data, browserSettings: readBrowserBackup() } : data;
      let index = 0;
      const blob = await makeBackupArchive(backup, async asset => {
        setProgress('Medien werden gesichert · ' + ++index + ' von ' + data.assets.length);
        const response = await fetch(backupAssetRequestUrl(asset.url), { credentials: 'same-origin' });
        if (!response.ok) throw new Error('Effektmedium konnte nicht gelesen werden. Prüfe die Trefferregel oder exportiere ohne Effektmedien.');
        return response.blob();
      });
      const matches = data.profiles.reduce((sum, p) => sum + p.matches.length, 0);
      setExported({ blob, filename: 'DartBrain-' + new Date(data.exportedAt).toISOString().slice(0, 10) + '.zip',
        info: dateTime.format(data.exportedAt) + ' · ' + bytesText(blob.size) + ' · ' + data.profiles.length + ' Profile · ' + matches + ' Spiele · ' +
          (data.settings.effects?.rules.length ?? 0) + ' Trefferregeln · ' + (data.includesMedia ? data.assets.length : 0) + ' Mediendateien · Einstellungen: ' + (exportSettings ? 'ja' : 'nein') });
    } catch (e) { setError(errorText(e)); } finally { setBusy(undefined); setProgress(''); }
  }

  async function getPreview(backup: PortableBackup) {
    const { data } = await settingsRequest<BackupPreview>('/backup/preview', jsonOptions('POST', { backup }));
    return data;
  }
  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file) return;
    setBusy('preview'); setIncoming(undefined); setError(''); setNotice(''); setOverwriteConfirmed(false);
    setEffects(false); setSettings(false); setBindings({ mqtt: 'keep', training: 'keep' });
    try {
      const { backup, media } = await openBackupArchive(file);
      const browser = backup?.browserSettings === undefined ? undefined : parseBrowserBackup(backup.browserSettings);
      const preview = await getPreview(backup);
      setIncoming({ name: file.name, size: file.size, backup, media, preview, browser }); setDecisions(defaultDecisions(preview));
    } catch (e) { setError(errorText(e)); } finally { setBusy(undefined); }
  }

  async function importFile() {
    if (!incoming || busy || (replacements.length > 0 && !overwriteConfirmed)) return;
    setBusy('import'); setError(''); setNotice('');
    try {
      if (effects && incoming.media) {
        let index = 0;
        for (const asset of incoming.backup.assets) {
          setProgress('Medien werden geprüft · ' + ++index + ' von ' + incoming.backup.assets.length);
          const blob = await incoming.media(asset);
          const upload = await settingsRequest<{ url: string }>('/assets?kind=' + asset.kind, { method: 'POST', body: blob });
          if (canonicalBackupAssetUrl(upload.data.url) !== canonicalBackupAssetUrl(asset.url)) throw new Error('Der Dateiinhalt stimmt nicht mit der gesicherten Medienreferenz überein.');
        }
      }
      const { data } = await settingsRequest<BackupApplied>('/backup/apply', jsonOptions('POST', {
        backup: incoming.backup, revision: incoming.preview.revision, choices: decisions,
        importSettings: settings, importEffects: effects, replaceProfiles: true, overwriteConfirmed, bindings,
      }));
      let message = 'Import abgeschlossen. Profile übernommen: ' + data.importedProfiles + ' (überschrieben: ' + data.replacedProfiles +
        '), Spiele übernommen: ' + data.importedMatches + '. Treffer-Effekte: ' + (data.effectsApplied ? 'übernommen' : 'beibehalten') +
        '. Einstellungen: ' + (settings ? 'übernommen' : 'beibehalten') + '.';
      if (settings && incoming.browser) {
        try { applyBrowserBackup(incoming.browser); message += ' Die Geräteeinstellungen stehen beim nächsten Öffnen bereit.'; }
        catch { setError('Die Serverdaten wurden importiert. Die Einstellungen konnten auf diesem Gerät nicht vollständig gespeichert werden.'); }
      }
      setIncoming(undefined); setExported(undefined); setNotice(message); void loadCatalog();
    } catch (e) {
      if (e instanceof SettingsError && (e.status === 409 || e.status === 412)) {
        try {
          const preview = await getPreview(incoming.backup);
          setIncoming({ ...incoming, preview }); setDecisions(defaultDecisions(preview)); setOverwriteConfirmed(false);
          setBindings({ mqtt: 'keep', training: 'keep' });
          setError('Die lokalen Daten haben sich geändert. Prüfe die aktualisierte Vorschau und bestätige sie erneut.');
        } catch (refreshError) { setError(errorText(refreshError)); setIncoming(undefined); }
      } else { setError(errorText(e)); }
    } finally { setBusy(undefined); setProgress(''); }
  }

  return <Stack>
    <Title order={3} size="h5">Sicherung exportieren</Title>
    <Text size="sm">Wähle die Inhalte für die ZIP-Datei. Profile enthalten ihren Spielverlauf. Einstellungen enthalten MQTT, Trainingsoptionen sowie Anzeige- und Kameraeinstellungen dieses Geräts. Passwörter, Zugriffsschlüssel und Trainingsfotos werden nicht exportiert.</Text>
    {catalogLoading && <Text role="status">Exportinformationen werden geladen …</Text>}
    {catalog && <>
      <Checkbox label="Treffer-Effekte exportieren" checked={exportEffects} disabled={!!busy}
        description={catalog.effectRules + ' Trefferregeln · ' + catalog.mediaCount + ' zugehörige Mediendateien'}
        onChange={e => { setExportEffects(e.currentTarget.checked); setExported(undefined); }} />
      <Checkbox label="Effektmedien einschließen" checked={includeMedia} disabled={!!busy || !exportEffects}
        description="Ohne Medien können die Regeln nur mit bereits vorhandenen Mediendateien wiederhergestellt werden."
        onChange={e => { setIncludeMedia(e.currentTarget.checked); setExported(undefined); }} />
      <Checkbox label="Alle Profile exportieren" checked={catalog.profiles.length > 0 && profileIds.length === catalog.profiles.length}
        indeterminate={profileIds.length > 0 && profileIds.length < catalog.profiles.length} disabled={!!busy || !catalog.profiles.length}
        onChange={e => { setProfileIds(e.currentTarget.checked ? catalog.profiles.map(p => p.id) : []); setExported(undefined); }} />
      <Stack gap="xs" pl="md">{catalog.profiles.map(p => <Checkbox key={p.id} label={'Profil exportieren: ' + p.name}
        description={p.matches + ' gespeicherte Spiele'} checked={profileIds.includes(p.id)} disabled={!!busy}
        onChange={e => { const checked = e.currentTarget.checked; setProfileIds(old => checked ? [...old, p.id] : old.filter(id => id !== p.id)); setExported(undefined); }} />)}</Stack>
      {!catalog.profiles.length && <Text size="sm" c="dimmed">Noch keine Profile vorhanden.</Text>}
      <Checkbox label="Einstellungen exportieren" checked={exportSettings} disabled={!!busy}
        onChange={e => { setExportSettings(e.currentTarget.checked); setExported(undefined); }} />
      <Text size="sm">Exportauswahl: {exportProfiles.length} von {catalog.profiles.length} Profilen · {exportProfiles.reduce((sum, p) => sum + p.matches, 0)} Spiele · Treffer-Effekte: {exportEffects ? 'ja' : 'nein'} · Einstellungen: {exportSettings ? 'ja' : 'nein'}</Text>
    </>}
    <Group>
      <Button onClick={() => void prepareExport()} loading={busy === 'export'} disabled={!!busy || !catalog || catalogLoading || (!profileIds.length && !exportEffects && !exportSettings)}>Sicherung erstellen</Button>
      {exported && url && <Button component="a" href={url} download={exported.filename} variant="light">ZIP-Datei herunterladen</Button>}
    </Group>
    {exported && <Text size="sm">Export erstellt: {exported.info}</Text>}
    <Divider />
    <Title order={3} size="h5">Sicherung importieren</Title>
    <Text size="sm">Nach der Dateiauswahl werden Inhalte und bestehende Profile verglichen. Erst „Auswahl importieren“ verändert Daten.</Text>
    <Text component="label" size="sm">Sicherungsdatei auswählen
      <input style={{ display: 'block', marginTop: 6, maxWidth: '100%' }} type="file" accept=".zip,.json,application/zip,application/json" disabled={!!busy} onChange={e => void chooseFile(e)} />
    </Text>
    {busy === 'preview' && <Text role="status">Sicherung wird mit den lokalen Daten verglichen …</Text>}
    {incoming && <Stack gap="sm">
      <Text fw={600}>Importvorschau · {incoming.name}</Text>
      <Text size="sm">Dateigröße: {bytesText(incoming.size)} · Erstellt: {dateTime.format(incoming.backup.exportedAt)} · {incoming.preview.profiles.length} Profile · {incoming.preview.effectRules} Trefferregeln · {incoming.preview.mediaCount} enthaltene Mediendateien</Text>
      <Checkbox label="Alle Profile importieren" disabled={!!busy || !incoming.preview.profiles.length}
        checked={selected.length > 0 && selected.length === incoming.preview.profiles.length}
        indeterminate={selected.length > 0 && selected.length < incoming.preview.profiles.length}
        onChange={e => { const checked = e.currentTarget.checked; setDecisions(Object.fromEntries(incoming.preview.profiles.map(p => [p.id, checked ? 'import' : 'skip']))); setOverwriteConfirmed(false); }} />
      {incoming.preview.profiles.map(p => <Paper key={p.id} withBorder radius="sm" p="sm">
        <Checkbox label={'Profil importieren: ' + p.name} checked={decisions[p.id] === 'import'} disabled={!!busy}
          description={statusText[p.status] + ' · ' + p.matches + ' gespeicherte Spiele'} onChange={e => changeDecision(p.id, e.currentTarget.checked)} />
        <Text size="xs" c="dimmed">Sicherung: {p.modifiedAt === null ? 'Zeitpunkt unbekannt' : dateTime.format(p.modifiedAt)}</Text>
        {p.replaceTarget && <Text size="sm" c="orange">Überschreibt „{p.replaceTarget.name}“ einschließlich des gespeicherten Spielverlaufs ({p.replaceTarget.matches} Spiele).</Text>}
      </Paper>)}
      <Checkbox label="Treffer-Effekte übernehmen" checked={effects} disabled={!!busy || !incoming.preview.settings.effects}
        description={incoming.preview.missingMedia ? incoming.preview.missingMedia + ' benötigte Mediendatei(en) fehlen; Effekte können nicht übernommen werden.' :
          incoming.preview.settings.effects ? 'Ersetzt die aktuellen Trefferregeln durch die ausgewählten Sicherungsdaten.' : 'In dieser Sicherung nicht enthalten.'}
        onChange={e => setEffects(e.currentTarget.checked)} />
      <Checkbox label="Einstellungen übernehmen" checked={settings} disabled={!!busy || (!incoming.preview.settings.mqtt && !incoming.preview.settings.training && !incoming.browser)}
        description="Übernimmt enthaltene Server-, Anzeige- und Kameraeinstellungen. MQTT kann danach ein Passwort benötigen."
        onChange={e => setSettings(e.currentTarget.checked)} />
      {settings && (['mqtt', 'training'] as const).filter(key => incoming.preview.settings[key]).map(key => <BindingSelector key={key} feature={key === 'mqtt' ? 'MQTT' : 'Trainingsbilder'}
        binding={incoming.preview.bindings[key]} names={incoming.preview.names[key]} choice={bindings[key]} importing onChange={value => setBindings(old => ({ ...old, [key]: value }))} />)}
      <Text size="sm">Importauswahl: {selected.length} Profile · {selectedMatches} Spiele · {replacements.length} bestehende Profile werden überschrieben · Treffer-Effekte: {effects ? 'ja' : 'nein'} · Einstellungen: {settings ? 'ja' : 'nein'}</Text>
      {replacements.length > 0 && <Alert color="orange" title="Profile werden überschrieben">
        <Text size="sm">{replacements.map(p => p.replaceTarget!.name).join(', ')}: Profildaten und bisheriger Spielverlauf werden ersetzt. Nicht ausgewählte Profile bleiben erhalten.</Text>
        <Checkbox mt="sm" label="Überschreiben der ausgewählten Profile und ihres Spielverlaufs bestätigen" checked={overwriteConfirmed} disabled={!!busy}
          onChange={e => setOverwriteConfirmed(e.currentTarget.checked)} />
      </Alert>}
      <Group><Button onClick={() => void importFile()} loading={busy === 'import'} disabled={!!busy || (!effects && !settings && !selected.length) || (replacements.length > 0 && !overwriteConfirmed)}>Auswahl importieren</Button>
        <Button variant="default" disabled={!!busy} onClick={() => setIncoming(undefined)}>Abbrechen</Button></Group>
    </Stack>}
    {progress && <Text role="status">{progress}</Text>}
    {error && <Alert role="alert" color="red">{error}</Alert>}
    {notice && <Text role="status" c="teal">{notice}</Text>}
  </Stack>;
}
