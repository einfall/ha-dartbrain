import type { MatchState } from '../../shared/types';
import type { Standings } from '../../shared/matchFormat';
import './playerLegProgress.css';

function WinMeter({ unit, won, target }: { unit: 'Legs' | 'Sätze'; won: number; target: number }) {
  const targetUnit = target === 1 ? (unit === 'Legs' ? 'Leg' : 'Satz') : unit;
  return (
    <span className="leg-progress__meter" data-unit={unit} role="meter" aria-label={`Gewonnene ${unit}`}
      aria-valuemin={0} aria-valuemax={target} aria-valuenow={won} aria-valuetext={`${won} von ${target} ${targetUnit}`}>
      {unit}
      <span className="leg-progress__dots" aria-hidden="true">
        {Array.from({ length: target }, (_, index) => (
          <span key={index} className="leg-progress__dot" data-won={index < won} />
        ))}
      </span>
    </span>
  );
}

export function PlayerLegProgress({ match, standings, playerId }: {
  match: MatchState; standings: Standings; playerId: string;
}) {
  const { legsToWinSet, setsToWinMatch } = match.settings;
  const setWins = standings.setWins[playerId] ?? 0;
  // The current set resets on its winning dart. Keep the deciding set on the result
  // screen, and retain the current (possibly empty) set if the match was abandoned.
  const decidedBySets = match.winnerId !== null && standings.setWins[match.winnerId] >= setsToWinMatch;
  const legWins = decidedBySets ? standings.sets.at(-1)?.legWins : standings.legWins;
  return (
    <div className="leg-progress">
      <WinMeter unit="Legs" won={legWins?.[playerId] ?? 0} target={legsToWinSet} />
      <WinMeter unit="Sätze" won={setWins} target={setsToWinMatch} />
    </div>
  );
}
