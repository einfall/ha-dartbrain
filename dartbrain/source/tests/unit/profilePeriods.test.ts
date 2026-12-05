import { expect, it } from 'vitest';
import { profilePeriods, type ProfilePeriod } from '../../src/shared/profilePeriods';

const day = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 5);

it('keeps archive order and separates adjoining 30-day periods', () => {
  const present = { finishedAt: now };
  const cutoff = { finishedAt: now - 30 * day };
  const recentPartial = { finishedAt: now - day, completed: false as const };
  const lastBeforeCutoff = { finishedAt: cutoff.finishedAt - 1 };
  const previousCutoff = { finishedAt: now - 60 * day };
  const matches = [
    { finishedAt: now + 1 },
    present, recentPartial, cutoff, lastBeforeCutoff, previousCutoff,
    { finishedAt: previousCutoff.finishedAt - 1 },
  ];

  expect(profilePeriods(matches, 'all', now)).toEqual({ current: matches, previous: [] });
  expect(profilePeriods(matches, '30', now)).toEqual({
    current: [present, recentPartial, cutoff],
    previous: [lastBeforeCutoff, previousCutoff],
  });
});

it('finds the latest completed match even if unsorted and the completed marker is absent', () => {
  const latest = { finishedAt: now - 2 * day };
  const matches = [
    { finishedAt: now - 3 * day },
    { finishedAt: now - day, completed: false as const },
    latest,
    { finishedAt: now - 70 * day },
  ];

  expect(profilePeriods(matches, 'last', now)).toEqual({ current: [latest], previous: [] });
  expect(profilePeriods([{ finishedAt: now, completed: false }], 'last', now)).toEqual({ current: [], previous: [] });
});

it('returns empty periods for profiles without matches', () => {
  const periods: ProfilePeriod[] = ['all', '30', 'last'];
  for (const period of periods) {
    expect(profilePeriods([], period, now)).toEqual({ current: [], previous: [] });
  }
});
