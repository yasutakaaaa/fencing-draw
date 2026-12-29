import { useState } from 'react';
import { useStore } from '../store/useStore';
import type { EventCall, TournamentEvent } from '../types';

const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

/** 観戦者にも見える、呼び出し中の一覧。 */
export function ActiveCalls({ event }: { event: TournamentEvent | undefined }) {
  const active = (event?.calls ?? []).filter(call => !call.done);
  if (active.length === 0) return null;
  return (
    <section className="mb-4 bg-red-50 border border-red-300 rounded-xl px-4 py-3 print:hidden" aria-label="呼び出し中" aria-live="polite">
      <h2 className="text-sm font-bold text-red-700">📣 呼び出し中</h2>
      <ul className="mt-1 space-y-1">
        {active.map(call => (
          <li key={call.id} className="text-sm text-red-900">
            <strong>{call.target}</strong>
            {call.piste && <> → ピスト{call.piste}</>}
            {call.note && <span className="ml-2">{call.note}</span>}
            <span className="ml-2 text-xs text-red-600">{formatTime(call.createdAt)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 本部用。呼び出しの追加と終了。 */
export default function EventCalls({ event, suggestions }: { event: TournamentEvent; suggestions: string[] }) {
  const updateEvent = useStore(s => s.updateEvent);
  const [target, setTarget] = useState('');
  const [piste, setPiste] = useState('');
  const [note, setNote] = useState('');
  const calls = event.calls ?? [];
  const save = (next: EventCall[]) => updateEvent(event.id, { calls: next }, true);

  const handleAdd = () => {
    if (!target.trim()) return;
    save([{
      id: crypto.randomUUID(), target: target.trim(), piste: piste.trim(), note: note.trim(),
      createdAt: new Date().toISOString(), done: false,
    }, ...calls]);
    setTarget(''); setPiste(''); setNote('');
  };

  return (
    <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-6">
      <h2 className="text-sm font-semibold text-gray-600">呼び出し</h2>
      <p className="text-xs text-gray-400 mt-0.5 mb-3">呼び出すと、大会ページと観戦ページの上部に表示されます。</p>
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); handleAdd(); }}>
        <input className="flex-1 min-w-40 border border-gray-300 rounded-lg px-3 py-2 text-sm" aria-label="呼び出す相手"
          list={`call-targets-${event.id}`} placeholder="選手名・所属" value={target} onChange={e => setTarget(e.target.value)} />
        <datalist id={`call-targets-${event.id}`}>
          {suggestions.map(name => <option key={name} value={name} />)}
        </datalist>
        <input className="w-24 border border-gray-300 rounded-lg px-3 py-2 text-sm" aria-label="ピスト番号"
          placeholder="ピスト" value={piste} onChange={e => setPiste(e.target.value)} />
        <input className="flex-1 min-w-40 border border-gray-300 rounded-lg px-3 py-2 text-sm" aria-label="メモ"
          placeholder="メモ（例: 用具チェック）" value={note} onChange={e => setNote(e.target.value)} />
        <button className="bg-red-600 hover:bg-red-700 disabled:bg-red-300 text-white text-sm font-bold px-4 py-2 rounded-lg"
          disabled={!target.trim()}>呼び出す</button>
      </form>
      {calls.length > 0 && (
        <ul className="mt-3 divide-y divide-gray-100">
          {calls.map(call => (
            <li key={call.id} className={`flex flex-wrap items-center gap-2 py-2 text-sm ${call.done ? 'text-gray-400' : 'text-gray-800'}`}>
              <span className="text-xs">{formatTime(call.createdAt)}</span>
              <span className="flex-1 min-w-32">
                {call.target}{call.piste && ` → ピスト${call.piste}`}{call.note && `（${call.note}）`}
              </span>
              <button className="text-xs border border-gray-300 text-gray-600 rounded-lg px-2 py-1"
                onClick={() => save(calls.map(item => item.id === call.id ? { ...item, done: !item.done } : item))}>
                {call.done ? 'もう一度呼び出す' : '終了'}
              </button>
              {call.done && (
                <button className="text-xs text-red-500 px-2 py-1"
                  onClick={() => save(calls.filter(item => item.id !== call.id))}>削除</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
