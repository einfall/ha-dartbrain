import { useEffect, useRef, useState } from 'react';
import {
  ActionIcon, Alert, Anchor, Button, Card, Checkbox, Group, Modal, NativeSelect, NumberInput, PasswordInput, Pill, Radio, SegmentedControl, Slider, Stack, Switch, Text,
} from '@mantine/core';
import type { EffectRule, EffectSettings } from '../../../shared/dartEffects';
import { effectTriggerKeys, exactEffectFields, gameEffectTypes, giphyIds, giphySelection } from '../../../shared/dartEffects';
import { parseLabel } from '../../../shared/scoring';
import { effectVolume, playEffect, refreshEffectSettings, saveEffectVolume, unlockEffectSound } from '../../effects/playback';
import { saveEffectDisplay, savePlayPreference, useEffectDisplay, usePlayPreference } from '../../lib/playPreferences';
import { TrashIcon } from '../AppIcons';
import { DartFieldPicker, type DartMultiplier } from '../DartFieldPicker';
import { EffectThumbnail } from './EffectThumbnail';
import { MediaSourcePicker } from './MediaSourcePicker';
import { errorText, jsonOptions, settingsRequest } from './settingsApi';

interface DraftRule extends EffectRule {
  useSound: boolean;
  useVisual: boolean;
}

interface RulePreview {
  ruleId: string;
  gifId?: string;
  controller: AbortController;
}

const games = { bust: 'Bust', checkout: 'Checkout', leg_won: 'Leg gewonnen', set_won: 'Satz gewonnen', match_won: 'Match gewonnen' };
const rings = { D: 'Alle Double', T: 'Alle Triple' };

function triggerLabel(match: EffectRule['match']): string {
  switch (match.kind) {
    case 'game': return games[match.value];
    case 'ring': return rings[match.value];
    case 'points': return match.value + ' Punkte';
    case 'field': return match.value;
    case 'fields': {
      if (!match.value.length) return 'Felder auswählen';
      const first = match.value.slice(0, 4).join(', ');
      return match.value.length > 4 ? first + ' +' + (match.value.length - 4) : first;
    }
  }
}

type FieldTrigger = Extract<EffectRule['match'], { kind: 'field' | 'fields' | 'ring' }>;

function EffectFieldPicker({ match, onChange }: { match: FieldTrigger; onChange: (value: FieldTrigger) => void }) {
  const fields = exactEffectFields(match);
  const [multiplier, setMultiplier] = useState<DartMultiplier>(() => {
    const first = match.kind === 'ring' ? match.value : fields[0];
    if (first?.startsWith('D')) return 'D';
    if (first?.startsWith('T')) return 'T';
    return 'S';
  });
  const selected = fields.map(parseLabel)
    .filter(field => field.base === 0 || field.base === 25 || field.label[0] === multiplier)
    .map(field => field.base <= 20 ? field.base : field.points);
  const groupSelected = match.kind === 'ring' && match.value === multiplier;

  function selectFields(labels: string[]) {
    onChange(labels.length === 1 ? { kind: 'field', value: labels[0] } : { kind: 'fields', value: labels });
  }

  return (
    <Stack gap="sm">
      <DartFieldPicker multiplier={multiplier} selected={selected} onMultiplierChange={setMultiplier}
        onSelect={number => {
          const value = number === 0 ? 'miss' : number === 25 ? 'SB' : number === 50 ? 'DB' : multiplier + number;
          selectFields(fields.includes(value) ? fields.filter(field => field !== value) : [...fields, value]);
        }} />
      {fields.length > 0 && (
        <Pill.Group role="group" aria-label="Ausgewählte Dartfelder">
          {fields.map(field => {
            const label = field === 'SB' ? '25' : field === 'DB' ? 'Bull' : field === 'miss' ? 'Miss' : field;
            return (
              <Pill key={field} size="md" withRemoveButton
                removeButtonProps={{ 'aria-label': label + ' abwählen', 'aria-hidden': false, tabIndex: 0 }}
                onRemove={() => selectFields(fields.filter(item => item !== field))}>{label}</Pill>
            );
          })}
        </Pill.Group>
      )}
      {multiplier !== 'S' && (
        <Button variant={groupSelected ? 'filled' : 'light'} aria-pressed={groupSelected}
          onClick={() => onChange({ kind: 'ring', value: multiplier })}>{rings[multiplier]}</Button>
      )}
    </Stack>
  );
}

function toRule(draft: DraftRule): EffectRule {
  return {
    id: draft.id, match: draft.match, ...(draft.enabled === false && { enabled: false }),
    sound: draft.useSound ? draft.sound : null,
    visual: draft.useVisual ? draft.visual : null,
  };
}

