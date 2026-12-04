import { BOARD_CENTER, BOARD_MAX, MM_TO_NORMALIZED, NORMALIZED_RADII, SECTOR_ORDER } from './boardGeometry';

const rings = [
  NORMALIZED_RADII.innerBull, NORMALIZED_RADII.outerBull,
  NORMALIZED_RADII.tripleInner, NORMALIZED_RADII.tripleOuter,
  NORMALIZED_RADII.doubleInner, NORMALIZED_RADII.doubleOuter,
];
const sectorAngle = 2 * Math.PI / SECTOR_ORDER.length;
export const WIRE_REVIEW_MM = 3;

/** Distance from a board coordinate to the nearest boundary between two scoring beds. */
export function distanceToWireMm(x: number, y: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return Infinity;
  const dx = (x - BOARD_CENTER) / BOARD_MAX;
  const dy = (y - BOARD_CENTER) / BOARD_MAX;
  const radius = Math.hypot(dx, dy);
  let distance = Math.min(...rings.map((ring) => Math.abs(radius - ring)));
  // Dividers stop at the bull and double rings. Outside these, a circular wire is always closer.
  if (radius >= NORMALIZED_RADII.outerBull && radius <= NORMALIZED_RADII.doubleOuter) {
    const angleFromWire = Math.atan2(dx, dy) - sectorAngle / 2;
    const offset = angleFromWire - Math.round(angleFromWire / sectorAngle) * sectorAngle;
    distance = Math.min(distance, radius * Math.abs(Math.sin(offset)));
  }
  return distance / MM_TO_NORMALIZED;
}
