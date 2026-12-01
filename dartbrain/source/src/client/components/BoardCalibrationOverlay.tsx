import type { Point2D } from '../../shared/vision/types';

export interface BoardCalibrationConfirmation {
  id: number;
  rings: Point2D[][];
}

export function BoardCalibrationOverlay({ confirmation }: { confirmation: BoardCalibrationConfirmation }) {
  return (
    <svg
      key={confirmation.id}
      className="board-calibration-overlay"
      data-testid="board-calibration-overlay"
      aria-hidden="true"
      viewBox="0 0 1 1"
      fill="none"
      stroke="#4ade80"
    >
      {confirmation.rings.map((ring, index) => (
        <polygon
          key={index}
          points={ring.map(point => point.join(',')).join(' ')}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          style={{ animationDelay: `${(confirmation.rings.length - 1 - index) * 55}ms` }}
        />
      ))}
    </svg>
  );
}
