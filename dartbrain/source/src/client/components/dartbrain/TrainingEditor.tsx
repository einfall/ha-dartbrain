import { useEffect, useState } from 'react';
import { Alert, Button, Group, Stack, Switch, Text } from '@mantine/core';
import { errorText, jsonOptions, settingsRequest } from './settingsApi';
import { FieldTrial } from './FieldTrial';

import type { BindingChoice, BoardBinding, DisplayNames } from '../../../shared/backup';
import { BindingSelector } from './BoardBinding';

interface Status { names: DisplayNames; binding: BoardBinding; enabled: boolean; thisBoard: boolean; samples: number; annotated: number; maxSamples: number; maxBytes: number }
export function TrainingEditor() {
  const [trialOpen, setTrialOpen] = useState(false);
  const [status, setStatus] = useState<Status>();
  const [binding, setBinding] = useState<BindingChoice>('keep');
  const [enabled, setEnabled] = useState(false);
  const [etag, setEtag] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void settingsRequest<Status>('/training', { signal: controller.signal }).then(reply => {
      if (controller.signal.aborted) return;
      setStatus(reply.data);
      setEnabled(reply.data.enabled);
      setEtag(reply.etag);
    }).catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, []);
  async function save() {
    setSaving(true); setError(''); setNotice('');
    try {
      const reply = await settingsRequest<Status>('/training', jsonOptions('PUT', { enabled, bindThisBoard: binding === 'this' }, etag));
      setStatus(reply.data); setEtag(reply.etag);
      setBinding('keep');
      setNotice(enabled ? 'Die Sammlung für die zugeordnete Spielanzeige ist aktiv.' : 'Die Sammlung ist ausgeschaltet.');
    } catch (reason) { setError(errorText(reason)); }
    finally { setSaving(false); }
  }
  return (
    <Stack>
      {error && <Alert color="red" role="alert">{error}</Alert>}
      {status ? <>
        <Switch label="Trainingsbilder lokal speichern" checked={enabled}
          onChange={event => { setEnabled(event.currentTarget.checked); setNotice(''); }}
          description="DartBrain speichert das vollständige quadratische Kamerabild, das das Modell für einen Treffer ausgewertet hat. Darauf kann auch die Umgebung der Scheibe zu sehen sein." />
        <BindingSelector feature="Trainingsbilder" binding={status.binding} names={status.names} choice={binding} onChange={setBinding}
          onRename={names => setStatus({ ...status, names })} />
        <Text size="sm">Gesammelt werden einzelne Treffer der zugeordneten Spielanzeige bei Spielen an einer Scheibe. Eine im Foto markierte Spitze zählt als bestätigtes Beispiel.</Text>
        <Text size="sm" c="dimmed">{status.samples} Bilder, davon {status.annotated} mit bestätigter Spitze. Bei {status.maxSamples} Bildern oder {status.maxBytes / 1024 / 1024} MiB werden die ältesten Aufnahmen ersetzt.</Text>
        <Group><Button onClick={() => void save()} loading={saving}>Speichern</Button></Group>
      </> : !error && <Text role="status">Einstellungen werden geladen …</Text>}
      {notice && <Text role="status">{notice}</Text>}
      <Button variant="light" aria-expanded={trialOpen} onClick={() => setTrialOpen(open => !open)}>
        100-Wurf-Praxistest
      </Button>
      {trialOpen && <FieldTrial />}
    </Stack>
  );
}
