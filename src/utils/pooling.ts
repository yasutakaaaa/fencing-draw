import type { Fencer, Pool, Bout } from '../types';

function generateId() {
  return Math.random().toString(36).slice(2, 10);
}

export function assignPools(fencers: Fencer[], maxPoolSize: number): Pool[] {
  const n = fencers.length;
  if (n === 0) return [];

  const numPools = Math.ceil(n / maxPoolSize);
  const base = Math.floor(n / numPools);
  const extra = n % numPools;

  // Group by club
  const byClub = new Map<string, Fencer[]>();
  for (const f of fencers) {
    const club = f.club || '未所属';
    if (!byClub.has(club)) byClub.set(club, []);
    byClub.get(club)!.push(f);
  }

  // Sort clubs by size descending for snake distribution
  const clubGroups = [...byClub.values()].sort((a, b) => b.length - a.length);

  // Create empty pools
  const pools: Pool[] = Array.from({ length: numPools }, (_, i) => ({
    id: generateId(),
    index: i,
    fencerIds: [],
    bouts: [],
  }));

  // Snake distribution: assign fencer from each club group to pools in snake order
  const snakeOrder: number[] = [];
  for (let i = 0; i < numPools; i++) snakeOrder.push(i);
  for (let i = numPools - 1; i >= 0; i--) snakeOrder.push(i);

  const flatFencers: Fencer[] = [];
  for (const group of clubGroups) {
    for (const f of group) flatFencers.push(f);
  }

  // Assign fencers using snake pattern
  let snakeIdx = 0;
  for (const fencer of flatFencers) {
    const poolIdx = snakeOrder[snakeIdx % snakeOrder.length];
    const pool = pools[poolIdx];
    // Check pool capacity
    const capacity = poolIdx < extra ? base + 1 : base;
    if (pool.fencerIds.length < capacity) {
      pool.fencerIds.push(fencer.id);
      snakeIdx++;
    } else {
      // Try next slot
      let placed = false;
      for (let attempt = 1; attempt < numPools * 2; attempt++) {
        const tryIdx = snakeOrder[(snakeIdx + attempt) % snakeOrder.length];
        const tryPool = pools[tryIdx];
        const tryCap = tryIdx < extra ? base + 1 : base;
        if (tryPool.fencerIds.length < tryCap) {
          tryPool.fencerIds.push(fencer.id);
          placed = true;
          break;
        }
      }
      if (!placed) {
        // fallback: just put in first non-full pool
        for (const p of pools) {
          const cap = p.index < extra ? base + 1 : base;
          if (p.fencerIds.length < cap) {
            p.fencerIds.push(fencer.id);
            break;
          }
        }
      }
      snakeIdx++;
    }
  }

  // Generate round-robin bouts for each pool
  for (const pool of pools) {
    pool.bouts = generateBouts(pool.fencerIds);
  }

  return pools;
}

/** 欠席者を除いた、組み合わせ対象の選手。 */
export function presentFencers(fencers: Fencer[]): Fencer[] {
  return fencers.filter(fencer => !fencer.absent);
}

/** シード順（1が最上位）。シードなしは登録順のまま後ろに並べる。 */
export function sortBySeed(fencers: Fencer[]): Fencer[] {
  return [...fencers].sort((a, b) => (a.seed ?? Infinity) === (b.seed ?? Infinity)
    ? 0
    : (a.seed ?? Infinity) - (b.seed ?? Infinity));
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * シード選手を蛇行順で各プールへ分け、残りを同所属が重ならないように抽選する。
 * シードの配置は毎回同じで、シードなしの選手だけが抽選のたびに変わる。
 */
export function drawPools(fencers: Fencer[], maxPoolSize: number, random: () => number = Math.random): Pool[] {
  if (fencers.length === 0) return [];
  const numPools = Math.ceil(fencers.length / maxPoolSize);
  const base = Math.floor(fencers.length / numPools);
  const extra = fencers.length % numPools;
  const members: Fencer[][] = Array.from({ length: numPools }, () => []);
  const hasRoom = (index: number) => members[index].length < base + (index < extra ? 1 : 0);

  sortBySeed(fencers.filter(fencer => fencer.seed !== undefined)).forEach((fencer, order) => {
    const lap = Math.floor(order / numPools);
    const step = order % numPools;
    const preferred = lap % 2 === 0 ? step : numPools - 1 - step;
    const index = hasRoom(preferred) ? preferred : members.findIndex((_, i) => hasRoom(i));
    members[index].push(fencer);
  });

  // 人数の多い所属から配ると、同所属を分散させる余地が最も残る。
  const unseeded = shuffle(fencers.filter(fencer => fencer.seed === undefined), random);
  const clubSize = new Map<string, number>();
  unseeded.forEach(fencer => clubSize.set(fencer.club, (clubSize.get(fencer.club) ?? 0) + 1));
  unseeded.sort((a, b) =>
    clubSize.get(b.club)! - clubSize.get(a.club)! || a.club.localeCompare(b.club)
  );
  const sameClub = (index: number, club: string) =>
    club ? members[index].filter(member => member.club === club).length : 0;
  unseeded.forEach(fencer => {
    const open = shuffle(members.map((_, index) => index).filter(hasRoom), random);
    open.sort((a, b) =>
      sameClub(a, fencer.club) - sameClub(b, fencer.club) || members[a].length - members[b].length
    );
    members[open[0]].push(fencer);
  });

  return members.map((pool, index) => {
    const fencerIds = pool.map(fencer => fencer.id);
    return { id: generateId(), index, fencerIds, bouts: generateBouts(fencerIds) };
  });
}

function generateBouts(fencerIds: string[]): Bout[] {
  const bouts: Bout[] = [];
  for (let i = 0; i < fencerIds.length; i++) {
    for (let j = i + 1; j < fencerIds.length; j++) {
      bouts.push({
        id: generateId(),
        fencerAId: fencerIds[i],
        fencerBId: fencerIds[j],
        scoreA: null,
        scoreB: null,
        winner: null,
      });
    }
  }
  return bouts;
}
