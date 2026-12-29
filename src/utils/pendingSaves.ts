/** サーバーへ送れなかった保存内容を、ページを閉じても失わないよう端末に退避する。 */
const STORAGE_KEY = 'fencing-draw-pending-saves-v1';

export interface TournamentRow {
  id: string;
  owner_id: string;
  name: string;
  date: string | null;
  status: string;
  data: Record<string, unknown>;
}

export interface PendingSave {
  row: TournamentRow;
  userId: string;
  savedAt: string;
}

export function readPendingSaves(): PendingSave[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(item => item?.row?.id && item.userId && item.savedAt) : [];
  } catch {
    return [];
  }
}

function writePendingSaves(saves: PendingSave[]): boolean {
  try {
    if (saves.length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(saves));
    return true;
  } catch {
    return false; // 容量超過やプライベートモード
  }
}

/** 端末に退避できたら true。 */
export function storePendingSave(save: PendingSave): boolean {
  return writePendingSaves([...readPendingSaves().filter(item => item.row.id !== save.row.id), save]);
}

export function removePendingSave(eventId: string) {
  const saves = readPendingSaves();
  if (saves.some(item => item.row.id === eventId)) {
    writePendingSaves(saves.filter(item => item.row.id !== eventId));
  }
}

/** 待てば直る通信エラーか。権限やログインのエラーは再送しても直らないので含めない。 */
export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const message = (error as { message?: string } | null)?.message ?? '';
  return /failed to fetch|fetch failed|load failed|networkerror|network request failed|timed? ?out/i.test(message);
}
