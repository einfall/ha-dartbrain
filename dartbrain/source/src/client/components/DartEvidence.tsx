import { UnstyledButton } from '@mantine/core';
import type { DartThrow } from '../../shared/types';
import { dartOrigin } from './dartOrigin';
import './dartEvidence.css';

interface DartEvidenceProps {
  image?: string;
  /** The dart this slot shows evidence for, once one has been thrown. */
  dart?: DartThrow;
  index: number;
  unavailable: boolean;
  onOpen: (image: string) => void;
}

export function DartEvidence({ image, dart, index, unavailable, onOpen }: DartEvidenceProps) {
  return (
    <div
      className="dart-evidence"
      title={dart ? dartOrigin(dart) : undefined}
      data-testid="dart-evidence"
    >
      {image ? (
        <UnstyledButton
          className="dart-evidence__open"
          onClick={() => onOpen(image)}
          aria-label={`Dart ${index + 1} evidence`}
        >
          <img src={image} alt="" />
        </UnstyledButton>
      ) : unavailable && (
        <div className="dart-evidence__empty" role="img" aria-label={`Dart ${index + 1} evidence unavailable`}>
          <span className="dart-evidence__label">Kein Trefferbild</span>
        </div>
      )}
    </div>
  );
}
