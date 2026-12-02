import { useState } from 'react';
import { Button, Stack } from '@mantine/core';
import { BOARD_CENTER, BOARD_MAX, NORMALIZED_RADII, SECTOR_ORDER } from '../../shared/boardGeometry';
import { scoreFromBoardCoords } from '../../shared/scoring';
import type { DartThrow } from '../../shared/types';
import { DartFieldPicker, type DartMultiplier } from './DartFieldPicker';

function dartForField(field: number, multiplier: DartMultiplier): DartThrow {
  const radii = NORMALIZED_RADII;
  const ring = multiplier === 'D' ? (radii.doubleInner + radii.doubleOuter) / 2
    : multiplier === 'T' ? (radii.tripleInner + radii.tripleOuter) / 2
    : (radii.tripleOuter + radii.doubleInner) / 2;
  const angle = SECTOR_ORDER.indexOf(field) * Math.PI / 10;
  const x = field === 0 ? 0 : field >= 25 ? BOARD_CENTER : Math.round(BOARD_CENTER + Math.sin(angle) * BOARD_MAX * ring);
  const y = field === 0 ? 0 : field === 50 ? BOARD_CENTER
    : field === 25 ? Math.round(BOARD_CENTER + BOARD_MAX * (radii.innerBull + radii.outerBull) / 2)
    : Math.round(BOARD_CENTER + Math.cos(angle) * BOARD_MAX * ring);
  return { x, y, score: scoreFromBoardCoords(x, y) };
}

export function DartScorePicker({ dart, onAccept, onDelete }: { dart?: DartThrow; onAccept: (value: DartThrow) => void; onDelete?: () => void }) {
  const [multiplier, setMultiplier] = useState<DartMultiplier>(dart?.score.mult === 2 ? 'D' : dart?.score.mult === 3 ? 'T' : 'S');
  const [field, setField] = useState<number | null>(null);
  const value = field === null ? null : dartForField(field, multiplier);
  return (
    <Stack gap="sm">
      <DartFieldPicker multiplier={multiplier} selected={field === null ? [] : [field]}
        onMultiplierChange={setMultiplier} onSelect={setField} onDelete={onDelete} />
      <Button disabled={!value} onClick={() => { if (value) onAccept(value); }}>
        {field === 0 ? 'Miss bestätigen' : value ? `${value.score.points} Punkte bestätigen` : 'Bestätigen'}
      </Button>
    </Stack>
  );
}