function validation(draft: DraftRule): string | null {
  if (draft.match.kind === 'fields' && !draft.match.value.length) return 'Bitte mindestens ein Feld auswählen.';
  if (!draft.useSound && !draft.useVisual) return 'Bitte Sound oder GIF / Video aktivieren.';
  if ((draft.useSound && !draft.sound) || (draft.useVisual && !draft.visual)) {
    return 'Für jedes aktivierte Medium bitte eine Datei, eine URL oder ein GIF auswählen.';
  }
  if (draft.match.kind === 'points' && (!Number.isInteger(draft.match.value) || draft.match.value < 0 || draft.match.value > 60)) {
    return 'Bitte eine Punktzahl von 0 bis 60 eingeben.';
  }
  return null;
}

function SoundDetails({ sound, editing }: { sound: EffectRule['sound']; editing: boolean }) {
  const source = sound?.myinstants ?? sound?.voicy;
  if (!source) return sound && !editing ? <Text size="xs" c="dimmed">♫ Ton hinterlegt</Text> : null;
  return (
    <Stack gap={2}>
      <Text size="sm" fw={600} role="status">Sound lokal hinterlegt · {source.name}</Text>
      <Anchor href={source.sound} size="xs" target="_blank" rel="noopener noreferrer"
        style={{ overflowWrap: 'anywhere' }}>{source.sound}</Anchor>
    </Stack>
  );
}

