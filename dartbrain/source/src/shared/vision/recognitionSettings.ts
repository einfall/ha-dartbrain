/** Two matching frames reject short-lived extra tips without changing confidence thresholds. */
export const DEFAULT_CONFIRMATION_FRAMES = 2;

/** Local storage and paired cameras may still send settings from an older app version. */
export function normalizeConfirmationFrames(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 3
    ? value : DEFAULT_CONFIRMATION_FRAMES;
}
