import { describe, expect, it } from 'vitest';
import { BOARD_CENTER, BOARD_MAX, MM_TO_NORMALIZED } from '../../src/shared/boardGeometry';
import { distanceToWireMm } from '../../src/shared/wireDistance';

function at(radius: number, degrees = 0) {
  const angle = degrees * Math.PI / 180;
  const scale = radius * MM_TO_NORMALIZED * BOARD_MAX;
  return distanceToWireMm(BOARD_CENTER + Math.sin(angle) * scale, BOARD_CENTER + Math.cos(angle) * scale);
}

describe('distance to the closest scoring wire', () => {
  it('measures both sides of each bull, triple and double wire and ignores the decorative perimeter', () => {
    for (const radius of [6.5, 16, 97, 107, 160, 170]) {
      expect(at(radius - 0.4)).toBeCloseTo(0.4);
      expect(at(radius + 0.8)).toBeCloseTo(0.8);
    }
    expect(at(225)).toBeCloseTo(55);
  });
  it('limits the sector dividers to the scoring annulus', () => {
    for (const degrees of [9, -9, 27, -99, 171]) expect(at(70, degrees)).toBeCloseTo(0);
    expect(at(70, 8)).toBeCloseTo(70 * Math.sin(Math.PI / 180));
    expect(at(0, 9)).toBeCloseTo(6.5);
    expect(at(12, 9)).toBeCloseTo(4);
    expect(at(174, 9)).toBeCloseTo(4);
  });
});
