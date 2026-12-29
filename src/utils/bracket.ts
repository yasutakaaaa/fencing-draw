import type { DEMatch, FencerStats } from '../types';

function generateId() {
  return Math.random().toString(36).slice(2, 10);
}

function nextPowerOf2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

// Returns positions[seedIdx] = bracket slot for that seed (0-indexed).
// Constructed so that seed1 always faces the lowest remaining seed,
// and seeds 1 & 2 can only meet in the final. BYEs go to the lowest seeds
// (highest rank numbers), so upper seeds get byes when bracket is not full.
//
// Algorithm: expand recursively, pairing each seed with its "complement"
// (bracketSize - 1 - seedIdx) and assigning them to adjacent slot pairs.
// This ensures:
//   n=4:  seed1 vs seed4, seed2 vs seed3
//   n=8:  seed1 vs seed8, seed4 vs seed5, seed2 vs seed7, seed3 vs seed6
function seedPositions(bracketSize: number): number[] {
  if (bracketSize === 1) return [0];
  const half = bracketSize / 2;
  const prev = seedPositions(half);
  const result = new Array<number>(bracketSize);
  for (let seedIdx = 0; seedIdx < half; seedIdx++) {
    const prevSlot = prev[seedIdx];
    result[seedIdx] = prevSlot * 2;
    result[bracketSize - 1 - seedIdx] = prevSlot * 2 + 1;
  }
  return result;
}

function isMainMatch(match: DEMatch) {
  return !match.isThirdPlace && match.classificationLevel === undefined;
}

function buildClassificationMatches(level: number): DEMatch[] {
  const placementStart = level / 2 + 1;
  const entrantCount = level / 2;
  const roundCount = Math.log2(entrantCount);
  const matches: DEMatch[] = [];

  for (let classificationRound = 1; classificationRound <= roundCount; classificationRound++) {
    const rangeCount = Math.pow(2, classificationRound - 1);
    const rangeSize = entrantCount / rangeCount;
    const matchesPerRange = rangeSize / 2;
    for (let rangeIndex = 0; rangeIndex < rangeCount; rangeIndex++) {
      const rangeStart = placementStart + rangeIndex * rangeSize;
      const rangeEnd = rangeStart + rangeSize - 1;
      for (let position = 0; position < matchesPerRange; position++) {
        matches.push({
          id: generateId(),
          round: classificationRound,
          position,
          fencerAId: null,
          fencerBId: null,
          scoreA: null,
          scoreB: null,
          winner: null,
          isBye: false,
          classificationLevel: level,
          classificationRound,
          placementStart: rangeStart,
          placementEnd: rangeEnd,
        });
      }
    }
  }

  return matches;
}

export function ensureClassificationMatches(
  matches: DEMatch[],
  entrantCount: number,
  classificationPlacements: number[] = [],
): DEMatch[] {
  const updated = matches.map(match => ({ ...match }));
  for (const level of [8, 16]) {
    if (
      classificationPlacements.includes(level) && entrantCount >= level &&
      !updated.some(match => match.classificationLevel === level)
    ) {
      updated.push(...buildClassificationMatches(level));
    }
  }

  // 既に本戦が進行している旧データでは、確定済み敗者を追加した順位決定戦へ送る。
  updated
    .filter(match => isMainMatch(match) && match.winner !== null)
    .sort((a, b) => a.round - b.round || a.position - b.position)
    .forEach(match => {
      const winnerId = match.winner === 'A' ? match.fencerAId : match.fencerBId;
      const loserId = match.winner === 'A' ? match.fencerBId : match.fencerAId;
      routeMatchResult(updated, match, winnerId, loserId);
    });
  return updated;
}

