import { describe, expect, it } from 'vitest';
import type { DEMatch, Fencer, FencerStats, Tournament, TournamentEvent } from '../types';
import { advanceWinner, buildBracket } from './bracket';
import {
  arePoolsComplete,
  buildDEBracketSheetsDocument,
  buildDEBracketSheetsHtml,
  buildDEPrintPlan,
  buildPoolSheetsDocument,
  buildPoolScoreSheetsDocument,
  buildPoolScoreSheetsHtml,
} from './pdf';

function makeFencers(count: number): Fencer[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `fencer-${index + 1}`,
    lastName: `選手${index + 1}`,
    firstName: '',
    lastNameKana: '',
    firstNameKana: '',
    club: `クラブ${(index % 4) + 1}`,
  }));
}

function makeStats(fencers: Fencer[]): FencerStats[] {
  return fencers.map((fencer, index) => ({
    fencerId: fencer.id,
    victories: 0,
    matches: 0,
    vm: 0,
    touchesScored: 0,
    touchesReceived: 0,
    indicator: 0,
    poolRank: index + 1,
    globalRank: index + 1,
    advanced: true,
  }));
}

function makeTournament(fencerCount: number, matches: DEMatch[] = []): Tournament {
  const fencers = makeFencers(fencerCount);
  return {
    id: 'category-1',
    eventId: 'event-1',
    name: '',
    date: '2026-07-27',
    weapon: 'エペ',
    gender: '男子',
    ageCategory: 'シニア',
    ageCategoryCustom: '',
    format: '個人',
    status: '進行中',
    fencers,
    phases: [
      { id: 'pool-phase', type: 'pool', maxPoolSize: 7, advancement: { type: 'count', value: fencerCount } },
      { id: 'de-phase', type: 'de', thirdPlace: false, classification: false, classificationPlacements: [] },
    ],
    phaseRuntimes: [
      {
        phaseId: 'pool-phase',
        type: 'pool',
        subPhase: 'running',
        inputFencerIds: fencers.map(fencer => fencer.id),
        pools: [
          {
            id: 'pool-1',
            index: 0,
            fencerIds: fencers.slice(0, Math.ceil(fencerCount / 2)).map(fencer => fencer.id),
            bouts: [],
          },
          {
            id: 'pool-2',
            index: 1,
            fencerIds: fencers.slice(Math.ceil(fencerCount / 2)).map(fencer => fencer.id),
            bouts: [],
          },
        ],
      },
      { phaseId: 'de-phase', type: 'de', inputFencerIds: fencers.map(fencer => fencer.id), deMatches: matches },
    ],
    activePhaseIdx: matches.length > 0 ? 1 : 0,
  };
}

const event: TournamentEvent = {
  id: 'event-1',
  name: 'テスト大会',
  date: '2026-07-27',
  venue: '中央体育館',
  status: '実施中',
  pin: '',
  categoryIds: ['category-1'],
};

function bracketFor(count: number, thirdPlace = false) {
  const fencers = makeFencers(count);
  return buildBracket(makeStats(fencers), thirdPlace);
}

function completeMainRound(matches: DEMatch[], round: number) {
  let current = matches;
  const targets = current.filter(match =>
    match.classificationLevel === undefined && !match.isThirdPlace && !match.isBye &&
    match.round === round && match.winner === null
  );
  for (const target of targets) {
    current = advanceWinner(
      current.map(match => match.id === target.id ? { ...match, winner: 'A' as const } : match),
      target.id,
    );
  }
  return current;
}

