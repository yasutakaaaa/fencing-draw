import { describe, expect, it } from 'vitest';
import type { Fencer } from '../types';
import { describeCheckinImport, planCheckinImport } from './checkin';
import { presentFencers } from './pooling';

const fencer = (id: string, extra: Partial<Fencer> = {}): Fencer => ({
  id, lastName: id, firstName: '', lastNameKana: '', firstNameKana: '', club: '', ...extra,
});

describe('受付結果の取り込み', () => {
  const fencers = [fencer('a'), fencer('b', { arrived: true }), fencer('c', { absent: true }), fencer('d')];
  const plan = planCheckinImport(fencers, { arrived: ['a', 'c', 'deleted'], absent: ['b'] });

  it('名簿にある選手だけを対象にし、食い違いと受付結果のない選手を分ける', () => {
    expect(plan.arrivedIds).toEqual(['a', 'c']);
    expect(plan.absentIds).toEqual(['b']);
    expect(plan.conflicts.map(f => f.id)).toEqual(['b', 'c']);
    expect(plan.missing.map(f => f.id)).toEqual(['d']);
  });

  it('確認文に人数と対象者を示す', () => {
    const text = describeCheckinImport(plan);
    expect(text).toContain('到着 2 / 欠席 1');
    expect(text).toContain('上書きします: b、c');
    expect(text).toContain('変更しません: d');
  });

  it('欠席になった選手は組み合わせの対象から外れる', () => {
    const imported = fencers.map(f => ({
      ...f,
      ...(plan.arrivedIds.includes(f.id) ? { arrived: true, absent: false } : {}),
      ...(plan.absentIds.includes(f.id) ? { arrived: false, absent: true } : {}),
    }));
    expect(presentFencers(imported).map(f => f.id)).toEqual(['a', 'c', 'd']);
  });
});
