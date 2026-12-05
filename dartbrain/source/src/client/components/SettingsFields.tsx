import { Checkbox, NativeSelect, NumberInput, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { SettingsField, SettingsValue } from '../../shared/settings';
import { LocalSettingLabel } from './LocalSettingLabel';
import { LocalSettingValue } from './LocalSettingValue';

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
  const local = { setting: field.key, label: field.label, canEdit, onChange };
  if (field.kind === 'toggle') {
    if (compact && (field.key === 'doubleIn' || field.key === 'doubleOut')) {
      const direction = field.key === 'doubleIn' ? 'In' : 'Out';
      return <LocalSettingValue {...local} value={value === true}
        options={[{ value: false, label: `Straight ${direction}` }, { value: true, label: `Double ${direction}` }]} />;
    }
    return <Checkbox className={compact ? 'local-match-settings__row' : undefined}
      label={compact ? <LocalSettingLabel setting={field.key} label={field.label} /> : field.label}
      checked={value === true} onChange={event => onChange(event.currentTarget.checked)} disabled={!canEdit} />;
  }

  if (field.kind === 'select') {
    const current = typeof value === 'string' ? value : field.options[0]?.value ?? '';
    return compact
      ? <LocalSettingValue {...local} value={current} options={field.options} />
      : <NativeSelect label={field.label} value={current} data={field.options}
          onChange={event => onChange(event.currentTarget.value)} disabled={!canEdit} />;
  }

  const current = typeof value === 'number' ? value : field.min;
  if (compact) {
    const hint = field.key === 'legsToWinSet' ? `${current} ${current === 1 ? 'Leg' : 'Legs'} zum Satzgewinn`
      : field.key === 'setsToWinMatch' ? `${current} ${current === 1 ? 'Satz' : 'Sätze'} zum Matchgewinn`
      : undefined;
    return <LocalSettingValue {...local} value={current} hint={hint} options={field.options}
      limits={!field.options || field.key === 'startScore' ? { min: field.min, max: field.max } : undefined} />;
  }
  if (field.options) {
    return <NativeSelect label={field.label} value={String(current)}
      onChange={event => onChange(Number(event.currentTarget.value))} disabled={!canEdit}
      data={field.options.map(option => ({ value: String(option.value), label: option.label }))} />;
  }
  return <NumberInput label={field.label} value={current} min={field.min} max={field.max} allowDecimal={false}
    onChange={next => typeof next === 'number' && onChange(next)} disabled={!canEdit} />;
}
