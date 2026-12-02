import { Button, Group, SegmentedControl, SimpleGrid, Stack } from '@mantine/core';

export type DartMultiplier = 'S' | 'D' | 'T';

const fields = Array.from({ length: 20 }, (_, index) => index + 1);
const multipliers = [
  { value: 'S', label: '1×' },
  { value: 'D', label: '2×' },
  { value: 'T', label: '3×' },
] as const;

interface Props {
  multiplier: DartMultiplier;
  selected: readonly number[];
  onMultiplierChange: (value: DartMultiplier) => void;
  onSelect: (field: number) => void;
  onDelete?: () => void;
}

export function DartFieldPicker({ multiplier, selected, onMultiplierChange, onSelect, onDelete }: Props) {
  const button = (number: number, label = String(number)) => {
    const pressed = selected.includes(number);
    return (
      <Button key={number} variant={pressed ? 'filled' : 'light'} aria-pressed={pressed}
        px="xs" onClick={() => onSelect(number)}>{label}</Button>
    );
  };
  return (
    <Stack gap="sm" role="group" aria-label="Dartfeld">
      <SegmentedControl<DartMultiplier> fullWidth aria-label="Multiplikator" data={[...multipliers]}
        value={multiplier} onChange={onMultiplierChange} />
      <SimpleGrid cols={5} spacing={6}>{fields.map(number => button(number))}</SimpleGrid>
      <Group grow gap={6}>{button(0, 'Miss')}{button(25)}{button(50, 'Bull')}{onDelete && <Button color="red" variant="outline" px="xs" styles={{label:{whiteSpace:'normal',lineHeight:1.1}}} onClick={onDelete}>Wurf löschen</Button>}</Group>
    </Stack>
  );
}
