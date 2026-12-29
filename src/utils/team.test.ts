import { describe, expect, it } from 'vitest';
import type { DEMatch, Fencer } from '../types';
import { revertDEMatch } from './bracket';
import { countTeamWins, createTeamBouts, parseMembers, parseTeamRows } from './team';

const team = (name: string, count: number): Fencer => ({
  id: name, lastName: name, firstName: '', lastNameKana: '', firstNameKana: '', club: '',
  members: Array.from({ length: count }, (_, i) => `${name}${i + 1}`),
});

describe('星取表', () => {
  it('9試合方式は3人どうしが1回ずつ当たる', () => {
    const bouts = createTeamBouts('wins9', team('A', 4), team('B', 3));
    expect(new Set(bouts.map(b => `${b.memberA}-${b.memberB}`)).size).toBe(9);
    expect(bouts.every(b => b.winner === null)).toBe(true);
    expect(bouts[0]).toMatchObject({ memberA: 'A3', memberB: 'B3' });
  });

  it('番手制は人数の足りない番手を不戦勝にし、両者不在は未決着のまま残す', () => {
    const bouts = createTeamBouts('wins', team('A', 4), team('B', 3));
    expect(bouts.map(b => b.winner)).toEqual([null, null, null, 'A', null]);
    expect(countTeamWins(bouts)).toEqual({ a: 1, b: 0 });
  });

  it('リレーでは作らない', () => expect(createTeamBouts('relay', team('A', 3), team('B', 3))).toEqual([]));
});

describe('チームの取り込み', () => {
  const row = ['1', '東京A', '東京大学', '山田', '佐藤', '', '', '2'];
  const expected = { lastName: '東京A', club: '東京大学', members: ['山田', '佐藤'], seed: 2 };
  it('見出しありのCSVを読む', () => {
    const header = ['No.', 'チーム名', '所属', 'メンバー1', 'メンバー2', 'メンバー3', 'メンバー4', 'シード'];
    expect(parseTeamRows([header, row])).toEqual([expect.objectContaining(expected)]);
  });
  it('見出しなしでも番号列を見分ける', () => {
    expect(parseTeamRows([row, row.slice(1)])).toEqual([expect.objectContaining(expected), expect.objectContaining(expected)]);
  });
  it('メンバー欄を分ける', () => expect(parseMembers('山田\n佐藤、鈴木, ')).toEqual(['山田', '佐藤', '鈴木']));
});

it('結果を修正しても、その試合の星取表は残る', () => {
  const match: DEMatch = {
    id: 'm', round: 1, position: 0, fencerAId: 'A', fencerBId: 'B', scoreA: 3, scoreB: 2, winner: 'A', isBye: false,
    teamBouts: createTeamBouts('wins', team('A', 5), team('B', 5)),
  };
  expect(revertDEMatch([match], 'm')[0]).toMatchObject({ winner: null, scoreA: 3, scoreB: 2, teamBouts: match.teamBouts });
});
