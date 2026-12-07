import { Box, Button, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { DartThrow, ViewText } from '../../shared/types';
import { textOf, toneOf } from '../../shared/types';
import { distanceToWireMm, WIRE_REVIEW_MM } from '../../shared/wireDistance';
import { DartRecognitionDetails, DartReview } from './DartReview';
import { useTrainingEvidence } from '../hooks/useTrainingEvidence';
import { useCollectionStatus } from './dartbrain/collectionApi';
import { DartScorePicker, dartScoreDialogClassNames } from './DartScorePicker';
import { DartScoreDialogTitle } from './DartScoreDialogTitle';
import { dartSlotVersion } from '../../shared/visitEdits';
import { DartEvidence } from './DartEvidence';
import { dartOrigin } from './dartOrigin';
import { modeTextProps, slotStyle } from './modeText';
import { DartIcon } from './AppIcons';
import { useAdvanceSeconds } from '../lib/playPreferences';

interface VisitInputProps {
  darts: DartThrow[];
  dartsPerVisit: number;
  slots?: ViewText[];
  visitTotal: ViewText;
  visitId?: string;
  countedDarts?: number;
  onCorrectDart?: (visitId: string, dartId: string, dart: DartThrow, imageTip?: [number, number], imageId?: string) => void;
  onSetSlot?: (slot: number, expected: string, dart: DartThrow | null) => void;
  playerName?: string;
  playerAvatarId?: string | null;
  navigation?: { back?: () => void; forward?: () => void };
  onDeleteDart?: (visitId: string, dartId: string, expected: string) => void;
  onUndoDart: () => void;
  onSubmit: () => void;
  readOnly?: boolean;
  turnKey?: string;
  submitPending?: boolean;
  confirmCameraMisses?: boolean;
  awaitingClear?: boolean;
  hideActions?: boolean;
  evidence: (string | undefined)[] | null;
  evidenceTips?: ([number, number] | undefined)[];
  averages?: { dart: number | null; three: number | null; best: number | null };
  autoAdvance?: boolean;
}

const averageFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

export function VisitInput({
  darts,
  dartsPerVisit,
  slots,
  visitTotal,
  visitId,
  countedDarts,
  onCorrectDart,
  onSetSlot,
  playerName,
  playerAvatarId,
  navigation,
  onDeleteDart,
  onUndoDart,
  onSubmit,
  readOnly,
  turnKey,
  submitPending,
  confirmCameraMisses,
  awaitingClear,
  hideActions,
  evidence,
  evidenceTips,
  averages,
  autoAdvance,
}: VisitInputProps) {
  const {status: collection} = useCollectionStatus();
  const savedImages = useTrainingEvidence(darts, Boolean(collection?.images || collection?.recording));
  const filled: ViewText[] = slots ?? darts.map((dart) => `${dart.score.label} (${dart.score.points})`);
  const gesture = useRef<{ turn?: string; review: boolean } | null>(null);
  const [doubleTapGuard, setDoubleTapGuard] = useState(false);
  useEffect(() => {
    if (!doubleTapGuard) return;
    const timer = window.setTimeout(() => setDoubleTapGuard(false), 450);
    return () => window.clearTimeout(timer);
  }, [doubleTapGuard]);
  const rootRef = useRef<HTMLDivElement>(null);
  // The dart is taken with the picture, so the caption stays with it if the visit moves on.
  const [open, setOpen] = useState<{ image: string; dart?: DartThrow } | null>(null);
  const [editing, setEditing] = useState<{ key?: string; index: number; expected: string; mode: 'review' | 'photo' | 'score' | 'board' | 'points' } | null>(null);
  const [reviewed, setReviewed] = useState<{ visitId?: string; versions: string[] }>();
  const editIndex = editing && editing.key === turnKey && !readOnly
    && dartSlotVersion(darts[editing.index]) === editing.expected ? editing.index : -1;
  const editingDart = darts[editIndex];
  const editingPhoto = (editing?.mode === 'review' || editing?.mode === 'photo') && Boolean(editingDart?.id);
  const canCorrect = Boolean(visitId && editingDart?.id && onCorrectDart && !navigation?.forward);
  const canReviewCameraDarts = !readOnly && Boolean(visitId && onCorrectDart && !navigation?.forward);
  const [missPromptTurn, setMissPromptTurn] = useState<string | null>(null);
  const missPromptOpen = Boolean(confirmCameraMisses && missPromptTurn && missPromptTurn === turnKey && !readOnly);
  useEffect(() => {
    if (!confirmCameraMisses || missPromptTurn !== turnKey) setMissPromptTurn(null);
  }, [confirmCameraMisses, missPromptTurn, turnKey]);
  const confirmReview = () => {
    if (!editing || editIndex < 0) return;
    setReviewed(previous => ({
      visitId,
      versions: [...new Set([...(previous && previous.visitId === visitId ? previous.versions : []), editing.expected])],
    }));
    setEditing(null);
  };
  const acceptEdit = (dart: DartThrow, imageTip?: [number, number], imageId?: string) => {
    if (!editing || editIndex < 0) return;
    if (visitId && editingDart?.id && canCorrect) onCorrectDart?.(visitId, editingDart.id, dart, imageTip, imageId);
    else onSetSlot?.(editIndex, editing.expected, dart);
    setEditing(null);
  };
  const deleteEdit = editIndex >= 0 && editingDart && !editingDart.unfilled && !readOnly && (onSetSlot || onDeleteDart && visitId && editingDart.id) ? () => {
    if (onDeleteDart && visitId && editingDart.id && !navigation?.forward) onDeleteDart(visitId,editingDart.id,editing!.expected);
    else onSetSlot?.(editIndex,editing!.expected,null);
    setEditing(null);
  } : undefined;
  const visitTotalVisible = textOf(visitTotal) !== '';
  const footerVisible = visitTotalVisible || !hideActions;
  const [remaining, setRemaining] = useState<number | null>(null);
  const advanceMs = useAdvanceSeconds() * 1000;
  const submit = useRef(onSubmit);
  submit.current = onSubmit;
  const runningKey = autoAdvance && dartsPerVisit === 3 && darts.length === 3 && !readOnly && !hideActions &&
    !submitPending && !doubleTapGuard && editIndex < 0 && !open && !confirmCameraMisses && !awaitingClear &&
    darts.every(dart => !dart.unfilled) && turnKey;
  const activeClock = useRef(runningKey);
  activeClock.current = runningKey;
  useEffect(() => {
    if (!runningKey) { setRemaining(null); return; }
    const deadline = performance.now() + advanceMs;
    setRemaining(advanceMs);
    const update = () => {
      const left = Math.max(0, deadline - performance.now());
      setRemaining(left);
      if (left > 0) return;
      window.clearInterval(timer);
      if (activeClock.current === runningKey) {
        setDoubleTapGuard(true);
        submit.current();
      }
    };
    const timer = window.setInterval(update, 50);
    return () => window.clearInterval(timer);
  }, [advanceMs, runningKey]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const grid = root.querySelector<HTMLElement>('[data-visit-slots]')!;
    const labels = Array.from(root.querySelectorAll<HTMLElement>('.visit-input__label'));
    const footer = root.querySelector<HTMLElement>('[data-testid="visit-footer"]');
    let disposed = false;
    let fitFrame = 0;
    const fit = () => {
      if (disposed) return;
      // The root keeps the allocated card height even when its children need to scroll.
      // Probe the same labels at each width; wrapped mode text can change the winning layout.
      const width = root.clientWidth;
      const gap = Number.parseFloat(getComputedStyle(root).gap);
      const itemGap = Number.parseFloat(getComputedStyle(grid).gap);
      const height = root.clientHeight - (footer ? footer.offsetHeight + gap : 0);
      root.style.setProperty('--visit-slot-height', 'auto');
      const measure = (direction: 'row' | 'column') => {
        root.dataset.visitDirection = direction;
        const labelHeight = Math.max(0, ...labels.map(label => Number.parseFloat(getComputedStyle(label).height)));
        const column = direction === 'column';
        const cellWidth = column ? width : (width - itemGap * (dartsPerVisit - 1)) / dartsPerVisit;
        const cellHeight = column ? (height - itemGap * (dartsPerVisit - 1)) / dartsPerVisit : height;
        return { labelHeight, size: Math.max(0, Math.min(cellWidth, cellHeight - labelHeight - gap)) };
      };
      const row = measure('row');
      const column = measure('column');
      const useColumn = column.size > row.size + 1;
      root.dataset.visitDirection = useColumn ? 'column' : 'row';
      root.style.setProperty('--visit-slot-height', `${(useColumn ? column : row).labelHeight}px`);
    };
    fit();
    const observer = new ResizeObserver(() => {
      // The fit temporarily changes the grid direction to compare both placements. Keep
      // those writes outside the observer notification, including when a container query flips.
      cancelAnimationFrame(fitFrame);
      fitFrame = requestAnimationFrame(fit);
    });
    observer.observe(root);
    if (footer) observer.observe(footer);
    void document.fonts.ready.then(fit);
    document.fonts.addEventListener('loadingdone', fit);
    return () => {
      disposed = true;
      cancelAnimationFrame(fitFrame);
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', fit);
    };
  });

  return (
    <Stack
      ref={rootRef}
      className="visit-input"
      gap="var(--visit-dart-gap)"
      h="100%"
      align="stretch"
      style={{ '--visit-count': dartsPerVisit } as CSSProperties}
    >
      <Box className="visit-input__darts" data-visit-slots>
        {Array.from({ length: dartsPerVisit }, (_, index) => {
          const recorded = darts[index];
          const dart = recorded?.unfilled ? undefined : recorded;
          const afterEnd = dart && countedDarts !== undefined && index >= countedDarts;
          const slot = afterEnd ? { text: `${dart.score.label} · nicht gewertet`, tone: 'muted' as const }
            : recorded?.unfilled ? undefined : filled[index];
          const correct = Boolean(onCorrectDart && dart?.id && visitId && !navigation?.forward);
          const editTarget = !readOnly && (correct || (onSetSlot && (!dart || navigation?.forward)));
          const expected = dartSlotVersion(recorded);
          const acknowledged = reviewed?.visitId === visitId && reviewed?.versions.includes(expected);
          const nearWire = dart?.detection && !dart.corrected && !dart.tipConfirmed && !acknowledged
            && distanceToWireMm(dart.x, dart.y) <= WIRE_REVIEW_MM;
          const canReview = canReviewCameraDarts && Boolean(dart?.id && dart.detection);
          const editLabel = dart ? `Wurf ${index + 1} korrigieren: ${dart.score.label}` : `Dart ${index + 1} eintragen`;
          return (
            <Box key={index} className="visit-input__dart">
              <Box className="visit-input__label">
                <Paper
                  data-visit-slot
                  component={editTarget ? 'button' : 'div'}
                  type={editTarget ? 'button' : undefined}
                  aria-haspopup={editTarget ? 'dialog' : undefined}
                  aria-label={editTarget ? editLabel + (nearWire ? ' – Treffer prüfen' : '') : undefined}
                  title={editTarget ? editLabel : undefined}
                  onClick={editTarget ? () => setEditing({ key: turnKey, index, expected,
                    mode: correct && dart?.detection ? 'photo' : 'score' }) : undefined}
                  py={5}
                  px="xs"
                  radius="sm"
                  ta="center"
                  ff="monospace"
                  // Keep semantic decoration on the score, separate from its evidence.
                  data-slot-tone={toneOf(slot) ?? 'default'}
                  bg={slot === undefined ? 'var(--dartbrain-surface-raised)' : undefined}
                  c={slot === undefined ? 'dimmed' : undefined}
                  fz="lg"
                  style={slot === undefined ? undefined : slotStyle(slot, { size: 'lg' })}
                >
                  <span className="visit-input__slot-number" aria-hidden="true">Dart {index + 1}</span>
                  <span data-dart-value>{slot === undefined ? '—' : textOf(slot)}</span>
                  <DartIcon className="visit-input__dart-icon" filled={!!dart} />
                </Paper>
                {!readOnly && onCorrectDart && !navigation?.forward && (canReview ? (
                  <Button className="visit-input__review" size="compact-xs" variant={nearWire ? 'light' : 'default'}
                    aria-label={`Wurf ${index + 1} prüfen`} aria-haspopup="dialog"
                    onClick={() => setEditing({ key: turnKey, index, expected, mode: 'review' })}>
                    {nearWire ? 'Treffer prüfen' : 'Wurf prüfen'}
                  </Button>
                ) : <div className="visit-input__review" aria-hidden="true" />)}
              </Box>
              <Box className="visit-input__evidence-space" data-testid="visit-evidence-space">
                <DartEvidence
                  image={savedImages[darts[index]?.id ?? ''] ?? evidence?.[index]}
                  dart={darts[index]}
                  index={index}
                  unavailable={evidence === null || Boolean(darts[index])}
                  onOpen={(image) => setOpen({ image, dart: darts[index] })}
                />
              </Box>
            </Box>
          );
        })}
      </Box>

      {footerVisible && (
        <Stack className="visit-input__footer" gap="sm" data-testid="visit-footer">
          {visitTotalVisible && <div className="visit-input__summary" data-wide={!!averages}>
            <div><Text {...modeTextProps(visitTotal, { tone: 'accent', weight: 'bold' })}
              fz="var(--visit-summary-value-size, 1rem)" data-testid="visit-total">{textOf(visitTotal)}</Text><span>Score</span></div>
            {averages && ([['Ø Dart', averages.dart], ['Ø 3 Darts', averages.three], ['Best', averages.best]] as const).map(([label, value]) => (
              <div key={label}><Text fw={700}>{value === null ? '—' : averageFormat.format(value)}</Text><span>{label}</span></div>
            ))}
          </div>}

          {!hideActions && (
            <Group grow gap="xs" wrap="nowrap">
                <Button variant="default" aria-label="Zurück" onClick={navigation ? navigation.back : onUndoDart}
                  disabled={navigation ? !navigation.back : darts.length === 0 || (readOnly ?? false)}>← Zurück</Button>
              <Button
                className="visit-input__next"
                aria-label={confirmCameraMisses ? 'Fehlwürfe prüfen' : 'Weiter'}
                aria-haspopup={confirmCameraMisses ? 'dialog' : undefined}
                data-countdown={!!runningKey && remaining !== null}
                style={{ '--advance-progress': `${remaining === null ? 0 : Math.max(0, 1 - remaining / advanceMs) * 100}%` } as CSSProperties}
                  disabled={!navigation?.forward && Boolean(readOnly || submitPending || doubleTapGuard || (awaitingClear && darts.length === 0))}
                onPointerDown={() => { gesture.current = { turn: turnKey, review: Boolean(confirmCameraMisses) }; }}
                onKeyDown={(event) => {
                  if (event.key === ' ' || event.key === 'Enter') {
                    gesture.current = { turn: turnKey, review: Boolean(confirmCameraMisses) };
                  }
                }}
                onClick={(event) => {
                  // A camera takeout can arrive between touch-down and lift, or between two taps.
                  const pressedWith = gesture.current;
                  gesture.current = null;
                  if (pressedWith && (pressedWith.turn !== turnKey || pressedWith.review !== Boolean(confirmCameraMisses))) return;
                  if (navigation?.forward) navigation.forward();
                  else if (event.detail <= 1 && confirmCameraMisses) {
                    setMissPromptTurn(turnKey ?? null);
                  } else if (event.detail <= 1) {
                    setDoubleTapGuard(true);
                    onSubmit();
                  }
                }}
              >{confirmCameraMisses ? 'Fehlwürfe prüfen' : runningKey && remaining !== null ? `Weiter · ${Math.ceil(remaining / 1000)} s →` : 'Weiter →'}</Button>
            </Group>
          )}
        </Stack>
      )}
      <Modal opened={missPromptOpen} onClose={() => setMissPromptTurn(null)} title="Fehlwürfe prüfen" centered
        closeButtonProps={{ 'aria-label': 'Schließen' }}>
        <Stack>
          <Text size="sm">Die Scheibe wurde als leer erkannt. Prüfe, ob noch Treffer fehlen oder die übrigen Würfe Fehlwürfe waren.</Text>
          <Group justify="flex-end">
            <Button variant="default" data-autofocus onClick={() => setMissPromptTurn(null)}>Abbrechen</Button>
            <Button disabled={submitPending || doubleTapGuard} onClick={() => {
              setMissPromptTurn(null);
              setDoubleTapGuard(true);
              onSubmit();
            }}>Mit Fehlwürfen abschließen</Button>
          </Group>
        </Stack>
      </Modal>
      <Modal
        opened={editIndex >= 0}
        onClose={() => setEditing(null)}
        title={canCorrect ? `Wurf ${editIndex + 1} ${editing?.mode === 'review' ? 'prüfen' : 'korrigieren'}`
          : <DartScoreDialogTitle name={playerName} avatarId={playerAvatarId} dartNumber={editIndex + 1} />}
        closeButtonProps={{ 'aria-label': 'Schließen' }}
        centered
        size={editingPhoto ? 'md' : '36rem'}
        xOffset=".75rem"
        yOffset=".75rem"
        classNames={dartScoreDialogClassNames}
      >
        {editIndex >= 0 && editing && (editingPhoto && editingDart?.id ? (
          <Stack>
            <DartReview key={editingDart.id} dartId={editingDart.id} dart={editingDart} preview={editing.mode === 'review'}
              evidence={evidence?.[editIndex]} evidenceTip={evidenceTips?.[editIndex]}
              onBoard={() => setEditing({ ...editing, mode: 'board' })} onAccept={acceptEdit} />
            {editing.mode === 'review' ? (
              <Stack gap="xs">
                <Button size="md" onClick={confirmReview}>Bestätigen</Button>
                <Button size="md" variant="default" onClick={() => setEditing({ ...editing, mode: 'photo' })}>Korrigieren</Button>
                {deleteEdit && <Button size="md" color="red" variant="outline" onClick={deleteEdit}>Doppelzählung löschen</Button>}
              </Stack>
            ) : <>
              <Button variant="light" onClick={() => setEditing({ ...editing, mode: 'points' })}>Punkte eingeben</Button>
              {deleteEdit && <Button color="red" variant="outline" onClick={deleteEdit}>Wurf löschen</Button>}
              <Button variant="default" onClick={() => setEditing(null)}>Abbrechen</Button>
            </>}
          </Stack>
        ) : (
          <DartScorePicker key={editIndex} dart={editingDart}
            initialView={editing.mode === 'board' || editing.mode === 'points' ? editing.mode : undefined}
            onAccept={acceptEdit} onDelete={deleteEdit} onCancel={() => setEditing(null)} />
        ))}
      </Modal>
      <Modal opened={open !== null} onClose={() => setOpen(null)} title="Dart evidence" centered size="auto">
        {open && <Stack gap="xs">
          <img src={open.image} alt="Kameraausschnitt des Treffers" style={{
            display: 'block', maxWidth: '90vw', maxHeight: open.dart?.detection ? '65dvh' : '80dvh', objectFit: 'contain',
          }} />
          {open.dart?.detection && <DartRecognitionDetails recognition={open.dart.detection.recognition}
            confidence={open.dart.detection.winningConfidence} />}
          {open.dart && <Text ta="center" size="sm" c="dimmed" data-testid="dart-origin">{dartOrigin(open.dart)}</Text>}
        </Stack>}
      </Modal>
    </Stack>
  );
}
