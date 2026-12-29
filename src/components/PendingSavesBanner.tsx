import { useState } from 'react';
import { useStore } from '../store/useStore';

/** 前回ページを閉じた時点で送れていなかった保存を知らせ、送信か破棄を選んでもらう。 */
export default function PendingSavesBanner() {
  const { pendingSaves, resendPendingSave, discardPendingSave } = useStore();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (pendingSaves.length === 0) return null;

  const handleResend = async (eventId: string) => {
    setBusyId(eventId);
    setError('');
    let result = await resendPendingSave(eventId);
    if (result.newerOnServer &&
      confirm('サーバーには、この端末のデータより新しい内容があります。上書きすると、他の端末での入力が消えます。上書きしますか？')) {
      result = await resendPendingSave(eventId, true);
    }
    setBusyId(null);
    if (result.error) setError(result.error);
  };

  const handleDiscard = (eventId: string, name: string) => {
    if (confirm(`「${name}」の未送信の入力を破棄しますか？元に戻せません。`)) discardPendingSave(eventId);
  };

  return (
    <section className="mb-4 bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 print:hidden" aria-label="未送信のデータ">
      <p className="text-sm font-medium text-amber-900">前回送信できなかった入力が、この端末に残っています</p>
      <ul className="mt-2 space-y-2">
        {pendingSaves.map(({ row, savedAt }) => (
          <li key={row.id} className="flex flex-wrap items-center gap-2 text-sm text-amber-900">
            <span className="flex-1 min-w-40">
              {row.name}
              <span className="text-xs text-amber-700 ml-2">{new Date(savedAt).toLocaleString('ja-JP')}</span>
            </span>
            <button
              className="text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-lg disabled:opacity-50"
              disabled={busyId !== null}
              onClick={() => handleResend(row.id)}
            >{busyId === row.id ? '送信中…' : '送信する'}</button>
            <button
              className="text-xs border border-amber-400 text-amber-800 px-3 py-1.5 rounded-lg disabled:opacity-50"
              disabled={busyId !== null}
              onClick={() => handleDiscard(row.id, row.name)}
            >破棄</button>
          </li>
        ))}
      </ul>
      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
    </section>
  );
}
