import { useState } from 'react';
import { useStore } from '../store/useStore';
import type { Fencer } from '../types';

/** 朝の点呼。所属ごとに到着と欠席を記録する。 */
export default function AttendancePanel({ fencers }: { fencers: Fencer[] }) {
  const { updateFencer, updateFencers } = useStore();
  const [onlyMissing, setOnlyMissing] = useState(false);
  const isMissing = (fencer: Fencer) => !fencer.arrived && !fencer.absent;

  const clubs = new Map<string, Fencer[]>();
  fencers.forEach(fencer => {
    const club = fencer.club || '所属なし';
    clubs.set(club, [...(clubs.get(club) ?? []), fencer]);
  });

  return (
    <details className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
      <summary className="text-lg font-bold text-gray-800 cursor-pointer">
        点呼
        <span className="ml-3 text-sm font-normal text-gray-500">
          到着 {fencers.filter(f => f.arrived).length} / 欠席 {fencers.filter(f => f.absent).length} / 未確認 {fencers.filter(isMissing).length}
        </span>
      </summary>
      <p className="text-xs text-gray-400 mt-2">欠席にした選手は、組み合わせを作るときに除かれます。未確認の選手は除かれません。</p>
      <label className="flex items-center gap-2 text-sm text-gray-600 my-3">
        <input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} />
        未確認のみ表示
      </label>
      <div className="space-y-4">
        {[...clubs].sort(([a], [b]) => a.localeCompare(b, 'ja')).map(([club, members]) => {
          const shown = onlyMissing ? members.filter(isMissing) : members;
          if (shown.length === 0) return null;
          return (
            <section key={club}>
              <div className="flex items-center justify-between border-b border-gray-200 pb-1">
                <h3 className="text-sm font-bold text-gray-700">{club}</h3>
                {members.some(isMissing) && (
                  <button className="text-xs text-blue-600 py-1"
                    onClick={() => updateFencers(members.filter(isMissing).map(f => f.id), { arrived: true })}>
                    未確認の{members.filter(isMissing).length}名を到着にする
                  </button>
                )}
              </div>
              <ul>
                {shown.map(fencer => (
                  <li key={fencer.id} className="flex items-center gap-2 py-1.5 text-sm">
                    <span className={`flex-1 ${fencer.absent ? 'line-through text-gray-400' : 'text-gray-800'}`}>
                      {fencer.lastName}{fencer.firstName}
                    </span>
                    <button aria-pressed={!!fencer.arrived}
                      className={`text-xs px-3 py-1.5 rounded-lg border ${fencer.arrived ? 'bg-green-600 border-green-600 text-white' : 'border-gray-300 text-gray-600'}`}
                      onClick={() => updateFencer(fencer.id, { arrived: !fencer.arrived, absent: false })}>到着</button>
                    <button aria-pressed={!!fencer.absent}
                      className={`text-xs px-3 py-1.5 rounded-lg border ${fencer.absent ? 'bg-red-600 border-red-600 text-white' : 'border-gray-300 text-gray-600'}`}
                      onClick={() => updateFencer(fencer.id, { absent: !fencer.absent, arrived: false })}>欠席</button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </details>
  );
}
