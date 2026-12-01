import { currentEffectAssetUrl } from '../../../shared/dartEffects';
import { useEffect, useState, type ChangeEvent } from 'react';
import { Alert, Button, Checkbox, Divider, Group, NativeSelect, Paper, Stack, Text, Title } from '@mantine/core';
import type { BackupApplied, BackupManifest, BackupPreview, BackupPreviewProfile, BindingChoice, PortableBackup, ProfileChoice } from '../../../shared/backup';
import { applyBrowserBackup, parseBrowserBackup, readBrowserBackup, type BrowserBackup } from './browserBackup';
import { makeBackupArchive, openBackupArchive, type OpenBackup } from './backupArchive';
import { BindingSelector } from './BoardBinding';
import { errorText, jsonOptions, settingsRequest, SettingsError } from './settingsApi';

const dateTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'medium' });
const statusText: Record<BackupPreviewProfile['status'], string> = {
  new: 'Neues Profil', newer: 'Die Sicherung ist neuer', older: 'Das lokale Profil ist neuer',
  same: 'Profil bereits vorhanden', different: 'Abweichende Daten ohne eindeutigen Zeitvergleich',
  name_conflict: 'Gleicher Name, andere Profil-ID',
};
type Decisions = Record<string, ProfileChoice>;
interface ImportFile extends OpenBackup {
  name: string;
  browser?: BrowserBackup;
  preview: BackupPreview;
}

function defaultDecisions(preview: BackupPreview): Decisions {
  return Object.fromEntries(preview.profiles.map(profile => [profile.id, profile.suggested]));
}

function ProfileDecision({ profile, decision, onChange }: {
  profile: BackupPreviewProfile; decision: ProfileChoice; onChange: (next: ProfileChoice) => void;
}) {
  const existingId = profile.hasLocalId;
  return <Paper withBorder radius="sm" p="sm">
    <Group justify="space-between" gap="sm">
      <div>
        <Text fw={600}>{profile.name}</Text>
        <Text size="sm">{statusText[profile.status]} · {profile.matches} gespeicherte Spiele</Text>
        <Text size="xs" c="dimmed">Sicherung: {profile.modifiedAt === null ? 'Zeitpunkt unbekannt' : dateTime.format(profile.modifiedAt)}</Text>
        {profile.localName !== null && <Text size="xs" c="dimmed">Lokal: {profile.localName} · {profile.localModifiedAt === null ? 'Zeitpunkt unbekannt' : dateTime.format(profile.localModifiedAt)}</Text>}
        {profile.conflictingName && <Text size="xs">„{profile.conflictingName}“ gehört zu einer anderen Profil-ID. Bleibt der Name nach deiner Auswahl belegt, erhält das importierte Profil einen Namenszusatz.</Text>}
      </div>
      <NativeSelect aria-label={'Importentscheidung für ' + profile.name} value={!existingId && decision === 'keep' ? 'skip' : decision}
        onChange={e => onChange(e.currentTarget.value as ProfileChoice)}
        data={[
          { value: 'skip', label: 'Überspringen' },
          ...(existingId ? [{ value: 'keep', label: 'Lokales Profil behalten, Verlauf ergänzen' }] : []),
          { value: 'import', label: existingId ? 'Profil aus Sicherung übernehmen' :
              profile.status === 'name_conflict' ? 'Als eigenes Profil anlegen (Namenszusatz bei Bedarf)' : 'Profil hinzufügen' },
        ]} />
    </Group>
  </Paper>;
}