export function buildBracket(
  advancedStats: FencerStats[],
  thirdPlace: boolean,
  classificationPlacements: number[] = [],
): DEMatch[] {
  const advanced = advancedStats.filter(s => s.advanced).sort((a, b) => a.globalRank - b.globalRank);
  const n = advanced.length;
  if (n < 2) return [];

  const bracketSize = nextPowerOf2(n);
  const numRounds = Math.log2(bracketSize);
  const matches: DEMatch[] = [];

  // Round 1 slots (0-indexed positions in bracket)
  const positions = seedPositions(bracketSize);
  // positions[i] = bracket slot for seed i+1

  // First round: bracketSize/2 matches
  const round1Count = bracketSize / 2;
  for (let matchIdx = 0; matchIdx < round1Count; matchIdx++) {
    const topSlot = matchIdx * 2;
    const bottomSlot = topSlot + 1;
    const topSeedIdx = positions.indexOf(topSlot);
    const bottomSeedIdx = positions.indexOf(bottomSlot);

    const fencerA = topSeedIdx < n ? advanced[topSeedIdx].fencerId : null;
    const fencerB = bottomSeedIdx < n ? advanced[bottomSeedIdx].fencerId : null;
    const isBye = (fencerA === null) !== (fencerB === null);

    matches.push({
      id: generateId(),
      round: 1,
      position: matchIdx,
      fencerAId: fencerA,
      fencerBId: fencerB,
      scoreA: null,
      scoreB: null,
      winner: isBye ? (fencerA !== null ? 'A' : 'B') : null,
      isBye,
    });
  }

  // Subsequent rounds
  for (let round = 2; round <= numRounds; round++) {
    const matchCount = bracketSize / Math.pow(2, round);
    for (let pos = 0; pos < matchCount; pos++) {
      matches.push({
        id: generateId(),
        round,
        position: pos,
        fencerAId: null,
        fencerBId: null,
        scoreA: null,
        scoreB: null,
        winner: null,
        isBye: false,
      });
    }
  }

  // 3rd place match
  // 3名では準決勝敗者が1名しか存在せず、3位決定戦が成立しない。
  if (thirdPlace && n >= 4 && numRounds >= 2) {
    matches.push({
      id: generateId(),
      round: numRounds,
      position: -1,
      fencerAId: null,
      fencerBId: null,
      scoreA: null,
      scoreB: null,
      winner: null,
      isBye: false,
      isThirdPlace: true,
    });
  }

  // BYE勝者を次ラウンドへ自動繰り上げ（positionの小さい順に処理）
  let result = ensureClassificationMatches(matches, n, classificationPlacements);
  const byeMatches = matches
    .filter(m => m.isBye && m.winner !== null)
    .sort((a, b) => a.position - b.position);
  for (const bye of byeMatches) {
    result = advanceWinner(result, bye.id);
  }

  return result;
}

function setRoutedFencer(target: DEMatch | undefined, sourcePosition: number, fencerId: string | null) {
  if (!target || !fencerId) return;
  if (sourcePosition % 2 === 0) target.fencerAId = fencerId;
  else target.fencerBId = fencerId;
}

function mainMaxRound(matches: DEMatch[]) {
  const rounds = matches.filter(isMainMatch).map(match => match.round);
  return rounds.length > 0 ? Math.max(...rounds) : 0;
}

function routeMatchResult(matches: DEMatch[], match: DEMatch, winnerId: string | null, loserId: string | null) {
  if (match.isThirdPlace) return;

  if (match.classificationLevel !== undefined) {
    const nextRound = (match.classificationRound ?? match.round) + 1;
    const start = match.placementStart;
    const end = match.placementEnd;
    if (start === undefined || end === undefined || start >= end) return;
    const middle = Math.floor((start + end) / 2);
    const targetPosition = Math.floor(match.position / 2);
    const winnerTarget = matches.find(candidate =>
      candidate.classificationLevel === match.classificationLevel &&
      candidate.classificationRound === nextRound &&
      candidate.placementStart === start && candidate.placementEnd === middle &&
      candidate.position === targetPosition
    );
    const loserTarget = matches.find(candidate =>
      candidate.classificationLevel === match.classificationLevel &&
      candidate.classificationRound === nextRound &&
      candidate.placementStart === middle + 1 && candidate.placementEnd === end &&
      candidate.position === targetPosition
    );
    setRoutedFencer(winnerTarget, match.position, winnerId);
    setRoutedFencer(loserTarget, match.position, loserId);
    return;
  }

  const nextMatch = matches.find(candidate =>
    isMainMatch(candidate) &&
    candidate.round === match.round + 1 &&
    candidate.position === Math.floor(match.position / 2)
  );
  setRoutedFencer(nextMatch, match.position, winnerId);

  const maxRound = mainMaxRound(matches);
  if (match.round === maxRound - 1) {
    const thirdPlaceMatch = matches.find(candidate => candidate.isThirdPlace);
    setRoutedFencer(thirdPlaceMatch, match.position, loserId);
  }

  const losingPlacementLevel = Math.pow(2, maxRound - match.round + 1);
  const classificationTarget = matches.find(candidate =>
    candidate.classificationLevel === losingPlacementLevel &&
    candidate.classificationRound === 1 &&
    candidate.position === Math.floor(match.position / 2)
  );
  setRoutedFencer(classificationTarget, match.position, loserId);
}

