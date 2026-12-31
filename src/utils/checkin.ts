import type { Fencer } from '../types';

/** public.checkin_results の戻り値（SQLは online-checkin リポジトリの db/ にある）。 */
export type CheckinResults =
  | { closed: false }
  | { closed: true; closedAt: string; arrived: string[]; absent: string[] };

export interface CheckinImport {
  arrivedIds: string[];
  absentIds: string[];
  conflicts: Fencer[];  // 点呼欄の入力と受付結果が食い違う選手。受付結果で上書きする
  missing: Fencer[];    // 締切後に名簿へ加わり、受付結果がない選手。変更しない
}

export function planCheckinImport(fencers: Fencer[], results: { arrived: string[]; absent: string[] }): CheckinImport {
  const arrived = new Set(results.arrived);
  const absent = new Set(results.absent);
  return {
    arrivedIds: fencers.filter(f => arrived.has(f.id)).map(f => f.id),
    absentIds: fencers.filter(f => absent.has(f.id)).map(f => f.id),
    conflicts: fencers.filter(f => (arrived.has(f.id) && f.absent) || (absent.has(f.id) && f.arrived)),
    missing: fencers.filter(f => !arrived.has(f.id) && !absent.has(f.id)),
  };
}

function names(fencers: Fencer[]): string {
  const shown = fencers.slice(0, 10).map(f => `${f.lastName}${f.firstName}`).join('、');
  return fencers.length > 10 ? `${shown} ほか${fencers.length - 10}名` : shown;
}

/** 取り込み前の確認文。 */
export function describeCheckinImport(plan: CheckinImport): string {
  const lines = [`受付結果を取り込みますか？`, `到着 ${plan.arrivedIds.length} / 欠席 ${plan.absentIds.length}`];
  if (plan.conflicts.length > 0) {
    lines.push('', `点呼の入力と異なるため、受付結果で上書きします: ${names(plan.conflicts)}`);
  }
  if (plan.missing.length > 0) {
    lines.push('', `受付結果がないため、変更しません: ${names(plan.missing)}`);
  }
  return lines.join('\n');
}
