import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Group, NativeSelect, NumberInput, Paper, Stack, Text } from '@mantine/core';
import { fieldTrialCsv, loadFieldTrial, saveFieldTrial, trialFields, type FieldTrialData, type TrialThrow } from './fieldTrialData';

const blank: TrialThrow = { actual: '', detected: '', extras: 0, wire: false, obscured: false };
const choose = { value: '', label: 'Feld auswählen' };
const options = [
  { value: 'MISS', label: 'Fehlwurf (0)' }, { value: 'SB', label: 'Single Bull (25)' }, { value: 'DB', label: 'Bullseye (50)' },
  ...trialFields.filter(f => /^[SDT]\d/.test(f)).map(f => ({ value: f, label: f })),
];

export function FieldTrial() {
  const [data, setData] = useState<FieldTrialData>();
  const [throwData, setThrowData] = useState<TrialThrow>(blank);
  const [editing, setEditing] = useState<number | null>(null);
  const [resetting, setResetting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [csvUrl, setCsvUrl] = useState('');

  useEffect(() => {
    let active = true;
    loadFieldTrial().then(result => { if (active) setData(result); })
      .catch(() => { if (active) setError('Der lokale Speicher für die Messreihe ist nicht verfügbar.'); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!data?.rows.length) { setCsvUrl(''); return; }
    const url = URL.createObjectURL(new Blob(['\uFEFF', fieldTrialCsv(data.rows)], { type: 'text/csv;charset=utf-8' }));
    setCsvUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [data]);

  async function save(clear = false) {
    if (!data || saving) return;
    setError(''); setSaving(true);
    const rows = clear ? [] : data.rows.slice();
    if (!clear) rows[editing ?? rows.length] = throwData;
    try {
      setData(await saveFieldTrial(data.revision, rows));
      setEditing(null); setThrowData(blank); setResetting(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Speichern fehlgeschlagen.');
      try {
        const latest = await loadFieldTrial();
        if (latest.revision !== data.revision) {
          setData(latest); setEditing(null); setThrowData(blank); setResetting(false);
        }
      } catch { /* Keep the unsaved entry when storage is unavailable. */ }
    } finally { setSaving(false); }
  }
  const rows = data?.rows ?? [];
  const correct = rows.filter(r => r.actual === r.detected).length;
  const missed = rows.filter(r => r.detected === 'UNSEEN').length;
  const extras = rows.reduce((n, r) => n + r.extras, 0);
  return <Paper withBorder p="sm">
    <Stack gap="sm">
      <Text size="sm">Prüfe 100 aufeinanderfolgende echte Würfe. Lies zuerst das Feld an der Scheibe ab. Trage danach die erste Anzeige der App vor einer Korrektur ein. Jeder physische Wurf erhält eine Zeile. Zusätzliche Zählungen der Kamera trägst du beim zugehörigen Wurf ein.</Text>
      {error && <Alert color="red" role="alert">{error}</Alert>}
      {data && <>
        <Text fw={600} role="status">{rows.length}/100 Würfe · {correct} richtig · {rows.length - correct - missed} falsch gewertet · {missed} übersehen · {extras} {extras === 1 ? 'zusätzliche Zählung' : 'zusätzliche Zählungen'}</Text>
        {rows.length > 0 && <NativeSelect label="Eintrag bearbeiten" value={editing === null ? '' : String(editing)}
          onChange={e => {
            const index = e.currentTarget.value === '' ? null : Number(e.currentTarget.value);
            setEditing(index); setThrowData(index === null ? blank : rows[index]);
          }}
          data={[{ value: '', label: rows.length === 100 ? 'Abgeschlossene Messreihe' : 'Nächster Wurf' },
            ...rows.map((r, i) => ({ value: String(i), label: (i + 1) + ' · ' + r.actual + ' / ' + (r.detected === 'UNSEEN' ? 'übersehen' : r.detected) }))]} />}
        {(rows.length < 100 || editing !== null) && <>
          <Group grow>
            <NativeSelect label="Tatsächlich getroffen" data={[choose, ...options]} value={throwData.actual}
              onChange={e => setThrowData({ ...throwData, actual: e.currentTarget.value })} />
            <NativeSelect label="Erste Kameraanzeige" data={[choose, { value: 'UNSEEN', label: 'Kein Dart erkannt' }, ...options]}
              value={throwData.detected} onChange={e => setThrowData({ ...throwData, detected: e.currentTarget.value })} />
          </Group>
          <NumberInput label="Zusätzliche Zählungen der Kamera" min={0} allowDecimal={false} value={throwData.extras}
            onChange={n => setThrowData({ ...throwData, extras: typeof n === 'number' ? n : 0 })} />
          <Group>
            <Checkbox label="Am Draht" checked={throwData.wire}
              onChange={e => setThrowData({ ...throwData, wire: e.currentTarget.checked })} />
            <Checkbox label="Spitze verdeckt" checked={throwData.obscured}
              onChange={e => setThrowData({ ...throwData, obscured: e.currentTarget.checked })} />
          </Group>
          <Button disabled={saving || !throwData.actual || !throwData.detected} onClick={() => void save()}>
            {editing === null ? 'Testwurf speichern' : 'Testwurf aktualisieren'}
          </Button>
        </>}
        {rows.length > 0 && <Group>
          {csvUrl && <Button component="a" href={csvUrl} download="DartBrain-Praxistest.csv" variant="light">Messreihe als CSV</Button>}
          {!resetting && <Button variant="subtle" onClick={() => setResetting(true)}>Neue Messreihe</Button>}
        </Group>}
        {resetting && <Alert color="orange" title="Messreihe auf diesem Gerät zurücksetzen?">
          Speichere die CSV, wenn du die bisherigen Ergebnisse behalten möchtest.
          <Group mt="xs"><Button variant="default" onClick={() => setResetting(false)}>Abbrechen</Button>
            <Button color="red" disabled={saving} onClick={() => void save(true)}>Messreihe zurücksetzen</Button></Group>
        </Alert>}
        <Text size="xs" c="dimmed">Die Messreihe bleibt in diesem Browser gespeichert. Eine CSV enthält alle Würfe und Markierungen.</Text>
      </>}
    </Stack>
  </Paper>;
}
