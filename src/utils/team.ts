import type { Fencer, TeamBout, TeamMatchFormat } from '../types';

export const TEAM_MATCH_FORMATS: { value: TeamMatchFormat; label: string; detail: string }[] = [
  { value: 'relay', label: 'リレー（45本）', detail: '試合の合計得点を入力します。' },
  { value: 'wins', label: '星取り（5試合・番手制）', detail: '同じ番手どうしが対戦し、勝数で競います。相手のいない番手は不戦勝です。' },
  { value: 'wins9', label: '星取り（9試合・3人総当たり）', detail: '3人ずつの総当たりを行い、勝数で競います。' },
];

// 3人総当たりの対戦順（FIE団体戦の標準順。相手側の4・5・6番は0・1・2に直してある）
const NINE_BOUT_ORDER: [number, number][] = [
  [2, 2], [0, 1], [1, 0], [0, 2], [2, 0], [1, 1], [0, 0], [1, 2], [2, 1],
];

/** 登録メンバーから星取表の初期状態を作る。相手がいない対戦は不戦勝にする。 */
export function createTeamBouts(
  format: TeamMatchFormat, teamA: Fencer | undefined, teamB: Fencer | undefined,
): TeamBout[] {
  if (format === 'relay') return [];
  const order: [number, number][] = format === 'wins9'
    ? NINE_BOUT_ORDER
    : Array.from({ length: 5 }, (_, index) => [index, index]);
  return order.map(([a, b]) => withWalkover({
    memberA: teamA?.members?.[a] ?? '', memberB: teamB?.members?.[b] ?? '', winner: null,
  }));
}

export function isWalkover(bout: TeamBout): boolean {
  return !bout.memberA.trim() !== !bout.memberB.trim();
}

/** 片方だけメンバーがいれば、その側を勝ちにする。 */
export function withWalkover(bout: TeamBout): TeamBout {
  return isWalkover(bout) ? { ...bout, winner: bout.memberA.trim() ? 'A' : 'B' } : bout;
}

export function countTeamWins(bouts: TeamBout[]): { a: number; b: number } {
  return {
    a: bouts.filter(bout => bout.winner === 'A').length,
    b: bouts.filter(bout => bout.winner === 'B').length,
  };
}

/** メンバー欄の入力を、改行・読点・カンマで1名ずつに分ける。 */
export function parseMembers(text: string): string[] {
  return text.split(/[\n,，、]/).map(name => name.trim()).filter(Boolean);
}

/** No.,チーム名,所属,メンバー1〜4,シード */
export function parseTeamRows(rows: string[][]): Omit<Fencer, 'id'>[] {
  const headerIndex = rows.findIndex(cols => cols.some(col => /^チーム名$/.test(col.trim())));
  const header = rows[headerIndex]?.map(col => col.trim()) ?? [];
  // 見出しがあれば列名で、なければ先頭が番号かどうかで列の位置を決める。
  return rows.slice(headerIndex + 1).flatMap(cols => {
    const offset = headerIndex >= 0 ? header.indexOf('チーム名') : /^\d+$/.test(cols[0]?.trim() ?? '') ? 1 : 0;
    const name = cols[offset]?.trim();
    if (!name) return [];
    const seed = cols[offset + 6]?.trim() ?? '';
    return [{
      lastName: name, firstName: '', lastNameKana: '', firstNameKana: '',
      club: cols[offset + 1]?.trim() ?? '',
      members: cols.slice(offset + 2, offset + 6).map(member => member.trim()).filter(Boolean),
      seed: /^[1-9]\d*$/.test(seed) ? Number(seed) : undefined,
    }];
  });
}
