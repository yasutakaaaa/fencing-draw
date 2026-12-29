import { describe, expect, it } from 'vitest';
import type { Fencer, Pool } from '../types';
import { countPoolEntrants, getBoutOrder, isPoolComplete } from './ranking';
import { drawPools, presentFencers, sortBySeed } from './pooling';
import { buildBracket, advanceWinner, revertDEMatch } from './bracket';
import { buildEventBackup, parseEventBackup } from './backup';
import { isNetworkError } from './pendingSaves';

const fencer = (id: string, extra: Partial<Fencer> = {}): Fencer => ({
  id, lastName: id, firstName: '', lastNameKana: '', firstNameKana: '', club: '', ...extra,
});

describe('プールの試合順', () => {
  it.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('%i人プールで全対戦が1回ずつ並ぶ', size => {
    const pairs = getBoutOrder(size).map(pair => [...pair].sort((a, b) => a - b).join('-'));
    expect(new Set(pairs).size).toBe(size * (size - 1) / 2);
    expect(pairs).toHaveLength(size * (size - 1) / 2);
  });
});

describe('プールの完了判定', () => {
  const pool: Pool = {
    id: 'p', index: 0, fencerIds: ['a', 'b', 'c'], withdrawnFencerIds: ['c'],
    bouts: [
      { id: '1', fencerAId: 'a', fencerBId: 'b', scoreA: 5, scoreB: 2, winner: 'A' },
      { id: '2', fencerAId: 'a', fencerBId: 'c', scoreA: null, scoreB: null, winner: null },
      { id: '3', fencerAId: 'b', fencerBId: 'c', scoreA: null, scoreB: null, winner: null },
    ],
  };
  it('棄権者との未実施試合が残っていても完了とする', () => expect(isPoolComplete(pool)).toBe(true));
  it('棄権者がいなければ未実施試合は未完了とする', () =>
    expect(isPoolComplete({ ...pool, withdrawnFencerIds: [] })).toBe(false));
  it('通過率の母数はプール所属人数', () => expect(countPoolEntrants([pool])).toBe(3));
});

describe('シードと抽選', () => {
  it('欠席者を除き、シード順に並べる', () => {
    const list = [fencer('x'), fencer('b', { seed: 2 }), fencer('gone', { absent: true, seed: 3 }), fencer('a', { seed: 1 }), fencer('y')];
    expect(sortBySeed(presentFencers(list)).map(f => f.id)).toEqual(['a', 'b', 'x', 'y']);
  });

  it('シードを蛇行順に配り、全員を1回ずつ均等な人数で入れる', () => {
    const list = Array.from({ length: 20 }, (_, i) => fencer(`f${i + 1}`, { seed: i < 6 ? i + 1 : undefined, club: `c${i % 5}` }));
    const pools = drawPools(list, 7);
    expect(pools.map(p => p.fencerIds.slice(0, 2))).toEqual([['f1', 'f6'], ['f2', 'f5'], ['f3', 'f4']]);
    expect(pools.map(p => p.fencerIds.length)).toEqual([7, 7, 6]);
    expect(new Set(pools.flatMap(p => p.fencerIds)).size).toBe(20);
  });

  it('同じ所属を各プールへ分散する', () => {
    const list = Array.from({ length: 12 }, (_, i) => fencer(`f${i}`, { club: i < 6 ? 'A' : `other${i}` }));
    for (let run = 0; run < 20; run++) {
      const counts = drawPools(list, 6).map(p => p.fencerIds.filter(id => Number(id.slice(1)) < 6).length);
      expect(counts).toEqual([3, 3]);
    }
  });
});

describe('P黒', () => {
  it('結果を取り消すとP黒の記録も消える', () => {
    const stats = ['a', 'b', 'c', 'd'].map((id, i) => ({
      fencerId: id, victories: 0, matches: 0, vm: 0, touchesScored: 0, touchesReceived: 0,
      indicator: 0, poolRank: i + 1, globalRank: i + 1, advanced: true,
    }));
    const matches = buildBracket(stats, false);
    const target = matches.find(match => match.round === 1)!;
    const decided = advanceWinner(matches.map(match =>
      match.id === target.id ? { ...match, winner: 'B' as const, pBlackSide: 'A' as const } : match), target.id);
    expect(decided.some(match => match.round === 2 && match.fencerAId === target.fencerBId)).toBe(true);
    expect(revertDEMatch(decided, target.id).find(match => match.id === target.id)).not.toHaveProperty('pBlackSide');
  });
});

describe('大会バックアップ', () => {
  const event = { id: 'e', name: '大会', date: '2026-01-01', venue: '', status: '未' as const, pin: '1234', categoryIds: [] };
  it('書き出した内容を読み戻せ、PINは含めない', () => {
    const json = JSON.stringify(buildEventBackup(event, []));
    expect(parseEventBackup(json).event.name).toBe('大会');
    expect(json).not.toContain('1234');
  });
  it.each(['', '{}', 'null', '{"type":"fencing-draw-backup","version":99}',
    '{"type":"fencing-draw-backup","version":1,"event":{"name":"x"},"categories":[{}]}',
  ])('不正な内容 %s は拒否する', json => expect(() => parseEventBackup(json)).toThrow());
});

it('通信エラーだけを再送対象にする', () => {
  expect(isNetworkError({ message: 'TypeError: Failed to fetch' })).toBe(true);
  expect(isNetworkError({ message: 'new row violates row-level security policy' })).toBe(false);
});
