import { describe, expect, it } from 'vitest';
import { normalizeClassificationPlacements, toggleClassificationPlacement } from './classification';

describe('順位決定戦の段階選択', () => {
  it('9-16位を選ぶと上位の順位決定戦もすべて選ぶ', () => {
    expect(toggleClassificationPlacement([], 16, true)).toEqual([4, 8, 16]);
  });

  it('5-8位を外すと、それより下位の選択も外す', () => {
    expect(toggleClassificationPlacement([4, 8, 16], 8, false)).toEqual([4]);
  });

  it('旧データの不要なレベルを除き、連続した選択へ正規化する', () => {
    expect(normalizeClassificationPlacements([16, 32])).toEqual([4, 8, 16]);
  });
});