export function EffectsEditor({ active }: { active: boolean }) {
  const [rules, setRules] = useState<DraftRule[] | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [keyDraft, setKeyDraft] = useState('');
  const [etag, setEtag] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [category, setCategory] = useState('points');
  const [editing, setEditing] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [volume, setVolume] = useState(effectVolume);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = useRef<RulePreview | null>(null);
  const previewHosts = useRef(new Map<string, HTMLDivElement>());
  const masterEnabled = usePlayPreference('effects');
  const gifDisplay = useEffectDisplay();

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void settingsRequest<EffectSettings>('/effects', { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setEtag(result.etag);
      setApiKey(result.data.giphyApiKey);
      setKeyDraft(result.data.giphyApiKey);
      setRules(result.data.rules.map((rule) => ({ ...rule, useSound: !!rule.sound, useVisual: !!rule.visual })));
    }).catch((e) => { if (!controller.signal.aborted) setError(errorText(e)); });
    return () => controller.abort();
  }, [reload]);
  useEffect(() => () => preview.current?.controller.abort(), [active, category, reload]);

  async function togglePreview(draft: DraftRule, gifId?: string) {
    const current = preview.current;
    current?.controller.abort();
    const host = previewHosts.current.get(draft.id);
    if (!host || (current?.ruleId === draft.id && (gifId === undefined || current.gifId === gifId))) return;
    const controller = new AbortController();
    const job = { ruleId: draft.id, gifId, controller };
    preview.current = job;
    setPreviewId(draft.id);
    const rule = toRule(draft);
    if (gifId) {
      rule.visual = { kind: 'giphy', id: gifId };
      rule.sound = null;
    }
    try {
      if (rule.sound) await unlockEffectSound();
      await playEffect(host, rule, apiKey.trim(), controller.signal, 'inline');
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      if (preview.current === job) {
        preview.current = null;
        setPreviewId(null);
      }
    }
  }

  function stopRulePreview(id: string) {
    if (preview.current?.ruleId === id) preview.current.controller.abort();
  }

  function update(id: string, patch: Partial<DraftRule>) {
    stopRulePreview(id);
    setNotice('');
    setRules((current) => current?.map((item) => item.id === id ? { ...item, ...patch } : item) ?? []);
  }

  function addRule(match: EffectRule['match']) {
    setNotice('');
    const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
    setEditing(id);
    setRules(current => current && [...current, { id, match, useSound: false, useVisual: false, sound: null, visual: null }]);
  }

  function removeRule(id: string) {
    stopRulePreview(id);
    if (editing === id) setEditing(null);
    setRules(all => all?.filter(rule => rule.id !== id) ?? []);
    setNotice('Regel entfernt. Speichere die Änderungen.');
    setRemoveId(null);
  }

  async function save() {
    if (!rules || uploads > 0 || saving) return;
    setNotice('');
    setError('');
    const used = new Set<string>();
    for (const [index, rule] of rules.entries()) {
      const problem = validation(rule);
      if (problem) { setError('Regel ' + (index + 1) + ' – ' + problem); return; }
      for (const key of effectTriggerKeys(rule.match)) {
        if (used.has(key)) {
          setError('Dieser Auslöser kommt mehrfach vor: ' + (key.startsWith('field/') ? key.slice(6) : triggerLabel(rule.match)));
          return;
        }
        used.add(key);
      }
    }
    setSaving(true);
    try {
      const result = await settingsRequest<EffectSettings>('/effects',
        jsonOptions('PUT', { rules: rules.map(toRule), giphyApiKey: keyDraft.trim() }, etag));
      setEtag(result.etag);
      setApiKey(result.data.giphyApiKey);
      setKeyDraft(result.data.giphyApiKey);
      setNotice('Treffer-Effekte gespeichert.');
      refreshEffectSettings();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  if (!rules) return error ? (
    <Stack><Alert role="alert" color="red">{error}</Alert><Button onClick={() => setReload(reload + 1)}>Erneut versuchen</Button></Stack>
  ) : <Text role="status">Treffer-Effekte werden geladen …</Text>;
  const removing = rules.find(rule => rule.id === removeId);

  return (
    <fieldset disabled={saving} className="effects-editor">
      <Stack className="effects-editor__content">
        <SegmentedControl aria-label="Effektart" value={category} onChange={setCategory}
          data={[{ value: 'points', label: 'Punkte' }, { value: 'game', label: 'Spiel' }]} />
        <section className="dartbrain-settings__section">
          <PasswordInput label="GIPHY-App-Schlüssel (optional)" value={keyDraft} maxLength={256}
            autoComplete="off" onChange={event => setKeyDraft(event.currentTarget.value)}
            description="Für die GIPHY-Suche und direkte GIF-Wiedergabe. Nach einer Änderung speichern. Ein am Server gesetzter Schlüssel hat Vorrang." />
          {!apiKey && <Text size="sm" c="dimmed" role="status">
            Gespeicherte und importierte GIFs werden direkt von GIPHY geladen.
            Nur die GIF-Suche benötigt einen eigenen App-Schlüssel. Schlüssel werden nicht exportiert.
          </Text>}
          <Switch label="Treffer-Effekte auf diesem Gerät" checked={masterEnabled} onChange={event => savePlayPreference('effects', event.currentTarget.checked)} />
          <Group justify="space-between" gap="xs">
            <Text fw={600} size="sm">GIF-Anzeige im Spiel</Text>
            <SegmentedControl aria-label="GIF-Anzeige im Spiel" size="sm" value={gifDisplay} onChange={saveEffectDisplay}
              data={[{ value: 'board', label: 'Board' }, { value: 'fullscreen', label: 'Vollbild' }]} />
          </Group>
          <div>
            <Group justify="space-between" gap="xs">
              <Text fw={600} size="sm">Testen &amp; Lautstärke</Text>
              <Text size="sm" c="dimmed">{volume} %</Text>
            </Group>
            <Slider mt="sm" label={value => `${value} %`} thumbLabel="Effektlautstärke" thumbValueText={value => `${value} Prozent`}
              value={volume} onChange={value => { setVolume(value); saveEffectVolume(value); }} />
          </div>
        </section>
        {rules.filter(rule => (rule.match.kind === 'game') === (category === 'game')).map((rule, index) => (
          <Card key={rule.id} withBorder padding="sm" className="effect-rule" data-editing={editing === rule.id || undefined} aria-label={'Regel ' + (index + 1)}>
            <Stack gap="sm">
              <Group justify="space-between">
                <Text fw={700} title={rule.match.kind === 'fields' ? rule.match.value.join(', ') : undefined}>
                  {triggerLabel(rule.match)}
                </Text>
                <Switch aria-label={'Effekt ' + (index + 1) + ' aktivieren'} checked={rule.enabled !== false}
                  onChange={event => update(rule.id, { enabled: event.currentTarget.checked })} />
              </Group>
              <EffectThumbnail active={active} visual={rule.useVisual ? rule.visual : null} apiKey={apiKey}
                previewRef={node => { if (node) previewHosts.current.set(rule.id, node); else previewHosts.current.delete(rule.id); }}
                onPreviewGif={id => void togglePreview(rule, id)} onPageChange={() => stopRulePreview(rule.id)}
                onRemoveGif={editing === rule.id && uploads === 0 ? id => update(rule.id, {
                  visual: giphySelection(giphyIds(rule.visual).filter(gif => gif !== id)),
                }) : undefined} />
              {rule.useSound && <SoundDetails sound={rule.sound} editing={editing === rule.id} />}
              {editing === rule.id && <>
              {rule.match.kind !== 'game' && (
              <Radio.Group label="Auslöser" value={rule.match.kind === 'points' ? 'points' : 'field'} onChange={(kind) => {
                update(rule.id, { match: kind === 'field' ? { kind: 'fields', value: [] } : { kind: 'points', value: 60 } });
              }}>
                <Group mt={4}>
                  <Radio value="field" label="Felder oder Ring" /><Radio value="points" label="Punkte pro Pfeil" />
                </Group>
              </Radio.Group>
              )}
              {rule.match.kind === 'game' ? <NativeSelect label="Spielereignis" value={rule.match.value}
                data={gameEffectTypes.map(value => ({ value, label: games[value] }))}
                onChange={event => update(rule.id, { match: { kind: 'game', value: event.currentTarget.value as (typeof gameEffectTypes)[number] } })} /> : rule.match.kind === 'points'
                ? <NumberInput label="Punktzahl" min={0} max={60} allowDecimal={false} allowNegative={false}
                    value={Number.isNaN(rule.match.value) ? '' : rule.match.value}
                    onChange={(v) => update(rule.id, { match: { kind: 'points', value: typeof v === 'number' ? v : NaN } })} />
                : <EffectFieldPicker match={rule.match} onChange={match => update(rule.id, { match })} />}
              <Checkbox label="Sound" checked={rule.useSound}
                onChange={(e) => update(rule.id, { useSound: e.currentTarget.checked })} />
              {rule.useSound && <MediaSourcePicker kind="sound" active={active} giphyKey={apiKey}
                asset={rule.sound} onChange={sound => {
                  if (sound && sound.kind !== 'asset') return;
                  update(rule.id, { sound });
                  if (sound?.myinstants || sound?.voicy) setNotice('MP3 heruntergeladen. Speichere die Regel.');
                }}
                onBusy={(change) => setUploads((n) => n + change)} />}
              <Checkbox label="GIF / Video" checked={rule.useVisual}
                onChange={(e) => update(rule.id, { useVisual: e.currentTarget.checked })} />
              {rule.useVisual && <MediaSourcePicker kind="visual" giphyKey={apiKey}
                asset={rule.visual} onChange={visual => update(rule.id, { visual })}
                onBusy={(change) => setUploads((n) => n + change)} />}
              </>}
              <Group justify="flex-end" gap="xs">
                <Button variant="light" size="xs" disabled={previewId !== rule.id && (!!validation(rule) || uploads > 0)}
                  onClick={() => void togglePreview(rule)}>{previewId === rule.id ? 'Vorschau stoppen' : 'Vorschau'}</Button>
                <Button variant="subtle" size="xs" disabled={uploads > 0}
                  onClick={() => setEditing(editing === rule.id ? null : rule.id)}>{editing === rule.id ? 'Fertig' : 'Bearbeiten'}</Button>
                <ActionIcon size={34} variant="subtle" color="red" disabled={uploads > 0}
                  aria-label={`Regel „${triggerLabel(rule.match)}“ löschen`} title="Regel löschen" onClick={() => setRemoveId(rule.id)}>
                  <TrashIcon />
                </ActionIcon>
              </Group>
            </Stack>
          </Card>
        ))}
        <div className="effects-editor__footer">
          <Group justify="space-between">
            <Group gap="xs">
              {category === 'game' && (['bust', 'checkout'] as const).map(value =>
                !rules.some(rule => rule.match.kind === 'game' && rule.match.value === value) && (
                  <Button key={value} variant="light" disabled={uploads > 0} onClick={() => addRule({ kind: 'game', value })}>+ {games[value]}</Button>
                ))}
              <Button variant="light" disabled={uploads > 0}
                onClick={() => addRule(category === 'game' ? { kind: 'game', value: 'leg_won' } : { kind: 'fields', value: [] })}>+ Regel hinzufügen</Button>
            </Group>
            <Button disabled={uploads > 0} loading={saving} onClick={() => void save()}>Speichern</Button>
          </Group>
          {error && <Alert role="alert" color="red">{error}</Alert>}
          {notice && <Text role="status" size="sm">{notice}</Text>}
        </div>
      </Stack>
      {active && removing && (
        <Modal opened centered size="xs" title={`Regel „${triggerLabel(removing.match)}“ löschen?`}
          onClose={() => setRemoveId(null)} closeButtonProps={{ 'aria-label': 'Löschen abbrechen' }}>
          <Group justify="flex-end">
            <Button variant="default" data-autofocus onClick={() => setRemoveId(null)}>Nein</Button>
            <Button color="red" onClick={() => removeRule(removing.id)}>Ja, löschen</Button>
          </Group>
        </Modal>
      )}
    </fieldset>
  );
}
