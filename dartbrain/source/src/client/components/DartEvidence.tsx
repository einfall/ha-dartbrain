import { AspectRatio, Box, Text, UnstyledButton } from '@mantine/core';
import type { DartThrow } from '../../shared/types';
import { dartOrigin } from './dartOrigin';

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
    <AspectRatio
      ratio={1}
      bg="var(--dartbrain-surface-raised)"
      w="100%"
      title={dart ? dartOrigin(dart) : undefined}
      data-testid="dart-evidence"
      style={{
        borderRadius: 'var(--mantine-radius-sm)',
        maxWidth: '100cqh',
        overflow: 'hidden',
      }}
    >
      {image ? (
        <UnstyledButton
          onClick={() => onOpen(image)}
          aria-label={`Dart ${index + 1} evidence`}
          style={{ cursor: 'zoom-in', display: 'block' }}
        >
          <img src={image} alt="" style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
        </UnstyledButton>
      ) : (
        <Box
          role={unavailable ? 'img' : undefined}
          aria-label={unavailable ? `Dart ${index + 1} evidence unavailable` : undefined}
          c="dimmed"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          {unavailable && <Text size="xs" c="var(--dartbrain-tone-default-fg)" ta="center" px={4}>Kein Trefferbild</Text>}
        </Box>
      )}
    </AspectRatio>
  );
}
