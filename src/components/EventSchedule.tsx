import { useState } from 'react';
import { useStore } from '../store/useStore';
import type { ScheduleItem, TournamentEvent } from '../types';

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

function delayLabel(item: ScheduleItem): string {
  if (!item.startedAt) return '';
  const diff = toMinutes(item.startedAt) - toMinutes(item.time);
  return diff === 0 ? '定刻' : diff > 0 ? `${diff}分遅れ` : `${-diff}分早い`;
}

export default function EventSchedule({ event, canEdit }: { event: TournamentEvent; canEdit: boolean }) {
  const updateEvent = useStore(s => s.updateEvent);
  const [time, setTime] = useState('');
  const [title, setTitle] = useState('');
  const items = [...(event.schedule ?? [])].sort((a, b) => a.time.localeCompare(b.time));
  if (items.length === 0 && !canEdit) return null;

  const save = (next: ScheduleItem[]) => updateEvent(event.id, { schedule: next }, true);
  const handleAdd = () => {
    if (!time || !title.trim()) return;
    save([...items, { id: crypto.randomUUID(), time, title: title.trim() }]);
    setTime(''); setTitle('');
  };
  const toggleStarted = (item: ScheduleItem) => {
    const startedAt = item.startedAt ? undefined : new Date().toTimeString().slice(0, 5);
    save(items.map(candidate => candidate.id === item.id ? { ...candidate, startedAt } : candidate));
  };

  return (
    <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-6">
      <h2 className="text-sm font-semibold text-gray-600 mb-2">タイムテーブル</h2>
      {items.length === 0 && <p className="text-sm text-gray-400 mb-3">受付や各種目の開始時刻を登録できます。</p>}
      <ul className="divide-y divide-gray-100">
        {items.map(item => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <span className="font-mono text-gray-700">{item.time}</span>
            <span className="flex-1 min-w-32 text-gray-800">{item.title}</span>
            {item.startedAt && (
              <span className="text-xs text-gray-500">{item.startedAt} 開始（{delayLabel(item)}）</span>
            )}
            {canEdit && (
              <>
                <button className="text-xs border border-gray-300 text-gray-600 rounded-lg px-2 py-1" onClick={() => toggleStarted(item)}>
                  {item.startedAt ? '開始を取り消す' : '開始した'}
                </button>
                <button className="text-xs text-red-500 px-1 py-1" aria-label={`${item.time} ${item.title}を削除`}
                  onClick={() => save(items.filter(candidate => candidate.id !== item.id))}>削除</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form className="flex flex-wrap gap-2 mt-3" onSubmit={e => { e.preventDefault(); handleAdd(); }}>
          <input type="time" className="border border-gray-300 rounded-lg px-3 py-2 text-sm" aria-label="予定時刻"
            value={time} onChange={e => setTime(e.target.value)} />
          <input className="flex-1 min-w-40 border border-gray-300 rounded-lg px-3 py-2 text-sm" aria-label="内容"
            placeholder="例: 受付開始" value={title} onChange={e => setTitle(e.target.value)} />
          <button className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white text-sm font-bold px-4 py-2 rounded-lg"
            disabled={!time || !title.trim()}>追加</button>
        </form>
      )}
    </section>
  );
}
