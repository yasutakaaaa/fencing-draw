import type { Tournament } from '../types';

/** 進行中のフェーズの消化試合数。フェーズ開始前と終了後は null。 */
export function phaseProgress(tournament: Tournament): { label: string; done: number; total: number } | null {
  const config = tournament.phases[tournament.activePhaseIdx];
  const runtime = config && tournament.phaseRuntimes.find(item => item.phaseId === config.id);
  if (!runtime) return null;
  if (runtime.type === 'pool') {
    const bouts = runtime.pools.flatMap(pool => {
      const withdrawn = pool.withdrawnFencerIds ?? [];
      return pool.bouts.filter(bout => !withdrawn.includes(bout.fencerAId) && !withdrawn.includes(bout.fencerBId));
    });
    return { label: 'プール戦', done: bouts.filter(bout => bout.winner !== null).length, total: bouts.length };
  }
  const matches = runtime.deMatches.filter(match => !match.isBye);
  return { label: 'トーナメント', done: matches.filter(match => match.winner !== null).length, total: matches.length };
}
