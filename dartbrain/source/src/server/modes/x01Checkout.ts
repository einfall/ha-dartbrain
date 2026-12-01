import { parseLabel } from '../../shared/scoring';

const sectors = Array.from({ length: 20 }, (_, i) => 20 - i);
const singles = sectors.map(n => parseLabel(`S${n}`));
const trebles = sectors.map(n => parseLabel(`T${n}`));
// When routes otherwise cost the same, favour familiar finishing doubles.
const doubles = [20, 16, 18, 12, 10, 8, 4, 6, 14, 2, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1]
  .map(n => parseLabel(`D${n}`));
const outerBull = parseLabel('SB');
const bull = parseLabel('DB');
const allTargets = [...singles, ...trebles, ...doubles, outerBull, bull];
const doubleTargets = [...doubles, bull];
const straightFinishes = [...singles, ...doubles, ...trebles, outerBull, bull];

interface Route {
  fields: readonly string[];
  difficulty: number;
  finishRank: number;
}

const cache = new Map<string, Route | null>();

/** Best legal finish of this exact length. Only the first dart can owe double-in. */
function exactRoute(points: number, darts: number, doubleIn: boolean, doubleOut: boolean): Route | null {
  if (points < darts || points > (darts - 1) * 60 + (doubleOut ? 50 : 60)) return null;
  const key = `${points}/${darts}/${doubleIn}/${doubleOut}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  let best: Route | null = null;
  if (darts === 1) {
    const finals = doubleIn || doubleOut ? doubleTargets : straightFinishes;
    const rank = finals.findIndex(target => target.points === points);
    if (rank >= 0) {
      const final = finals[rank];
      // On equal-length routes, avoid a bull finish when an ordinary double costs one more narrow setup.
      best = { fields: [final.label], difficulty: Number(final.base === 25), finishRank: rank };
    }
  } else {
    for (const target of doubleIn ? doubleTargets : allTargets) {
      const tail = exactRoute(points - target.points, darts - 1, false, doubleOut);
      if (!tail) continue;
      const difficulty = tail.difficulty + Number(target.mult !== 1 || target.base === 25);
      if (!best || difficulty < best.difficulty
          || (difficulty === best.difficulty && tail.finishRank < best.finishRank)) {
        best = { fields: [target.label, ...tail.fields], difficulty, finishRank: tail.finishRank };
      }
    }
  }
  cache.set(key, best);
  return best;
}

/** The shortest finish within the darts still in hand. A bogey number has no route. */
export function checkoutRoute(points: number, dartsLeft: number, doubleIn: boolean, doubleOut: boolean): readonly string[] | undefined {
  if (!Number.isInteger(points) || !Number.isInteger(dartsLeft) || dartsLeft < 1 || dartsLeft > 3) return undefined;
  for (let darts = 1; darts <= dartsLeft; darts++) {
    const route = exactRoute(points, darts, doubleIn, doubleOut);
    if (route) return route.fields;
  }
  return undefined;
}
