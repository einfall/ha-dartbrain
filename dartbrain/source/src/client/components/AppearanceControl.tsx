import { useState, type CSSProperties } from 'react';
import { ActionIcon, Group, NativeSelect, Stack, Text, useMantineColorScheme } from '@mantine/core';
import { applyLightTheme, loadLightTheme, type LightTheme } from '../layout/appColorScheme';
import { appPalette } from '../layout/palette';
import { MoonIcon, SunIcon } from './AppIcons';

const themes = [
  ['dark', 'Dunkel'], ['classic', 'Hell · Klassisch'], ['arena', 'Hell · Arena'], ['studio', 'Hell · Studio'],
  ['nordlicht', 'Hell · Nordlicht'], ['lavendel', 'Hell · Lavendel'], ['wald', 'Hell · Wald'],
] as const;

function previewPalette(id: LightTheme | 'dark') {
  const tokens = id === 'dark' ? appPalette.tokens.dark : id === 'classic' ? appPalette.tokens.light : null;
  if (!tokens) return;
  return {
    '--dartbrain-app-bg': tokens.appBg,
    '--dartbrain-surface-header': tokens.surfaceHeader,
    '--dartbrain-border': tokens.border,
    '--dartbrain-border-strong': tokens.borderStrong,
    '--dartbrain-tone-default-fg': tokens.toneDefaultFg,
    '--dartbrain-tone-accent-bg': tokens.toneAccentBg,
    '--dartbrain-accent': tokens.accent,
  } as CSSProperties;
}

/**
 * Bright or dark, for whichever application is rendering it.
 *
 * Both settings menus carry one, and the two remember separately: `main.tsx` gives each application
 * its own `colorSchemeManager`, so this control writes the key belonging to the provider above it
 * without knowing which application that is. It is deliberately the same row shape as the zoom
 * control it sits above — a label, and the thing to press on the right — because they are the same
 * kind of setting, and it is a live control rather than a `Menu.Item` for the same reason zoom is.
 *
 * The icon shows the scheme in force; the accessible name says what pressing it will do.
 */
export function AppearanceControl({ gallery = false }: { gallery?: boolean }) {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const target = document.documentElement.dataset.app === 'scorer' ? 'scorer' : 'frontend';
  const [theme, setTheme] = useState(() => loadLightTheme(target));
  const dark = colorScheme !== 'light';
  const label = dark ? 'Switch to bright appearance' : 'Switch to dark appearance';
  const choose = (selected: LightTheme | 'dark') => {
    if (selected === 'dark') { setColorScheme('dark'); return; }
    setTheme(selected);
    applyLightTheme(target, selected);
    setColorScheme('light');
  };

  if (gallery) return <Stack gap="sm" role="group" aria-label="Farbstil">
    {themes.map(([id, name]) => <button type="button" className="theme-option" key={id}
      data-preview-theme={id} style={previewPalette(id)}
      aria-pressed={id === (dark ? 'dark' : theme)} onClick={() => choose(id)}>
      {id === 'dark' ? <MoonIcon size={20} /> : <SunIcon size={20} />}
      <strong>{name}</strong>
      <span className="theme-option__colors" aria-hidden="true"><i /><i /></span>
      <span className="theme-option__check" aria-hidden="true">✓</span>
    </button>)}
  </Stack>;

  return (
    <Stack gap="xs">
    <Group justify="space-between" gap="md" wrap="nowrap">
      <Text fz="sm">Erscheinungsbild</Text>
      <ActionIcon
        variant="default"
        size="sm"
        aria-label={label}
        title={label}
        data-testid="appearance-toggle"
        onClick={() => setColorScheme(dark ? 'light' : 'dark')}
      >
        {dark ? <MoonIcon size={15} /> : <SunIcon size={15} />}
      </ActionIcon>
    </Group>
    <NativeSelect label="Farbstil" value={dark ? 'dark' : theme}
      data={themes.map(([value, label]) => ({ value, label }))}
      onChange={event => choose(event.currentTarget.value as LightTheme | 'dark')} />
    </Stack>
  );
}
