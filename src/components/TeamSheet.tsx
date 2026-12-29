import { useState } from 'react';
import type { Fencer, TeamBout, TeamMatchFormat } from '../types';
import { countTeamWins, createTeamBouts, isWalkover, withWalkover } from '../utils/team';

export interface TeamSheetResult {
  teamBouts: TeamBout[];
  scoreA: number;
  scoreB: number;
  winner: 'A' | 'B' | null;
}

/** 団体戦の星取表。onSave を渡さなければ閲覧専用。 */
export default function TeamSheet({ format, teamA, teamB, bouts, onSave, onClose }: {
  format: TeamMatchFormat;
  teamA: Fencer | undefined;
  teamB: Fencer | undefined;
  bouts: TeamBout[] | undefined;
  onSave?: (result: TeamSheetResult) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TeamBout[]>(() => bouts ?? createTeamBouts(format, teamA, teamB));
  const wins = countTeamWins(draft);
  const names = { A: teamA?.lastName ?? 'チームA', B: teamB?.lastName ?? 'チームB' };
  const undecided = draft.filter(bout => bout.winner === null && (bout.memberA.trim() || bout.memberB.trim())).length;

  const update = (index: number, change: Partial<TeamBout>) =>
    setDraft(current => current.map((bout, i) => {
      if (i !== index) return bout;
      const next = { ...bout, ...change };
      // メンバーを入れて不戦勝でなくなったら、勝敗は付け直してもらう。
      return isWalkover(bout) && !isWalkover(next) ? { ...next, winner: null } : withWalkover(next);
    }));

  const save = (winner: 'A' | 'B' | null) => {
    onSave?.({ teamBouts: draft, scoreA: wins.a, scoreB: wins.b, winner });
    onClose();
  };
  const confirmable = (['A', 'B'] as const).filter(side =>
    wins.a === wins.b || (side === 'A') === (wins.a > wins.b)
  );

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 text-left" role="dialog" aria-modal="true" aria-label="星取表">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col p-5">
        <h3 className="font-bold text-gray-800 text-lg text-center">
          {names.A} <span className="text-blue-700 tabular-nums mx-2">{wins.a} - {wins.b}</span> {names.B}
        </h3>
        {onSave && <p className="text-xs text-gray-500 text-center mt-1">勝ったほうの「勝」を押してください。もう一度押すと取り消せます。</p>}
        <ol className="flex-1 overflow-y-auto my-4 space-y-2">
          {draft.map((bout, index) => (
            <li key={index} className="flex items-center gap-2">
              <span className="w-5 text-xs text-gray-400 text-right shrink-0">{index + 1}</span>
              {(['A', 'B'] as const).map(side => {
                const key = side === 'A' ? 'memberA' : 'memberB';
                const won = bout.winner === side;
                return (
                  <div key={side} className={`flex-1 min-w-0 flex items-center gap-1 ${side === 'B' ? 'flex-row-reverse' : ''}`}>
                    {onSave ? (
                      <input
                        className={`flex-1 min-w-0 border border-gray-300 rounded-lg px-2 py-2 text-sm ${won ? 'font-bold text-blue-700' : 'text-gray-800'}`}
                        aria-label={`第${index + 1}試合 ${names[side]}のメンバー`} placeholder="不在"
                        list={`team-members-${side}`} value={bout[key]}
                        onChange={e => update(index, { [key]: e.target.value })}
                      />
                    ) : (
                      <span className={`flex-1 min-w-0 truncate text-sm ${side === 'B' ? 'text-left' : 'text-right'} ${won ? 'font-bold text-blue-700' : 'text-gray-600'}`}>
                        {bout[key] || '不在'}
                      </span>
                    )}
                    {onSave ? (
                      <button
                        aria-label={`第${index + 1}試合 ${names[side]}の勝ち`} aria-pressed={won}
                        className={`w-10 h-9 shrink-0 rounded-lg border text-sm font-bold disabled:opacity-40 ${won ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-300 text-gray-500'}`}
                        disabled={!bout.memberA.trim() || !bout.memberB.trim()}
                        onClick={() => update(index, { winner: won ? null : side })}
                      >勝</button>
                    ) : (
                      <span className="w-6 shrink-0 text-center text-sm font-bold text-blue-700">{won ? '○' : ''}</span>
                    )}
                  </div>
                );
              })}
              <span className="w-10 text-xs text-gray-400 shrink-0">{isWalkover(bout) ? '不戦勝' : ''}</span>
            </li>
          ))}
        </ol>
        {(['A', 'B'] as const).map(side => (
          <datalist key={side} id={`team-members-${side}`}>
            {((side === 'A' ? teamA : teamB)?.members ?? []).map(name => <option key={name} value={name} />)}
          </datalist>
        ))}
        {onSave && undecided > 0 && <p className="text-xs text-gray-500 mb-2">未決着の対戦が{undecided}試合あります。</p>}
        {onSave && undecided === 0 && wins.a === wins.b && (
          <p className="text-xs text-amber-700 mb-2">勝数が同じです。大会の規定で勝ったチームを選んでください。</p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="border border-gray-300 text-gray-600 rounded-lg px-4 py-2 text-sm" onClick={onClose}>
            {onSave ? 'キャンセル' : '閉じる'}
          </button>
          {onSave && (
            <button className="border border-blue-300 text-blue-700 rounded-lg px-4 py-2 text-sm font-medium" onClick={() => save(null)}>途中保存</button>
          )}
          {onSave && undecided === 0 && confirmable.map(side => (
            <button key={side} className="bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-4 py-2 text-sm font-bold" onClick={() => save(side)}>
              {names[side]}の勝ちで確定
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
