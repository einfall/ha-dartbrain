import type { DartThrow } from './types';

export type DartSlotTarget = (
  | { kind: 'current'; turn: string }
  | { kind: 'history'; matchId: string; leg: number; visit: number }
) & { slot: number; expected: string };

export function dartSlotVersion(dart: DartThrow | undefined): string {
  return dart ? `${dart.id ?? ''}/${dart.x}/${dart.y}/${dart.score.label}` : '';
}
