import type { Pool, Fencer, FencerStats, DEMatch } from '../types';

export function calcPoolStats(pool: Pool, fencerIds: string[]): Map<string, Omit<FencerStats, 'globalRank' | 'advanced'>> {
  const withdrawn = pool.withdrawnFencerIds ?? [];
  const activeIds = fencerIds.filter(id => !withdrawn.includes(id));

  const stats = new Map<string, { victories: number; matches: number; touchesScored: number; touchesReceived: number }>();
  for (const id of activeIds) {
    stats.set(id, { victories: 0, matches: 0, touchesScored: 0, touchesReceived: 0 });
  }

  for (const bout of pool.bouts) {
    if (bout.winner === null || bout.scoreA === null || bout.scoreB === null) continue;
    // 棄権選手との対戦はノーカウント
    if (withdrawn.includes(bout.fencerAId) || withdrawn.includes(bout.fencerBId)) continue;
    const sA = stats.get(bout.fencerAId);
    const sB = stats.get(bout.fencerBId);
    if (!sA || !sB) continue;

    sA.matches++;
    sB.matches++;
    sA.touchesScored += bout.scoreA;
    sA.touchesReceived += bout.scoreB;
    sB.touchesScored += bout.scoreB;
    sB.touchesReceived += bout.scoreA;

    if (bout.winner === 'A') sA.victories++;
    else sB.victories++;
  }

  const result = new Map<string, Omit<FencerStats, 'globalRank' | 'advanced'>>();

  const ranked = activeIds
    .map(id => {
      const s = stats.get(id)!;
      const vm = s.matches > 0 ? s.victories / s.matches : 0;
      const indicator = s.touchesScored - s.touchesReceived;
      return { fencerId: id, ...s, vm, indicator, poolRank: 0, withdrawn: false };
    })
    .sort((a, b) => {
      if (b.vm !== a.vm) return b.vm - a.vm;
      if (b.indicator !== a.indicator) return b.indicator - a.indicator;
      return b.touchesScored - a.touchesScored;
    });

  ranked.forEach((s, i) => {
    result.set(s.fencerId, { ...s, poolRank: i + 1 });
  });

  // 棄権選手は最下位に追加
  withdrawn.forEach((id, i) => {
    result.set(id, {
      fencerId: id,
      victories: 0, matches: 0, vm: 0,
      touchesScored: 0, touchesReceived: 0, indicator: 0,
      poolRank: ranked.length + i + 1,
      withdrawn: true,
    });
  });

  return result;
}

export function calcGlobalStats(pools: Pool[], fencers: Fencer[]): FencerStats[] {
  void fencers; // API互換のため保持（将来、同順位のシード処理で使用予定）
  const allStats: Array<Omit<FencerStats, 'globalRank' | 'advanced'>> = [];

  for (const pool of pools) {
    const poolStatMap = calcPoolStats(pool, pool.fencerIds);
    for (const [, stat] of poolStatMap) {
      allStats.push(stat);
    }
  }

  const active   = allStats.filter(s => !s.withdrawn);
  const inactive = allStats.filter(s => s.withdrawn);

  const sorted = [...active].sort((a, b) => {
    if (b.vm !== a.vm) return b.vm - a.vm;
    if (b.indicator !== a.indicator) return b.indicator - a.indicator;
    return b.touchesScored - a.touchesScored;
  });

  const result: FencerStats[] = [
    ...sorted.map((s, i) => ({ ...s, globalRank: i + 1, advanced: false })),
    ...inactive.map((s, i) => ({ ...s, globalRank: sorted.length + i + 1, advanced: false })),
  ];

  return result;
}

export function applyAdvancement(
  globalStats: FencerStats[],
  advancementType: 'percent' | 'count',
  advancementValue: number,
  totalFencers: number
): FencerStats[] {
  const count =
    advancementType === 'percent'
      ? Math.round((advancementValue / 100) * totalFencers)
      : advancementValue;

  return globalStats.map(s => ({
    ...s,
    advanced: !s.withdrawn && s.globalRank <= count,
  }));
}

