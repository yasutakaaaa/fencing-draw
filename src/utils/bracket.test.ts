import { describe, expect, it } from 'vitest';
import type { DEMatch, FencerStats } from '../types';
import { advanceWinner, buildBracket, ensureClassificationMatches, revertDEMatch } from './bracket';

function makeStats(count: number): FencerStats[] {
  return Array.from({ length: count }, (_, index) => ({
    fencerId: `f${index + 1}`,
    victories: count - index,
    matches: count - 1,
    vm: (count - index) / count,
    touchesScored: count * 5 - index,
    touchesReceived: index,
    indicator: count * 5 - index * 2,
    poolRank: index + 1,
    globalRank: index + 1,
    advanced: true,
  }));
}

function winReadyMatches(matches: DEMatch[], predicate: (match: DEMatch) => boolean) {
  let current = matches;
  const targets = current.filter(match => predicate(match) && match.winner === null);
  for (const target of targets) {
    expect(target.fencerAId).not.toBeNull();
    expect(target.fencerBId).not.toBeNull();
    current = advanceWinner(
      current.map(match => match.id === target.id ? { ...match, winner: 'A' as const } : match),
      target.id,
    );
  }
  return current;
}

describe('順位決定トーナメント', () => {
  it('16名では3位、5-8位、9-16位の全試合を生成する', () => {
    const matches = buildBracket(makeStats(16), true, [4, 8, 16]);
    expect(matches.filter(match => match.isThirdPlace)).toHaveLength(1);
    expect(matches.filter(match => match.classificationLevel === 8)).toHaveLength(4);
    expect(matches.filter(match => match.classificationLevel === 16)).toHaveLength(12);
  });

  it('本戦敗者を順位決定戦へ送り、勝者と敗者の両方を次戦へ送る', () => {
    let matches = buildBracket(makeStats(16), true, [4, 8, 16]);
    matches = winReadyMatches(matches, match => match.classificationLevel === undefined && !match.isThirdPlace && match.round === 1);

    const firstClassification = matches.filter(match => match.classificationLevel === 16 && match.classificationRound === 1);
    expect(firstClassification.every(match => match.fencerAId && match.fencerBId)).toBe(true);

    matches = winReadyMatches(matches, match => match.classificationLevel === 16 && match.classificationRound === 1);
    const secondClassification = matches.filter(match => match.classificationLevel === 16 && match.classificationRound === 2);
    expect(secondClassification.every(match => match.fencerAId && match.fencerBId)).toBe(true);
  });

  it('元試合を修正すると依存する順位決定戦もカスケードで未確定に戻す', () => {
    let matches = buildBracket(makeStats(16), true, [4, 8, 16]);
    matches = winReadyMatches(matches, match => match.classificationLevel === undefined && !match.isThirdPlace && match.round === 1);
    matches = winReadyMatches(matches, match => match.classificationLevel === 16 && match.classificationRound === 1);

    const source = matches.find(match => match.classificationLevel === 16 && match.classificationRound === 1)!;
    const reverted = revertDEMatch(matches, source.id);
    const dependent = reverted.filter(match => match.classificationLevel === 16 && match.classificationRound === 2);
    expect(dependent.some(match => match.fencerAId === null || match.fencerBId === null)).toBe(true);
    expect(dependent.every(match => match.winner === null)).toBe(true);
  });

  it('進行中の旧ブラケットにも順位決定戦を補い、確定済み敗者を反映する', () => {
    let matches = buildBracket(makeStats(16), true);
    matches = winReadyMatches(matches, match => match.classificationLevel === undefined && !match.isThirdPlace && match.round === 1);

    const migrated = ensureClassificationMatches(matches, 16, [4, 8, 16]);
    expect(migrated.filter(match => match.classificationLevel === 16)).toHaveLength(12);
    expect(migrated
      .filter(match => match.classificationLevel === 16 && match.classificationRound === 1)
      .every(match => match.fencerAId && match.fencerBId)).toBe(true);
  });
});
