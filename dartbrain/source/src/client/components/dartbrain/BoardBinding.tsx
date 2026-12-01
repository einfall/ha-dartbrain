import { useState } from 'react';
import { Alert, Button, Group, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import type { BindingChoice, BoardBinding as Binding, DisplayNames } from '../../../shared/backup';
import { errorText, jsonOptions, settingsRequest } from './settingsApi';

export function BindingSelector({ feature, binding, names, choice, onChange, importing = false, onRename }: {
  feature: string; binding: Binding; names: DisplayNames; choice: BindingChoice;
  onChange: (value: BindingChoice) => void; importing?: boolean; onRename?: (names: DisplayNames) => void;
}) {
  const [draft, setDraft] = useState(names.current ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function rename() {
    if (!onRename) return;
    setBusy(true); setError('');
    try {
      const { data } = await settingsRequest<{ name: string }>('/board-name', jsonOptions('PUT', { name: draft }));
      setDraft(data.name);
      onRename({ current: data.name, owner: binding === 'this' ? data.name : names.owner });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <Stack gap={4}>
    <Text size="sm">{feature} · Zugeordnet: {names.owner ?? 'Keine Spielanzeige'}{binding === 'this' ? ' (dieses Gerät)' : ''}</Text>
    {binding !== 'this' && (importing || binding === 'other') && <NativeSelect label={'Spielanzeige für ' + feature}
      value={choice} onChange={event => onChange(event.currentTarget.value as BindingChoice)}
      data={[{ value: 'keep', label: binding === 'unassigned' ? 'Ohne Zuordnung ausgeschaltet lassen' : 'Vorhandene Zuordnung behalten' },
        { value: 'this', label: 'Dieser Spielanzeige zuordnen · ' + names.current }]} />}
    {choice === 'this' && binding !== 'this' && <Text size="sm">Nach dem Speichern ist „{names.current}“ für {feature} zuständig.</Text>}
    {onRename && <details><summary>Diese Scheibe benennen</summary>
      <Group align="end" mt="xs">
        <TextInput label="Name dieser Spielanzeige" maxLength={48} value={draft} onChange={e => setDraft(e.currentTarget.value)} />
        <Button type="button" variant="light" onClick={() => void rename()} loading={busy}
          disabled={!draft.trim() || names.current === draft.trim()}>Namen speichern</Button>
      </Group>
    </details>}
    {error && <Alert role="alert" color="red">{error}</Alert>}
  </Stack>;
}