function clearParticipantAndCascade(matches: DEMatch[], target: DEMatch | undefined, fencerId: string | null) {
  if (!target || !fencerId || (target.fencerAId !== fencerId && target.fencerBId !== fencerId)) return;
  const oldWinnerId = target.winner === 'A' ? target.fencerAId : target.winner === 'B' ? target.fencerBId : null;
  const oldLoserId = target.winner === 'A' ? target.fencerBId : target.winner === 'B' ? target.fencerAId : null;
  if (target.fencerAId === fencerId) target.fencerAId = null;
  if (target.fencerBId === fencerId) target.fencerBId = null;
  target.winner = null;
  target.scoreA = null;
  target.scoreB = null;
  delete target.pBlackSide;
  delete target.teamBouts;
  if (oldWinnerId || oldLoserId) clearRoutedResult(matches, target, oldWinnerId, oldLoserId);
}

function clearRoutedResult(matches: DEMatch[], match: DEMatch, winnerId: string | null, loserId: string | null) {
  if (match.isThirdPlace) return;

  if (match.classificationLevel !== undefined) {
    const nextRound = (match.classificationRound ?? match.round) + 1;
    const start = match.placementStart;
    const end = match.placementEnd;
    if (start === undefined || end === undefined || start >= end) return;
    const middle = Math.floor((start + end) / 2);
    const targetPosition = Math.floor(match.position / 2);
    clearParticipantAndCascade(matches, matches.find(candidate =>
      candidate.classificationLevel === match.classificationLevel && candidate.classificationRound === nextRound &&
      candidate.placementStart === start && candidate.placementEnd === middle && candidate.position === targetPosition
    ), winnerId);
    clearParticipantAndCascade(matches, matches.find(candidate =>
      candidate.classificationLevel === match.classificationLevel && candidate.classificationRound === nextRound &&
      candidate.placementStart === middle + 1 && candidate.placementEnd === end && candidate.position === targetPosition
    ), loserId);
    return;
  }

  const maxRound = mainMaxRound(matches);
  clearParticipantAndCascade(matches, matches.find(candidate =>
    isMainMatch(candidate) && candidate.round === match.round + 1 &&
    candidate.position === Math.floor(match.position / 2)
  ), winnerId);
  if (match.round === maxRound - 1) {
    clearParticipantAndCascade(matches, matches.find(candidate => candidate.isThirdPlace), loserId);
  }
  const losingPlacementLevel = Math.pow(2, maxRound - match.round + 1);
  clearParticipantAndCascade(matches, matches.find(candidate =>
    candidate.classificationLevel === losingPlacementLevel && candidate.classificationRound === 1 &&
    candidate.position === Math.floor(match.position / 2)
  ), loserId);
}

// 試合結果を取り消して、その結果に依存する後続試合もリセットする。
export function revertDEMatch(matches: DEMatch[], matchId: string): DEMatch[] {
  const updated = matches.map(match => ({ ...match }));
  const match = updated.find(candidate => candidate.id === matchId);
  if (!match || match.isBye) return updated;

  const winnerId = match.winner === 'A' ? match.fencerAId : match.winner === 'B' ? match.fencerBId : null;
  const loserId = match.winner === 'A' ? match.fencerBId : match.winner === 'B' ? match.fencerAId : null;
  match.winner = null;
  // 星取表の勝数は修正の土台として残す。
  if (!match.teamBouts) {
    match.scoreA = null;
    match.scoreB = null;
  }
  delete match.pBlackSide;
  clearRoutedResult(updated, match, winnerId, loserId);
  return updated;
}

export function advanceWinner(matches: DEMatch[], matchId: string): DEMatch[] {
  const updated = matches.map(match => ({ ...match }));
  const match = updated.find(candidate => candidate.id === matchId);
  if (!match || match.winner === null) return updated;

  const winnerId = match.winner === 'A' ? match.fencerAId : match.fencerBId;
  const loserId = match.winner === 'A' ? match.fencerBId : match.fencerAId;
  routeMatchResult(updated, match, winnerId, loserId);
  return updated;
}