describe('審判用PDF', () => {
  it('プールは1組につき1シートを生成する', () => {
    const tournament = makeTournament(10);
    const html = buildPoolScoreSheetsHtml(tournament, event);

    expect(html.match(/data-print-sheet="pool"/g)).toHaveLength(2);
    expect(html).toContain('プール 1 記録用紙');
    expect(html).toContain('プール 2 記録用紙');
    expect(html).toContain('試合順');
    expect(html).not.toContain('FIE推奨');
  });

  it('実施中はマトリクスと試合順、全試合終了後は結果へ自動切替する', () => {
    const running = makeTournament(4);
    expect(arePoolsComplete(running)).toBe(false);
    const runningDocument = buildPoolSheetsDocument(running, event);
    expect(runningDocument).toContain('プール 1 記録用紙');
    expect(runningDocument).toContain('試合順');

    const completed = makeTournament(4);
    for (const runtime of completed.phaseRuntimes) {
      if (runtime.type !== 'pool') continue;
      runtime.pools = runtime.pools.map(pool => ({
        ...pool,
        bouts: [{
          id: `bout-${pool.id}`,
          fencerAId: pool.fencerIds[0],
          fencerBId: pool.fencerIds[1],
          scoreA: 5,
          scoreB: 3,
          winner: 'A',
        }],
      }));
    }
    expect(arePoolsComplete(completed)).toBe(true);
    const resultDocument = buildPoolSheetsDocument(completed, event);
    expect(resultDocument).toContain('プール 1 結果');
    expect(resultDocument).toContain('V5');
    expect(resultDocument).not.toContain('試合順');
  });

  it('64名の開始時は16名単位の4シートだけを生成する', () => {
    const matches = bracketFor(64);
    const plan = buildDEPrintPlan(matches);
    const preliminary = plan.filter(sheet => sheet.kind === 'preliminary');

    expect(preliminary).toHaveLength(4);
    expect(preliminary.every(sheet => sheet.inputCount === 16)).toBe(true);
    expect(preliminary.every(sheet => sheet.qualifierCount === 2)).toBe(true);
    expect(plan.filter(sheet => sheet.kind === 'final')).toHaveLength(0);

    const tournament = makeTournament(64, matches);
    const html = buildDEBracketSheetsHtml(tournament, event);
    expect(html.match(/data-sheet-kind="preliminary"/g)).toHaveLength(4);
    expect(html).not.toContain('data-sheet-kind="final"');
    expect(html).toContain('ベスト64 → ベスト8');
  });

  it('32名は16名単位の2シートから各4名がベスト8へ進む', () => {
    const preliminary = buildDEPrintPlan(bracketFor(32)).filter(sheet => sheet.kind === 'preliminary');
    expect(preliminary).toHaveLength(2);
    expect(preliminary.every(sheet => sheet.inputCount === 16)).toBe(true);
    expect(preliminary.every(sheet => sheet.qualifierCount === 4)).toBe(true);
  });

  it('128名は16名単位の8シートでベスト8まで進める', () => {
    const plan = buildDEPrintPlan(bracketFor(128));
    expect(plan).toHaveLength(8);
    expect(plan.every(sheet => sheet.inputCount <= 16)).toBe(true);
    expect(plan.every(sheet => sheet.qualifierCount === 1)).toBe(true);
    expect(plan.every(sheet => sheet.kind === 'preliminary')).toBe(true);
  });

  it('進行状況に応じてT32は2枚、T16・T8・T4は1枚へ縮約する', () => {
    let matches = bracketFor(64);

    matches = completeMainRound(matches, 1);
    expect(buildDEPrintPlan(matches)).toHaveLength(2);
    expect(buildDEPrintPlan(matches)[0]).toMatchObject({ startRound: 2, inputCount: 16, qualifierCount: 4 });

    matches = completeMainRound(matches, 2);
    expect(buildDEPrintPlan(matches)).toEqual([
      expect.objectContaining({ kind: 'full', startRound: 3, inputCount: 16 }),
    ]);

    matches = completeMainRound(matches, 3);
    expect(buildDEPrintPlan(matches)).toEqual([
      expect.objectContaining({ kind: 'full', startRound: 4, inputCount: 8 }),
    ]);

    matches = completeMainRound(matches, 4);
    expect(buildDEPrintPlan(matches)).toEqual([
      expect.objectContaining({ kind: 'full', startRound: 5, inputCount: 4 }),
    ]);
  });

  it('16名以下はトーナメント全体を1シートに収める', () => {
    const plan = buildDEPrintPlan(bracketFor(16));
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ kind: 'full', inputCount: 16, qualifierCount: 1 });
  });

  it('3位決定戦は準決勝敗者の記入欄として表示する', () => {
    const matches = bracketFor(16, true);
    const html = buildDEBracketSheetsHtml(makeTournament(16, matches), event);
    expect(html).toContain('準決勝 敗者1');
    expect(html).toContain('準決勝 敗者2');
    expect(html).not.toContain('準決勝 -1');
  });

  it('印刷ドキュメントはA4横向きで生成する', () => {
    const tournament = makeTournament(16, bracketFor(16));
    expect(buildPoolScoreSheetsDocument(tournament, event)).toContain('@page { size: A4 landscape;');
    expect(buildDEBracketSheetsDocument(tournament, event)).toContain('@page { size: A4 landscape;');
  });
});
