import { Button, Group, Modal, NumberInput, Radio, Stack, UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import type { SettingsValue } from '../../shared/settings';
import { LocalSettingLabel, localSettingTitle } from './LocalSettingLabel';

type Choice = { value: SettingsValue; label: string };
type Limits = { min: number; max: number };
const customChoice = 'custom';

interface LocalSettingValueProps {
  setting: string;
  label: string;
  hint?: string;
  value: SettingsValue;
  canEdit: boolean;
  options?: Choice[];
  limits?: Limits;
  onChange: (value: SettingsValue) => void;
}

export function LocalSettingValue({ setting, label, hint, value, canEdit, options, limits, onChange }: LocalSettingValueProps) {
  const [opened, setOpened] = useState(false);
  const [draft, setDraft] = useState(value);
  const [custom, setCustom] = useState(false);
  const title = localSettingTitle(setting, label);
  const display = options?.find(option => option.value === value)?.label ?? String(value);
  const activeOption = options?.findIndex(option => option.value === draft) ?? -1;
  const numeric = !options || custom ? limits : undefined;
  const valid = numeric
    ? typeof draft === 'number' && Number.isInteger(draft) && draft >= numeric.min && draft <= numeric.max
    : activeOption >= 0;
  const close = () => setOpened(false);

  return <div className="local-match-settings__row">
    <LocalSettingLabel setting={setting} label={label} hint={hint} />
    <UnstyledButton type="button" className="local-match-settings__pill" aria-label={title} aria-description={display}
      aria-haspopup="dialog" aria-expanded={opened && canEdit} disabled={!canEdit}
      onClick={() => {
        setDraft(value);
        setCustom(Boolean(limits && options && !options.some(option => option.value === value)));
        setOpened(true);
      }}>
      <span>{display}</span>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
        strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </UnstyledButton>
    <Modal opened={opened && canEdit} centered title={title} onClose={close}
      classNames={{ content: 'local-match-settings-dialog', header: 'local-match-settings-dialog__header', body: 'local-match-settings-dialog__body' }}>
      <form onSubmit={event => {
        event.preventDefault();
        if (!canEdit || !valid) return;
        if (draft !== value) onChange(draft);
        close();
      }}>
        <Stack>
          {options && <Radio.Group aria-label={title} value={custom ? customChoice : String(activeOption)} onChange={choice => {
            if (choice === customChoice) setCustom(true);
            else {
              const next = options[Number(choice)];
              if (!next) return;
              setDraft(next.value);
              setCustom(false);
            }
          }}>
            <Stack gap="xs">
              {options.map((option, index) => <Radio key={String(option.value)} value={String(index)} label={option.label}
                className="local-match-settings-dialog__option" />)}
              {limits && <Radio value={customChoice} label="Eigene Startpunktzahl eingeben"
                className="local-match-settings-dialog__option" />}
            </Stack>
          </Radio.Group>}
          {numeric && <NumberInput label={title} min={numeric.min} max={numeric.max} allowDecimal={false} clampBehavior="none"
            value={typeof draft === 'boolean' ? undefined : draft} onChange={setDraft} data-autofocus={!options || undefined} />}
          <Group justify="flex-end">
            <Button type="button" variant="default" onClick={close}>Abbrechen</Button>
            <Button type="submit" disabled={!valid}>Übernehmen</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  </div>;
}