// DE結果に基づく最終順位計算
export function calcFinalRankings(
  deMatches: DEMatch[],
  poolGlobalStats: FencerStats[],
  hasThirdPlace: boolean,
): Array<{ fencerId: string; finalRank: number; withdrawn?: boolean }> {
  const mainMatches = deMatches.filter(m => !m.isBye && !m.isThirdPlace && m.classificationLevel === undefined);
  const thirdPlaceMatch = deMatches.find(m => m.isThirdPlace);

  if (mainMatches.length === 0) return [];

  const maxRound = mainMatches.reduce((mx, m) => Math.max(mx, m.round), 0);
  const finalMatch = mainMatches.find(m => m.round === maxRound);
  const results: Array<{ fencerId: string; finalRank: number; withdrawn?: boolean }> = [];
  const ranked = new Set<string>();
  const addResult = (fencerId: string | null, finalRank: number) => {
    if (!fencerId || ranked.has(fencerId)) return;
    results.push({ fencerId, finalRank });
    ranked.add(fencerId);
  };

  // 1位: 決勝勝者, 2位: 決勝敗者
  if (finalMatch?.winner) {
    const winnerId = finalMatch.winner === 'A' ? finalMatch.fencerAId : finalMatch.fencerBId;
    const loserId  = finalMatch.winner === 'A' ? finalMatch.fencerBId : finalMatch.fencerAId;
    addResult(winnerId, 1);
    addResult(loserId, 2);
  }

  // 3位/4位: 3位決定戦あり
  if (hasThirdPlace && thirdPlaceMatch?.winner) {
    const w = thirdPlaceMatch.winner === 'A' ? thirdPlaceMatch.fencerAId : thirdPlaceMatch.fencerBId;
    const l = thirdPlaceMatch.winner === 'A' ? thirdPlaceMatch.fencerBId : thirdPlaceMatch.fencerAId;
    addResult(w, 3);
    addResult(l, 4);
  } else if ((!hasThirdPlace || !thirdPlaceMatch) && maxRound >= 2) {
    // 3位決定戦なし、または3名DE: 準決勝敗者を3位とする
    const sfLosers = mainMatches
      .filter(m => m.round === maxRound - 1 && m.winner !== null)
      .map(m => (m.winner === 'A' ? m.fencerBId : m.fencerAId))
      .filter((id): id is string => id !== null);
    _sortByPoolRank(sfLosers, poolGlobalStats).forEach(id => addResult(id, 3));
  }

  // 順位決定戦の最終試合は、勝者・敗者を指定順位へ直接割り当てる。
  deMatches
    .filter(match =>
      match.classificationLevel !== undefined &&
      match.placementStart !== undefined && match.placementEnd === match.placementStart + 1 &&
      match.winner !== null
    )
    .sort((a, b) => (a.placementStart ?? 0) - (b.placementStart ?? 0))
    .forEach(match => {
      const winnerId = match.winner === 'A' ? match.fencerAId : match.fencerBId;
      const loserId = match.winner === 'A' ? match.fencerBId : match.fencerAId;
      addResult(winnerId, match.placementStart!);
      addResult(loserId, match.placementEnd!);
    });

  // 順位決定戦を行わなかった同一ラウンド敗者はプール総合順位で並べる。
  for (let round = maxRound - 2; round >= 1; round--) {
    const losers = mainMatches
      .filter(m => m.round === round && m.winner !== null)
      .map(m => (m.winner === 'A' ? m.fencerBId : m.fencerAId))
      .filter((id): id is string => id !== null);
    if (losers.length === 0) continue;
    const firstRank = Math.pow(2, maxRound - round) + 1;
    const lastRank = firstRank + losers.length - 1;
    const occupiedRanks = new Set(results
      .filter(result => result.finalRank >= firstRank && result.finalRank <= lastRank)
      .map(result => result.finalRank));
    const availableRanks = Array.from(
      { length: losers.length },
      (_, index) => firstRank + index,
    ).filter(rank => !occupiedRanks.has(rank));
    _sortByPoolRank(losers.filter(id => !ranked.has(id)), poolGlobalStats)
      .forEach((id, index) => addResult(id, availableRanks[index]));
  }

  // 棄権選手は最下位
  let nextRank = Math.max(0, ...results.map(result => result.finalRank)) + 1;
  poolGlobalStats
    .filter(s => s.withdrawn && !ranked.has(s.fencerId))
    .sort((a, b) => a.globalRank - b.globalRank)
    .forEach(s => results.push({ fencerId: s.fencerId, finalRank: nextRank++, withdrawn: true }));

  return results;
}

