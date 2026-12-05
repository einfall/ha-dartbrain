import { Button, Checkbox, Group, Modal, NativeSelect, NumberInput, Stack, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import type { SettingsField, SettingsValue } from '../../shared/settings';
import { LocalSettingLabel } from './LocalSettingLabel';

interface SettingsFieldsProps {
  title?: string;
  fields: SettingsField[];
  values: Record<string, SettingsValue | undefined>;
  canEdit: boolean;
  onChange: (key: string, value: SettingsValue) => void;
  children?: ReactNode;
  compact?: boolean;
}

export function SettingsFields({ title, fields, values, canEdit, onChange, children, compact = false }: SettingsFieldsProps) {
  return (
    <Stack gap={compact ? 0 : 'md'} className={compact ? 'local-match-settings__group' : undefined}>
      {title && (
        <Text fz="sm" tt="uppercase" c="dimmed" fw={700}>
          {title}{!canEdit && <Text span c="dimmed"> (read-only)</Text>}
        </Text>
      )}
      {children}
      {fields.map((field) => (
        <Field
          key={field.key}
          field={field}
          value={values[field.key]}
          canEdit={canEdit}
          compact={compact}
          onChange={(value) => onChange(field.key, value)}
        />
      ))}
    </Stack>
  );
}

interface FieldProps {
  field: SettingsField;
  value: SettingsValue | undefined;
  canEdit: boolean;
  onChange: (value: SettingsValue) => void;
  compact: boolean;
}

function Field({ field, value, canEdit, onChange, compact }: FieldProps) {
  const className = compact ? 'local-match-settings__row' : undefined;
  const numeric = field.kind === 'number' ? (typeof value === 'number' ? value : field.min) : undefined;
  const hint = field.key === 'legsToWinSet' ? `${numeric} ${numeric === 1 ? 'Leg' : 'Legs'} zum Satzgewinn`
    : field.key === 'setsToWinMatch' ? `${numeric} ${numeric === 1 ? 'Satz' : 'Sätze'} zum Matchgewinn`
    : undefined;
  const label = compact ? <LocalSettingLabel setting={field.key} label={field.label} hint={hint} /> : field.label;
  if (field.kind === 'toggle') {
    if (compact && (field.key === 'doubleIn' || field.key === 'doubleOut')) {
      const direction = field.key === 'doubleIn' ? 'In' : 'Out';
      return <NativeSelect className={className} label={label}
        value={value === true ? 'double' : 'straight'} disabled={!canEdit}
        data={[{ value: 'straight', label: `Straight ${direction}` }, { value: 'double', label: `Double ${direction}` }]}
        onChange={event => onChange(event.currentTarget.value === 'double')} />;
    }
    return (
      <Checkbox
        className={className}
        label={label}
        checked={value === true}
        onChange={(event) => onChange(event.currentTarget.checked)}
        disabled={!canEdit}
      />
    );
  }

  if (field.kind === 'select') {
    return (
      <NativeSelect
        className={className}
        label={label}
        value={typeof value === 'string' ? value : field.options[0].value}
        onChange={(event) => onChange(event.currentTarget.value)}
        disabled={!canEdit}
        data={field.options.map((option) => ({ value: option.value, label: option.label }))}
      />
    );
  }

  const current = numeric ?? field.min;
  if (compact && field.key === 'startScore' && field.options) {
    return <StartingScoreField field={field} label={label} value={current} canEdit={canEdit} onChange={onChange} />;
  }
  if (field.options) {
    return (
      <NativeSelect
        className={className}
        label={label}
        value={String(current)}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        disabled={!canEdit}
        data={field.options.map((option) => ({ value: String(option.value), label: option.label }))}
      />
    );
  }

  return (
    <NumberInput
      className={className}
      label={label}
      value={current}
      min={field.min}
      max={field.max}
      allowDecimal={false}
      onChange={(next) => typeof next === 'number' && onChange(next)}
      disabled={!canEdit}
    />
  );
}

function StartingScoreField({ field, label, value, canEdit, onChange }: {
  field: Extract<SettingsField, { kind: 'number' }>;
  label: ReactNode;
  value: number;
  canEdit: boolean;
  onChange: (value: number) => void;
}) {
  const [custom, setCustom] = useState<number | string | null>(null);
  const options = field.options ?? [];
  const data = options.map(option => ({ value: String(option.value), label: option.label }));
  if (!options.some(option => option.value === value)) data.push({ value: String(value), label: String(value) });
  data.push({ value: 'custom', label: 'Eigene Startpunktzahl eingeben' });
  const valid = typeof custom === 'number' && Number.isInteger(custom) && custom >= field.min && custom <= field.max;

  return <>
    <NativeSelect className="local-match-settings__row" label={label} value={String(value)} data={data}
      disabled={!canEdit} onChange={event => {
        const selected = event.currentTarget.value;
        if (selected === 'custom') {
          // Reset the native display even if the dialog closes without changing the score.
          event.currentTarget.value = String(value);
          setCustom(value);
        } else onChange(Number(selected));
      }} />
    <Modal opened={custom !== null && canEdit} onClose={() => setCustom(null)} centered title="Eigene Startpunktzahl">
      <form onSubmit={event => {
        event.preventDefault();
        if (!valid) return;
        onChange(custom);
        setCustom(null);
      }}>
        <Stack>
          <NumberInput label="Startpunktzahl" description={`${field.min} bis ${field.max} Punkte`}
            min={field.min} max={field.max} allowDecimal={false} value={custom ?? value} onChange={setCustom} data-autofocus />
          <Group justify="flex-end">
            <Button type="button" variant="default" onClick={() => setCustom(null)}>Abbrechen</Button>
            <Button type="submit" disabled={!valid}>Übernehmen</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  </>;
}