export function BackupEditor() {
  const [exported, setExported] = useState<{ blob: Blob; filename: string }>();
  const [url, setUrl] = useState('');
  const [incoming, setIncoming] = useState<ImportFile>();
  const [decisions, setDecisions] = useState<Decisions>({});
  const [includeMedia, setIncludeMedia] = useState(true);
  const [bindings, setBindings] = useState<Record<'mqtt' | 'training', BindingChoice>>({ mqtt: 'keep', training: 'keep' });
  const [progress, setProgress] = useState('');
  const [serverSettings, setServerSettings] = useState(false);
  const [browserSettings, setBrowserSettings] = useState(false);
  const [busy, setBusy] = useState<'export' | 'preview' | 'import'>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!exported) { setUrl(''); return; }
    const next = URL.createObjectURL(exported.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [exported]);

  async function prepareExport() {
    setBusy('export'); setError(''); setNotice(''); setExported(undefined);
    try {
      const { data } = await settingsRequest<BackupManifest>('/backup/manifest?media=' + (includeMedia ? '1' : '0'));
      const backup = { ...data, browserSettings: readBrowserBackup() };
      let index = 0;
      const blob = await makeBackupArchive(backup, async asset => {
        setProgress('Medien werden gesichert · ' + ++index + ' von ' + data.assets.length);
        const response = await fetch(asset.url, { credentials: 'same-origin' });
        if (!response.ok) throw new Error('Effektmedium konnte nicht gelesen werden. Prüfe die Trefferregel oder exportiere ohne Effektmedien.');
        return response.blob();
      });
      setExported({ blob, filename: 'DartBrain-' + new Date(data.exportedAt).toISOString().slice(0, 10) + '.zip' });
    } catch (e) { setError(errorText(e)); } finally { setBusy(undefined); setProgress(''); }
  }

  async function getPreview(backup: PortableBackup) {
    const { data } = await settingsRequest<BackupPreview>('/backup/preview', jsonOptions('POST', { backup }));
    return data;
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setBusy('preview'); setIncoming(undefined); setError(''); setNotice('');
    setServerSettings(false); setBrowserSettings(false); setBindings({ mqtt: 'keep', training: 'keep' });
    try {
      const { backup, media } = await openBackupArchive(file);
      const browser = backup?.browserSettings === undefined ? undefined : parseBrowserBackup(backup.browserSettings);
      const preview = await getPreview(backup);
      setIncoming({ name: file.name, backup, media, preview, browser });
      setDecisions(defaultDecisions(preview));
    } catch (e) { setError(errorText(e)); } finally { setBusy(undefined); }
  }

  async function importFile() {
    if (!incoming || busy) return;
    setBusy('import'); setError(''); setNotice('');
    try {
      if (serverSettings && incoming.media) {
        let index = 0;
        for (const asset of incoming.backup.assets) {
          setProgress('Medien werden geprüft · ' + ++index + ' von ' + incoming.backup.assets.length);
          const blob = await incoming.media(asset);
          const upload = await settingsRequest<{ url: string }>('/assets?kind=' + asset.kind, { method: 'POST', body: blob });
          if (upload.data.url !== currentEffectAssetUrl(asset.url)) throw new Error('Der Dateiinhalt stimmt nicht mit der gesicherten Medienreferenz überein.');
        }
      }
      const { data } = await settingsRequest<BackupApplied>('/backup/apply', jsonOptions('POST', {
        backup: incoming.backup, revision: incoming.preview.revision, choices: decisions, importSettings: serverSettings, bindings,
      }));
      const message = 'Import abgeschlossen. Profile übernommen: ' + data.importedProfiles + ', Spiele ergänzt: ' + data.importedMatches + '.';
      setIncoming(undefined); setExported(undefined);
      setNotice(message);
      if (browserSettings && incoming.browser) {
        try {
          applyBrowserBackup(incoming.browser);
          setNotice(message + ' Die Geräteeinstellungen stehen beim nächsten Öffnen bereit.');
        } catch {
          setError('Die Daten auf dem Server wurden importiert. Die Einstellungen konnten auf diesem Gerät nicht vollständig gespeichert werden.');
        }
      }
    } catch (e) {
      if (e instanceof SettingsError && (e.status === 409 || e.status === 412)) {
        try {
          const preview = await getPreview(incoming.backup);
          setIncoming({ ...incoming, preview }); setDecisions(defaultDecisions(preview)); setBindings({ mqtt: 'keep', training: 'keep' });
          setError('Die lokalen Daten haben sich geändert. Prüfe die aktualisierte Vorschau und bestätige sie erneut.');
        } catch (refreshError) { setError(errorText(refreshError)); setIncoming(undefined); }
      } else { setError(errorText(e)); }
    } finally { setBusy(undefined); setProgress(''); }
  }

  return <Stack>
    <Title order={3} size="h5">Gesamtsicherung exportieren</Title>
    <Text size="sm">Die ZIP-Datei enthält alle Profile mit Spielverlauf, Anzeige- und Kameraeinstellungen, MQTT-Konfiguration und Trefferregeln. Zugangsschlüssel, Passwörter und Trainingsfotos bleiben auf dem Gerät.</Text>
    <Checkbox label="Effektmedien einschließen" checked={includeMedia} disabled={!!busy}
      description="Ohne Medien wird die Sicherung kleiner. Trefferregeln lassen sich dann auf einem Server mit denselben Mediendateien wiederherstellen."
      onChange={e => { setIncludeMedia(e.currentTarget.checked); setExported(undefined); }} />
    <Group>
      <Button onClick={() => void prepareExport()} loading={busy === 'export'} disabled={!!busy}>Sicherung erstellen</Button>
      {exported && url && <Button component="a" href={url} download={exported.filename} variant="light">ZIP-Datei herunterladen</Button>}
    </Group>
    <Divider />
    <Title order={3} size="h5">Sicherung importieren</Title>
    <Text component="label" size="sm">Sicherungsdatei auswählen
      <input style={{ display: 'block', marginTop: 6, maxWidth: '100%' }} type="file" accept=".zip,.json,application/zip,application/json"
        disabled={!!busy} onChange={e => void chooseFile(e)} />
    </Text>
    {busy === 'preview' && <Text role="status">Sicherung wird mit den lokalen Daten verglichen …</Text>}
    {incoming && <Stack gap="sm">
      <Text fw={600}>Importvorschau · {incoming.name}</Text>
      <Text size="sm">Neuere Profilstände sind zur Übernahme vorgeschlagen. Bei älteren Profilen bleibt der lokale Stand vorausgewählt. Fehlende Spiele lassen sich ergänzen. „Überspringen“ lässt das gesamte Profil aus.</Text>
      {incoming.preview.profiles.map(p => <ProfileDecision key={p.id} profile={p} decision={decisions[p.id]}
        onChange={choice => setDecisions(prev => ({ ...prev, [p.id]: choice }))} />)}
      <Checkbox label="Servereinstellungen und Treffer-Effekte übernehmen" checked={serverSettings}
        description={incoming.preview.missingMedia ? incoming.preview.missingMedia + ' lokale Mediendatei(en) fehlen. Deine aktuellen Trefferregeln bleiben erhalten.' :
          'Ersetzt die aktuellen Regeln. Medien in der Sicherung: ' + incoming.preview.mediaCount + '. Ein neuer MQTT-Broker kann ein Passwort benötigen.'}
        onChange={e => setServerSettings(e.currentTarget.checked)} />
      {serverSettings && (['mqtt', 'training'] as const).map(key => <BindingSelector key={key} feature={key === 'mqtt' ? 'MQTT' : 'Trainingsbilder'}
        binding={incoming.preview.bindings[key]} names={incoming.preview.names[key]} choice={bindings[key]} importing onChange={value => setBindings(old => ({ ...old, [key]: value }))} />)}
      {incoming.browser && <Checkbox label="Anzeige- und Kameraeinstellungen auf diesem Gerät übernehmen" checked={browserSettings}
        onChange={e => setBrowserSettings(e.currentTarget.checked)} />}
      <Group><Button onClick={() => void importFile()} loading={busy === 'import'}
        disabled={!!busy || (!serverSettings && !browserSettings && !Object.values(decisions).some(choice => choice !== 'skip'))}>Auswahl importieren</Button>
        <Button variant="default" disabled={!!busy} onClick={() => setIncoming(undefined)}>Abbrechen</Button></Group>
    </Stack>}
    {progress && <Text role="status">{progress}</Text>}
    {error && <Alert role="alert" color="red">{error}</Alert>}
    {notice && <Text role="status" c="teal">{notice}</Text>}
  </Stack>;
}
