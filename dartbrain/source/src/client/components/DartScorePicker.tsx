import { useState } from 'react';
import { Box, Button, Group, Stack, Tabs, Text } from '@mantine/core';
import { BOARD_CENTER, BOARD_MAX, NORMALIZED_RADII, SECTOR_ORDER } from '../../shared/boardGeometry';
import { scoreFromBoardCoords } from '../../shared/scoring';
import type { DartThrow } from '../../shared/types';
import { DartFieldPicker, type DartMultiplier } from './DartFieldPicker';
import { Dartboard } from './Dartboard';
import './dartScorePicker.css';

type DartScoreView = 'all' | 'points' | 'board';
const viewPreferenceKey = 'dartbrain.play.dartScoreView';

function isDartScoreView(value: string | null): value is DartScoreView {
  return value === 'all' || value === 'points' || value === 'board';
}

function preferredView(): DartScoreView {
  try {
    const stored = localStorage.getItem(viewPreferenceKey);
    if (isDartScoreView(stored)) return stored;
  } catch { /* The picker also works without storage. */ }
  return 'all';
}

export const dartScoreDialogClassNames = {
  content: 'dart-score-dialog',
  header: 'dart-score-dialog__header',
  body: 'dart-score-dialog__body',
};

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

interface DartScorePickerProps {
  dart?: DartThrow;
  initialView?: DartScoreView;
  onAccept: (value: DartThrow) => void;
  onDelete?: () => void;
  onCancel: () => void;
}

export function DartScorePicker({ dart, initialView, onAccept, onDelete, onCancel }: DartScorePickerProps) {
  const [view, setView] = useState(initialView ?? preferredView);
  const [multiplier, setMultiplier] = useState<DartMultiplier>(dart?.score.mult === 2 ? 'D' : dart?.score.mult === 3 ? 'T' : 'S');
  const [field, setField] = useState<number | null>(null);
  const value = field === null ? null : dartForField(field, multiplier);
  const recordedDart = dart && !dart.unfilled ? dart : undefined;
  const selectView = (next: string | null) => {
    if (!isDartScoreView(next)) return;
    setView(next);
    try { localStorage.setItem(viewPreferenceKey, next); } catch { /* Keep the current view. */ }
  };
  const points = (
    <Stack className="dart-score-picker__controls" gap="xs">
      <DartFieldPicker multiplier={multiplier} selected={field === null ? [] : [field]}
        onMultiplierChange={setMultiplier} onSelect={setField} />
      <Button disabled={!value} onClick={() => { if (value) onAccept(value); }}>
        {field === 0 ? 'Miss bestätigen' : value ? `${value.score.points} Punkte bestätigen` : 'Bestätigen'}
      </Button>
    </Stack>
  );
  const board = (
    <>
      <Box className="dart-score-picker__board visit-input__correction-board">
        <Dartboard darts={recordedDart ? [recordedDart] : []} aimOffset={{ x: -72, y: 18 }} onDartClick={onAccept} />
      </Box>
      <Text size="sm" c="dimmed" ta="center">
        {recordedDart && <>Aktuell <strong>{recordedDart.score.label}</strong>. </>}
        Tippe auf den Treffer oder halte zum genauen Zielen gedrückt.
      </Text>
    </>
  );

  return (
    <Stack gap="sm" className="dart-score-picker" data-view={view}>
      <Tabs value={view} onChange={selectView} keepMounted={false} className="dart-score-picker__tabs">
        <Tabs.List grow aria-label="Ansicht zur Wurfeingabe">
          <Tabs.Tab value="all">Alle</Tabs.Tab>
          <Tabs.Tab value="points">Punkte</Tabs.Tab>
          <Tabs.Tab value="board">Scheibe</Tabs.Tab>
        </Tabs.List>
        <div className="dart-score-picker__panels">
          <Tabs.Panel value="all" className="dart-score-picker__panel">
            <Stack gap="sm">
              <Stack gap={4} className="dart-score-picker__combined-board">{board}</Stack>
              {points}
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value="points" className="dart-score-picker__panel">{points}</Tabs.Panel>
          <Tabs.Panel value="board" className="dart-score-picker__panel"><Stack gap={4}>{board}</Stack></Tabs.Panel>
        </div>
      </Tabs>
      <Group className="dart-score-picker__actions" grow>
        <Button className="dart-score-picker__delete" variant="outline" disabled={!onDelete} onClick={onDelete}>Wurf löschen</Button>
        <Button variant="default" onClick={onCancel}>Abbrechen</Button>
      </Group>
    </Stack>
  );
}