export function calcOverallRankings(
  deMatches: DEMatch[],
  poolGlobalStats: FencerStats[],
  hasThirdPlace: boolean,
): Array<{ fencerId: string; finalRank: number; withdrawn?: boolean }> {
  const deResults = calcFinalRankings(deMatches, poolGlobalStats, hasThirdPlace);
  const ranked = new Set(deResults.map(result => result.fencerId));
  let nextRank = Math.max(0, ...deResults.map(result => result.finalRank)) + 1;
  const poolOnlyResults = poolGlobalStats
    .filter(stat => !ranked.has(stat.fencerId))
    .sort((a, b) => a.globalRank - b.globalRank)
    .map(stat => ({ fencerId: stat.fencerId, finalRank: nextRank++, withdrawn: stat.withdrawn }));
  return [...deResults, ...poolOnlyResults];
}

function _sortByPoolRank(fencerIds: string[], stats: FencerStats[]): string[] {
  return [...fencerIds].sort((a, b) => {
    const sA = stats.find(s => s.fencerId === a);
    const sB = stats.find(s => s.fencerId === b);
    if (!sA || !sB) return 0;
    if (sB.vm !== sA.vm) return sB.vm - sA.vm;
    if (sB.indicator !== sA.indicator) return sB.indicator - sA.indicator;
    return sB.touchesScored - sA.touchesScored;
  });
}

// 棄権者が絡む試合は行わないため、残りの試合がすべて決着していれば完了とみなす。
export function isPoolComplete(pool: Pool): boolean {
  const withdrawn = new Set(pool.withdrawnFencerIds ?? []);
  return pool.bouts.every(bout =>
    bout.winner !== null || withdrawn.has(bout.fencerAId) || withdrawn.has(bout.fencerBId)
  );
}

// 通過率の母数。欠席者や前フェーズの敗退者を含めないよう、実際のプール所属人数で数える。
export function countPoolEntrants(pools: Pool[]): number {
  return pools.reduce((sum, pool) => sum + pool.fencerIds.length, 0);
}

// FIE 推奨試合順序（プールサイズ別）
const FIE_BOUT_ORDER: Record<number, [number, number][]> = {
  2: [[1,2]],
  3: [[1,2],[2,3],[1,3]],
  4: [[1,4],[2,3],[1,3],[2,4],[3,4],[1,2]],
  5: [[1,2],[3,4],[5,1],[2,3],[5,4],[1,3],[2,5],[4,1],[3,5],[4,2]],
  6: [[1,2],[4,5],[2,3],[5,6],[3,1],[6,4],[2,5],[1,4],[5,3],[1,6],[4,2],[3,6],[5,1],[3,4],[6,2]],
  7: [[1,4],[2,5],[3,6],[7,1],[5,4],[2,3],[6,7],[5,1],[4,3],[6,2],[5,7],[3,1],[4,6],[7,2],[3,5],[1,6],[2,4],[7,3],[6,5],[1,2],[4,7]],
  8: [[2,3],[1,5],[7,4],[6,8],[1,2],[3,4],[5,6],[8,7],[4,1],[5,2],[8,3],[6,7],[4,2],[8,1],[7,5],[3,6],[2,8],[5,4],[6,1],[3,7],[4,8],[2,6],[3,5],[1,7],[4,6],[8,5],[7,2],[1,3]],
};

// 規則に表が無い人数は、総当たりのサークル方式で全対戦を1回ずつ並べる。
function roundRobinOrder(size: number): [number, number][] {
  const slots: (number | null)[] = Array.from({ length: size }, (_, index) => index + 1);
  if (size % 2 === 1) slots.push(null);
  const order: [number, number][] = [];
  for (let round = 0; round < slots.length - 1; round++) {
    for (let index = 0; index < slots.length / 2; index++) {
      const a = slots[index];
      const b = slots[slots.length - 1 - index];
      if (a !== null && b !== null) order.push([a, b]);
    }
    slots.splice(1, 0, slots.pop()!);
  }
  return order;
}

export function getBoutOrder(poolSize: number): [number, number][] {
  if (poolSize < 2) return [];
  return FIE_BOUT_ORDER[poolSize] ?? roundRobinOrder(poolSize);
}
