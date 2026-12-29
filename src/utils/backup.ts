import type { Tournament, TournamentEvent } from '../types';

const BACKUP_TYPE = 'fencing-draw-backup';
const BACKUP_VERSION = 1;

export interface EventBackup {
  type: typeof BACKUP_TYPE;
  version: number;
  exportedAt: string;
  event: Pick<TournamentEvent, 'name' | 'date' | 'venue' | 'status' | 'schedule'>;
  categories: Tournament[];
}

export function buildEventBackup(event: TournamentEvent, tournaments: Tournament[]): EventBackup {
  const { name, date, venue, status, schedule } = event;
  return {
    type: BACKUP_TYPE,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    event: { name, date, venue, status, schedule },
    categories: event.categoryIds
      .map(id => tournaments.find(tournament => tournament.id === id))
      .filter((category): category is Tournament => !!category),
  };
}

/** 読み込めない場合は、画面にそのまま出せる文言でエラーを投げる。 */
export function parseEventBackup(json: string): EventBackup {
  let value: Partial<EventBackup> | null;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('ファイルが壊れているか、JSONではありません。');
  }
  if (value?.type !== BACKUP_TYPE) throw new Error('FencingDrawの大会バックアップではありません。');
  if (typeof value.version !== 'number' || value.version > BACKUP_VERSION) {
    throw new Error('新しいバージョンのバックアップです。ページを再読み込みしてからお試しください。');
  }
  if (typeof value.event?.name !== 'string' || !Array.isArray(value.categories)) {
    throw new Error('大会の情報が入っていません。');
  }
  const broken = value.categories.some(category =>
    !category || !Array.isArray(category.fencers) ||
    !Array.isArray(category.phases) || !Array.isArray(category.phaseRuntimes)
  );
  if (broken) throw new Error('カテゴリの内容が壊れています。');
  return value as EventBackup;
}
