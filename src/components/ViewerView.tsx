import { useState, useEffect, useCallback } from 'react';
import { useStore, useTournament, categoryLabel } from '../store/useStore';
import { calcGlobalStats, applyAdvancement, calcPoolStats, countPoolEntrants, getBoutOrder, calcOverallRankings, isPoolComplete } from '../utils/ranking';
import type { Pool, Fencer, Bout, DEMatch } from '../types';

/** 星取表のある試合を開く。団体の星取り方式以外では使わない。 */
type SheetTarget = Pick<Bout, 'fencerAId' | 'fencerBId' | 'teamBouts'> | DEMatch;
import LoginModal from './LoginModal';
import Footer from './Footer';
import TeamSheet from './TeamSheet';
import { ActiveCalls } from './EventCalls';
import CaptchaWidget from './CaptchaWidget';
import { isCaptchaConfigured } from '../lib/captcha';

// ── フェイユ・ド・プール ───────────────────────────────────────────────
function getCellResult(rowId: string, colId: string, bouts: Bout[]): string | null {
  const bout = bouts.find(b =>
    (b.fencerAId === rowId && b.fencerBId === colId) ||
    (b.fencerAId === colId && b.fencerBId === rowId)
  );
  if (!bout || bout.winner === null) return null;
  const isRowA = bout.fencerAId === rowId;
  const rowWon = (isRowA && bout.winner === 'A') || (!isRowA && bout.winner === 'B');
  const rowScore = isRowA ? bout.scoreA : bout.scoreB;
  return rowWon
    ? (rowScore !== null ? `V${rowScore}` : 'V')
    : (rowScore !== null ? String(rowScore) : 'D');
}

function FeuilleDePoule({ pool, fencers }: { pool: Pool; fencers: Fencer[] }) {
  const poolFencers = pool.fencerIds
    .map(id => fencers.find(f => f.id === id))
    .filter(Boolean) as Fencer[];
  const statsMap = calcPoolStats(pool, pool.fencerIds);
  const withdrawn = pool.withdrawnFencerIds ?? [];

  return (
    <div className="overflow-x-auto">
      <table className="border-collapse text-xs w-full min-w-max">
        <thead>
          <tr className="bg-gray-800 text-white">
            <th className="border border-gray-600 px-2 py-1.5 text-left font-normal w-6">#</th>
            <th className="border border-gray-600 px-3 py-1.5 text-left font-normal min-w-28">選手名</th>
            {poolFencers.map((_, i) => (
              <th key={i} className="border border-gray-600 w-10 text-center font-normal py-1.5">{i + 1}</th>
            ))}
            <th className="border border-gray-600 w-8 text-center font-bold py-1.5">V</th>
            <th className="border border-gray-600 w-14 text-center font-bold py-1.5">V/M</th>
            <th className="border border-gray-600 w-8 text-center font-bold py-1.5">TS</th>
            <th className="border border-gray-600 w-8 text-center font-bold py-1.5">TR</th>
            <th className="border border-gray-600 w-10 text-center font-bold py-1.5">Ind</th>
            <th className="border border-gray-600 w-8 text-center font-bold py-1.5">Pl</th>
          </tr>
        </thead>
        <tbody>
          {poolFencers.map((rowFencer, rowIdx) => {
            const stats = statsMap.get(rowFencer.id);
            const isWithdrawn = withdrawn.includes(rowFencer.id);
            return (
              <tr key={rowFencer.id} className={`even:bg-gray-50 ${isWithdrawn ? 'opacity-50' : ''}`}>
                <td className="border border-gray-200 px-2 py-1.5 text-gray-400 text-center">{rowIdx + 1}</td>
                <td className="border border-gray-200 px-3 py-1.5 font-medium text-gray-800 whitespace-nowrap">
                  <span>{rowFencer.lastName}{rowFencer.firstName}</span>
                  {rowFencer.club && (
                    <span className="text-gray-400 font-normal ml-1">({rowFencer.club})</span>
                  )}
                  {isWithdrawn && (
                    <span className="ml-1 text-xs text-red-500 font-bold">棄権</span>
                  )}
                </td>
                {poolFencers.map((colFencer, colIdx) => {
                  if (rowIdx === colIdx) {
                    return <td key={colFencer.id} className="border border-gray-200 bg-gray-800 w-10 h-7" />;
                  }
                  // 棄権選手との対戦はノーカウント表示
                  if (withdrawn.includes(colFencer.id) || isWithdrawn) {
                    return (
                      <td key={colFencer.id} className="border border-gray-200 w-10 text-center py-1.5 text-gray-300 text-xs">
                        ―
                      </td>
                    );
                  }
                  const result = getCellResult(rowFencer.id, colFencer.id, pool.bouts);
                  const isVictory = result?.startsWith('V');
                  return (
                    <td
                      key={colFencer.id}
                      className={`border border-gray-200 w-10 text-center py-1.5 ${
                        isVictory ? 'text-blue-700 font-bold' : 'text-gray-600'
                      }`}
                    >
                      {result ?? ''}
                    </td>
                  );
                })}
                <td className="border border-gray-200 text-center font-bold text-gray-700 py-1.5">
                  {isWithdrawn ? '―' : (stats?.victories ?? 0)}
                </td>
                <td className="border border-gray-200 text-center text-gray-600 py-1.5">
                  {isWithdrawn ? '―' : (stats?.vm.toFixed(3) ?? '0.000')}
                </td>
                <td className="border border-gray-200 text-center text-gray-600 py-1.5">
                  {isWithdrawn ? '―' : (stats?.touchesScored ?? 0)}
                </td>
                <td className="border border-gray-200 text-center text-gray-600 py-1.5">
                  {isWithdrawn ? '―' : (stats?.touchesReceived ?? 0)}
                </td>
                <td className={`border border-gray-200 text-center font-medium py-1.5 ${
                  isWithdrawn ? 'text-gray-300' : (stats?.indicator ?? 0) >= 0 ? 'text-green-700' : 'text-red-600'
                }`}>
                  {isWithdrawn ? '―' : (stats ? ((stats.indicator >= 0 ? '+' : '') + stats.indicator) : '0')}
                </td>
                <td className="border border-gray-200 text-center font-bold text-blue-700 py-1.5">
                  {isWithdrawn ? '―' : (stats?.poolRank ?? '—')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── 試合順序 ─────────────────────────────────────────────────────────
function BoutSchedule({ pool, fencers, onOpenSheet }: { pool: Pool; fencers: Fencer[]; onOpenSheet: (target: SheetTarget) => void }) {
  const poolFencers = pool.fencerIds
    .map(id => fencers.find(f => f.id === id))
    .filter(Boolean) as Fencer[];
  const order = getBoutOrder(poolFencers.length);

  if (order.length === 0) return null;

  const getFencerName = (idx: number) => {
    const f = poolFencers[idx - 1];
    return f ? `${f.lastName}${f.firstName}` : `選手${idx}`;
  };

  const getBoutResult = (aIdx: number, bIdx: number) => {
    const fA = poolFencers[aIdx - 1];
    const fB = poolFencers[bIdx - 1];
    if (!fA || !fB) return null;
    const bout = pool.bouts.find(b =>
      (b.fencerAId === fA.id && b.fencerBId === fB.id) ||
      (b.fencerAId === fB.id && b.fencerBId === fA.id)
    );
    if (!bout || bout.winner === null) return null;
    const isAFirst = bout.fencerAId === fA.id;
    const aScore = isAFirst ? bout.scoreA : bout.scoreB;
    const bScore = isAFirst ? bout.scoreB : bout.scoreA;
    const aWon = (isAFirst && bout.winner === 'A') || (!isAFirst && bout.winner === 'B');
    return { aScore, bScore, aWon, bout };
  };

  return (
    <div className="mt-4 border-t border-gray-100 pt-4">
      <p className="text-xs font-semibold text-gray-500 mb-2">試合順序</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5">
        {order.map(([a, b], i) => {
          const result = getBoutResult(a, b);
          return (
            <div
              key={i}
              className={`flex items-center gap-2 text-xs px-2 py-1.5 rounded-lg ${
                result ? 'bg-gray-50' : 'bg-white border border-gray-100'
              }`}
            >
              <span className="text-gray-400 w-10 shrink-0 font-mono">#{i + 1}</span>
              <span className={`font-medium ${result?.aWon ? 'text-blue-700' : 'text-gray-700'}`}>
                {a}. {getFencerName(a)}
              </span>
              {result ? (
                <span className="text-gray-500 font-bold px-1">
                  {result.aWon ? `V${result.aScore}` : result.aScore}
                  {' - '}
                  {!result.aWon ? `V${result.bScore}` : result.bScore}
                </span>
              ) : (
                <span className="text-gray-300 px-1">vs</span>
              )}
              <span className={`font-medium ${!result?.aWon && result ? 'text-blue-700' : 'text-gray-700'}`}>
                {b}. {getFencerName(b)}
              </span>
              {result?.bout.teamBouts && (
                <button className="ml-auto text-blue-600 underline shrink-0" onClick={() => onOpenSheet(result.bout)}>星取表</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── DEブラケット図 ────────────────────────────────────────────────────
const MATCH_H  = 56;  // 試合カード高さ px
const MATCH_W  = 168; // 試合カード幅 px
const COL_GAP  = 40;  // ラウンド間コネクタ幅 px

function roundLabel(round: number, maxRound: number): string {
  if (round === maxRound) return '決勝';
  if (round === maxRound - 1) return '準決勝';
  if (round === maxRound - 2) return '準々決勝';
  return `Round ${round}`;
}

function DEMatchCard({
  match, fname, onOpenSheet,
}: { match: DEMatch; fname: (id: string | null) => string; onOpenSheet: (target: SheetTarget) => void }) {
  const nameA = match.fencerAId ? fname(match.fencerAId) || 'TBD' : 'TBD';
  const nameB = match.fencerBId ? fname(match.fencerBId) || 'TBD' : 'TBD';
  const hasResult = match.winner !== null;

  return (
    <div className="relative bg-white border border-gray-200 rounded-lg overflow-hidden shadow-sm text-xs" style={{ width: MATCH_W, height: MATCH_H }}>
      {match.teamBouts && (
        <button className="absolute inset-0 w-full h-full rounded-lg ring-inset hover:ring-2 ring-blue-400" aria-label={`${nameA} 対 ${nameB}の星取表`} title="星取表を表示" onClick={() => onOpenSheet(match)} />
      )}
      {/* 上段: 選手A */}
      <div className={`flex items-center justify-between px-2 border-b border-gray-100 ${match.winner === 'A' ? 'bg-blue-50' : ''}`} style={{ height: MATCH_H / 2 }}>
        <span className={`truncate flex-1 min-w-0 ${match.winner === 'A' ? 'font-bold text-blue-800' : 'text-gray-700'} ${!match.fencerAId ? 'text-gray-300 italic' : ''}`}>
          {nameA}
        </span>
        {hasResult && (
          <span className={`ml-1 shrink-0 font-bold tabular-nums ${match.winner === 'A' ? 'text-blue-800' : 'text-gray-400'}`}>
            {match.pBlackSide === 'A' ? 'P黒' : match.scoreA ?? '-'}
          </span>
        )}
      </div>
      {/* 下段: 選手B */}
      <div className={`flex items-center justify-between px-2 ${match.winner === 'B' ? 'bg-blue-50' : ''}`} style={{ height: MATCH_H / 2 }}>
        <span className={`truncate flex-1 min-w-0 ${match.winner === 'B' ? 'font-bold text-blue-800' : 'text-gray-700'} ${!match.fencerBId ? 'text-gray-300 italic' : ''}`}>
          {nameB}
        </span>
        {hasResult && (
          <span className={`ml-1 shrink-0 font-bold tabular-nums ${match.winner === 'B' ? 'text-blue-800' : 'text-gray-400'}`}>
            {match.pBlackSide === 'B' ? 'P黒' : match.scoreB ?? '-'}
          </span>
        )}
      </div>
    </div>
  );
}

function DEBracketView({ deMatches, fname, onOpenSheet }: {
  deMatches: DEMatch[];
  fname: (id: string | null) => string;
  onOpenSheet: (target: SheetTarget) => void;
}) {
  const mainMatches = deMatches.filter(m => !m.isThirdPlace && m.classificationLevel === undefined);
  const thirdPlace  = deMatches.find(m => m.isThirdPlace);
  const classificationMatches = deMatches.filter(m => m.classificationLevel !== undefined);
  const classificationLevels = [...new Set(classificationMatches.map(match => match.classificationLevel!))]
    .sort((a, b) => a - b);

  if (mainMatches.length === 0) return null;

  const maxRound = mainMatches.reduce((mx, m) => Math.max(mx, m.round), 0);
  const r1Count  = mainMatches.filter(m => m.round === 1).length;
  const totalH   = r1Count * MATCH_H;
  const totalW   = maxRound * MATCH_W + (maxRound - 1) * COL_GAP;

  const matchCenter = (round: number, pos: number) =>
    (pos + 0.5) * Math.pow(2, round - 1) * MATCH_H;
  const colLeft = (round: number) => (round - 1) * (MATCH_W + COL_GAP);

  return (
    <div className="overflow-x-auto pb-2 print:overflow-visible">
      <div className="relative" style={{ width: totalW, height: totalH }}>
        {/* コネクタ線 */}
        <svg
          className="absolute inset-0 pointer-events-none"
          width={totalW}
          height={totalH}
          style={{ overflow: 'visible' }}
        >
          {mainMatches
            .filter(m => m.round < maxRound)
            .map(m => {
              const cy = matchCenter(m.round, m.position);
              const nextCy = matchCenter(m.round + 1, Math.floor(m.position / 2));
              const x1 = colLeft(m.round) + MATCH_W;
              const midX = x1 + COL_GAP / 2;
              const x2 = colLeft(m.round + 1);
              return (
                <path
                  key={m.id}
                  d={`M ${x1} ${cy} H ${midX} V ${nextCy} H ${x2}`}
                  fill="none"
                  stroke="#D1D5DB"
                  strokeWidth={1.5}
                />
              );
            })}
        </svg>

        {/* 試合カード */}
        {mainMatches.map(m => {
          const cy  = matchCenter(m.round, m.position);
          const top = cy - MATCH_H / 2;
          const left = colLeft(m.round);
          return (
            <div key={m.id} className="absolute" style={{ left, top }}>
              <DEMatchCard match={m} fname={fname} onOpenSheet={onOpenSheet} />
            </div>
          );
        })}
      </div>

      {/* 3位決定戦 */}
      {thirdPlace && (
        <div className="mt-5 pt-4 border-t border-gray-100">
          <p className="text-xs font-semibold text-gray-400 mb-2">3位決定戦</p>
          <DEMatchCard match={thirdPlace} fname={fname} onOpenSheet={onOpenSheet} />
        </div>
      )}

      {classificationLevels.map(level => {
        const levelMatches = classificationMatches.filter(match => match.classificationLevel === level);
        const roundCount = Math.max(...levelMatches.map(match => match.classificationRound ?? match.round));
        return (
          <div key={level} className="mt-5 pt-4 border-t border-gray-100">
            <p className="text-xs font-semibold text-gray-500 mb-3">{level / 2 + 1}-{level}位決定戦</p>
            <div className="flex gap-6 overflow-x-auto pb-2">
              {Array.from({ length: roundCount }, (_, index) => index + 1).map(classificationRound => (
                <div key={classificationRound} className="space-y-3 shrink-0">
                  <p className="text-[11px] text-gray-400 text-center">
                    {classificationRound === roundCount ? '順位確定戦' : `${classificationRound}回戦`}
                  </p>
                  {levelMatches
                    .filter(match => (match.classificationRound ?? match.round) === classificationRound)
                    .sort((a, b) => (a.placementStart ?? 0) - (b.placementStart ?? 0) || a.position - b.position)
                    .map(match => (
                      <div key={match.id}>
                        <p className="text-[10px] text-gray-400 mb-1">{match.placementStart}-{match.placementEnd}位</p>
                        <DEMatchCard match={match} fname={fname} onOpenSheet={onOpenSheet} />
                      </div>
                    ))}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── メインコンポーネント ───────────────────────────────────────────────
type Tab = 'entry' | 'pools' | 'advancement' | 'bracket' | 'results';
const ALL_TABS: Tab[] = ['entry', 'pools', 'advancement', 'bracket', 'results'];

function readTabFromHash(): Tab | null {
  const hash = window.location.hash;
  const qs = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  const tab = new URLSearchParams(qs).get('tab') as Tab | null;
  return tab && ALL_TABS.includes(tab) ? tab : null;
}

// ── 編集キー入力モーダル（審判・記録係向け、アカウント不要） ──────────
function KeyRedeemModal({ eventId, onSuccess, onClose, onOwnerLogin }: {
  eventId: string;
  onSuccess: () => void;
  onClose: () => void;
  onOwnerLogin: () => void;
}) {
  const { redeemCollabKey } = useStore();
  const user = useStore(state => state.user);
  const [keyInput, setKeyInput] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);

  const handleSubmit = async () => {
    if (!/^\d{6}$/.test(keyInput)) { setError('6桁の数字を入力してください'); return; }
    if (!user && !captchaToken) { setError('ボット対策の確認を完了してください'); return; }
    setChecking(true);
    setError('');
    const res = await redeemCollabKey(eventId, keyInput, captchaToken ?? undefined);
    setChecking(false);
    if (res.ok) onSuccess();
    else {
      setError(res.error ?? 'キーが正しくありません');
      if (!user) {
        setCaptchaToken(null);
        setCaptchaResetKey(value => value + 1);
      }
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm">
        <h3 className="font-bold text-gray-800 text-lg mb-1">編集キーを入力</h3>
        <p className="text-xs text-gray-400 mb-4">
          大会本部から共有された6桁のキーを入力すると、アカウント登録なしで結果を入力できます。
        </p>
        <input
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-lg tracking-[0.4em] text-center focus:outline-none focus:ring-2 focus:ring-blue-400"
          inputMode="numeric" maxLength={6} placeholder="123456" value={keyInput}
          autoFocus
          onChange={e => { setKeyInput(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
          onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
        />
        {!user && <CaptchaWidget onTokenChange={setCaptchaToken} resetKey={captchaResetKey} />}
        {error && <p className="text-red-500 text-xs mt-2">{error}</p>}
        <button
          disabled={checking || keyInput.length !== 6 || (!user && (!captchaToken || !isCaptchaConfigured))}
          className="mt-4 w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white rounded-lg py-2 text-sm font-bold transition-colors"
          onClick={handleSubmit}
        >
          {checking ? '確認中…' : '編集を開始'}
        </button>
        <div className="mt-3 text-center">
          <button className="text-xs text-blue-500 hover:underline" onClick={onOwnerLogin}>
            大会オーナーの方はこちら（ログイン）
          </button>
        </div>
        <button
          className="mt-3 w-full border border-gray-200 text-gray-500 rounded-lg py-1.5 text-xs hover:bg-gray-50"
          onClick={onClose}
        >
          キャンセル
        </button>
      </div>
    </div>
  );
}

export default function ViewerView() {
  const { setViewMode, closeTournament, closeEvent, openTournament, events, tournaments, user, lastUpdated, conflictWarning, dismissConflict, editorEventIds } = useStore();
  const currentEventId = useStore(s => s.currentEventId);
  const tournament = useTournament();
  const [query, setQuery] = useState('');
  const [sheetTarget, setSheetTarget] = useState<SheetTarget | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>(() => readTabFromHash() ?? 'entry');
  const [showLogin, setShowLogin] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showCatSelector, setShowCatSelector] = useState(false);

  const tournamentId = tournament?.id ?? '';
  const tournamentEventId = tournament?.eventId;
  const eventId = tournamentEventId ?? currentEventId ?? '';
  const event = events.find(e => e.id === eventId);
  const isOwner = !!user && user.id === event?.ownerId;
  const isEditor = editorEventIds.includes(eventId);
  const canEdit = isOwner || isEditor;
  const eventName = event?.name ?? tournament?.name ?? '';
  const catLabel = tournament ? tournament.name || categoryLabel(tournament) : '';

  // 同一イベント内の他カテゴリ
  const siblingCategories = event && tournament
    ? event.categoryIds
        .map(id => tournaments.find(t => t.id === id))
        .filter(Boolean)
        .filter(t => t!.id !== tournament.id) as typeof tournaments
    : [];

  const handleEditClick = () => {
    if (canEdit) setViewMode('admin');
    else setShowKeyModal(true);
  };

  // タブ変化を URL ハッシュに同期
  const updateHash = useCallback((tab: Tab) => {
    if (!tournamentId) return;
    const evtId = tournamentEventId ?? currentEventId ?? '';
    if (evtId) {
      window.location.hash = `/t/${evtId}/c/${tournamentId}?tab=${tab}`;
    } else {
      window.location.hash = `/t/${tournamentId}?tab=${tab}`;
    }
  }, [tournamentId, tournamentEventId, currentEventId]);

  useEffect(() => {
    updateHash(activeTab);
  }, [activeTab, updateHash]);

  // ブラウザの戻る/進むボタンで URL ハッシュが変化したときタブを同期
  useEffect(() => {
    const handler = () => {
      const tab = readTabFromHash();
      if (tab) setActiveTab(tab);
    };
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);

  if (!tournament) return null;

  // 共有URL コピー
  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt('URLをコピーしてください:', window.location.href);
    }
  };

  // 最終更新時刻フォーマット
  const lastUpdatedStr = lastUpdated
    ? lastUpdated.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
    : null;

  // プール統計
  const hasPools = tournament.pools.length > 0;
  const allPoolsComplete = hasPools && tournament.pools.every(isPoolComplete);
  const globalStats = hasPools ? calcGlobalStats(tournament.pools, tournament.fencers) : [];
  const advancement = tournament.poolPhase?.advancement;
  const statsWithAdv = hasPools && advancement
    ? applyAdvancement(globalStats, advancement.type, advancement.value, countPoolEntrants(tournament.pools))
    : globalStats.map(s => ({ ...s, advanced: true }));

  const fname = (id: string | null) => {
    if (!id) return '';
    const f = tournament.fencers.find(x => x.id === id);
    return f ? `${f.lastName}${f.firstName}` : '';
  };

  // 選手検索
  const queryTrimmed = query.trim();
  const hitFencers = queryTrimmed
    ? tournament.fencers.filter(f =>
        `${f.lastName}${f.firstName}`.includes(queryTrimmed) ||
        `${f.lastNameKana}${f.firstNameKana}`.includes(queryTrimmed) ||
        f.club?.includes(queryTrimmed)
      )
    : [];

  const maxRound = tournament.deMatches
    .filter(m => !m.isThirdPlace && m.classificationLevel === undefined)
    .reduce((mx, m) => Math.max(mx, m.round), 0);

  // 最終フェーズ完了判定
  const hasDEPhase = tournament.deMatches.length > 0;
  const allDEComplete = hasDEPhase &&
    tournament.deMatches.filter(m => !m.isBye).every(m => m.winner !== null);
  // 最終フェーズがDEならDE完了、プールのみならプール完了
  const finalPhaseComplete = hasDEPhase ? allDEComplete : (hasPools && allPoolsComplete);

  // DE最終順位計算 (最終フェーズがDE完了時のみ)
  const finalRankings = (hasDEPhase && allDEComplete)
    ? calcOverallRankings(tournament.deMatches, globalStats, tournament.dePhase.thirdPlace)
    : null;

  // タブ: 通過判定はプール完了後、最終順位は最終フェーズ完了後のみ
  const TABS = [
    { key: 'entry' as Tab,       label: 'エントリー',   visible: true },
    { key: 'pools' as Tab,       label: 'プール表',     visible: hasPools },
    { key: 'advancement' as Tab, label: '通過判定',     visible: allPoolsComplete },
    { key: 'bracket' as Tab,     label: 'トーナメント', visible: hasDEPhase || !hasPools },
    { key: 'results' as Tab,     label: '最終順位',     visible: finalPhaseComplete },
  ].filter(t => t.visible);

  // エントリータブ: 所属でグループ化
  const groupedByClub = tournament.fencers.reduce<Record<string, Fencer[]>>((acc, f) => {
    const key = f.club || '（所属なし）';
    if (!acc[key]) acc[key] = [];
    acc[key].push(f);
    return acc;
  }, {});
  const sortedClubs = Object.keys(groupedByClub).sort();

  return (
    <div className="min-h-screen bg-gray-50">
      {/* ヘッダー */}
      <header className="bg-slate-700 shadow print:hidden">
        <div className="max-w-6xl mx-auto px-3 py-2">
          {/* 上段: ナビ + 大会名 + アクション */}
          <div className="flex items-center gap-2 min-w-0">
            {/* 大会に戻る */}
            <button
              className="text-slate-300 hover:text-white text-sm px-1 py-1 rounded transition-colors shrink-0"
              onClick={closeTournament}
            >
              ← 大会
            </button>

            {/* ロゴ (タップでホームへ) */}
            <button
              className="text-white font-black text-lg tracking-tight shrink-0 hover:opacity-80 transition-opacity"
              onClick={closeEvent}
              title="ホームへ"
            >
              Fencing<span className="text-slate-300">Draw</span>
            </button>

            {/* 大会名 + カテゴリ (sm以上) */}
            <div className="min-w-0 hidden sm:block ml-1">
              <span className="text-slate-200 text-xs font-medium truncate block leading-tight">{eventName}</span>
              <span className="text-slate-400 text-xs truncate block leading-tight">{catLabel}</span>
            </div>

            {/* カテゴリ切替 */}
            {siblingCategories.length > 0 && (
              <div className="relative hidden md:block">
                <button
                  className="text-xs border border-slate-500 text-slate-300 hover:text-white px-2 py-1 rounded transition-colors"
                  onClick={() => setShowCatSelector(v => !v)}
                >
                  ▼ 他
                </button>
                {showCatSelector && (
                  <div className="absolute top-full left-0 mt-1 bg-white rounded-xl shadow-xl border border-gray-100 py-1 z-50 min-w-40">
                    {siblingCategories.map(cat => (
                      <button
                        key={cat.id}
                        className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-blue-50 transition-colors"
                        onClick={() => { openTournament(cat.id); setShowCatSelector(false); }}
                      >
                        {cat.name || categoryLabel(cat)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 右側アクション */}
            <div className="flex items-center gap-1.5 ml-auto flex-wrap justify-end">
              {/* 最終更新時刻 */}
              {lastUpdatedStr && (
                <span className="text-xs text-slate-400 hidden sm:inline whitespace-nowrap">
                  最終更新 {lastUpdatedStr}
                </span>
              )}
              {/* 共有ボタン */}
              <button
                className="text-xs px-2.5 py-1 rounded border border-slate-500 text-slate-300 hover:text-white hover:border-slate-300 transition-colors"
                onClick={handleShare}
                title="このページのURLをコピー"
              >
                {copied ? '✓ コピー済み' : '共有'}
              </button>
              {/* 印刷ボタン */}
              <button
                className="inline-flex items-center text-xs px-1.5 sm:px-2.5 py-1 rounded border border-slate-500 text-slate-300 hover:text-white hover:border-slate-300 transition-colors whitespace-nowrap"
                onClick={() => window.print()}
                title="印刷（プール表・トーナメント）"
              ><span className="hidden sm:inline">🖨&nbsp;</span>印刷</button>
              {/* 編集ボタン: 編集権があれば管理モードへ、なければ編集キー入力へ */}
              <button
                className={`text-xs px-2.5 py-1 rounded border transition-colors font-medium ${
                  canEdit
                    ? 'border-blue-400 text-blue-300 hover:bg-blue-600 hover:text-white hover:border-blue-600'
                    : 'border-slate-500 text-slate-400 hover:text-slate-200'
                }`}
                onClick={handleEditClick}
                title={canEdit ? '管理モードへ切替' : '編集キーを入力して編集'}
              >
                {canEdit ? '✎ 編集' : '🔑 編集'}
              </button>
            </div>
          </div>

          {/* 下段: 検索 + 更新時刻 (モバイル) */}
          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="search"
              className="border border-slate-500 bg-slate-800 text-white placeholder-slate-400 rounded-lg px-3 py-1.5 text-sm w-full sm:w-56 focus:outline-none focus:ring-2 focus:ring-blue-400"
              placeholder="選手・所属で検索…"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {lastUpdatedStr && (
              <span className="text-xs text-slate-400 sm:hidden whitespace-nowrap">
                更新 {lastUpdatedStr}
              </span>
            )}
          </div>
        </div>

        {/* 競合警告バナー */}
        {conflictWarning && (
          <div className="bg-amber-500 text-white text-xs px-4 py-2 flex items-center justify-between">
            <span>⚠ 他の端末でデータが更新されました。閲覧モードに戻って再読み込みすると最新になります。</span>
            <button className="ml-3 font-bold hover:opacity-80" onClick={dismissConflict}>×</button>
          </div>
        )}

        {/* タブ */}
        <div className="max-w-6xl mx-auto px-4 pb-1 flex gap-1 overflow-x-auto scrollbar-hide print:hidden">
          {TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`px-4 py-1.5 rounded-t-lg text-sm font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.key ? 'bg-white text-slate-800' : 'text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6">
        <ActiveCalls event={event} />
        {sheetTarget && (
          <TeamSheet
            format={tournament.teamMatchFormat ?? 'relay'} bouts={sheetTarget.teamBouts}
            teamA={tournament.fencers.find(f => f.id === sheetTarget.fencerAId)}
            teamB={tournament.fencers.find(f => f.id === sheetTarget.fencerBId)}
            onClose={() => setSheetTarget(null)}
          />
        )}

        {/* 検索結果パネル */}
        {queryTrimmed && (
          <div className="mb-6 bg-yellow-50 border border-yellow-200 rounded-2xl p-4">
            <h2 className="font-bold text-yellow-800 mb-3">
              「{queryTrimmed}」({hitFencers.length}名)
            </h2>
            {hitFencers.length === 0 ? (
              <p className="text-yellow-600 text-sm">一致する選手が見つかりません</p>
            ) : (
              hitFencers.map(f => {
                const pool = tournament.pools.find(p => p.fencerIds.includes(f.id));
                const stat = statsWithAdv.find(s => s.fencerId === f.id);
                const deMatchesForFencer = tournament.deMatches.filter(
                  m => m.fencerAId === f.id || m.fencerBId === f.id
                );
                const withdrawn = pool?.withdrawnFencerIds ?? [];
                const isWithdrawn = withdrawn.includes(f.id);

                // プール内の個別対戦結果
                const poolBouts = pool ? pool.bouts.filter(b =>
                  (b.fencerAId === f.id || b.fencerBId === f.id) &&
                  !withdrawn.includes(b.fencerAId) && !withdrawn.includes(b.fencerBId)
                ) : [];

                return (
                  <div key={f.id} className="mb-4 last:mb-0 bg-white rounded-xl p-4 border border-yellow-100">
                    <div className="flex flex-wrap items-center gap-3 mb-3">
                      <span className="font-bold text-gray-800 text-lg">{f.lastName}{f.firstName}</span>
                      {f.lastNameKana && (
                        <span className="text-gray-400 text-sm">{f.lastNameKana}{f.firstNameKana}</span>
                      )}
                      {f.club && <span className="text-xs bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full">{f.club}</span>}
                      {isWithdrawn && <span className="text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded-full font-bold">棄権</span>}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm mb-3">
                      <div className="bg-gray-50 rounded-lg p-2 text-center">
                        <div className="text-xs text-gray-400 mb-0.5">プール</div>
                        <div className="font-bold text-gray-700">{pool ? `P${pool.index + 1}` : '－'}</div>
                      </div>
                      <div className="bg-gray-50 rounded-lg p-2 text-center">
                        <div className="text-xs text-gray-400 mb-0.5">総合順位</div>
                        <div className="font-bold text-gray-700">{stat?.globalRank ?? '－'}</div>
                      </div>
                      <div className="bg-gray-50 rounded-lg p-2 text-center">
                        <div className="text-xs text-gray-400 mb-0.5">通過</div>
                        <div className={`font-bold ${isWithdrawn ? 'text-red-500' : stat?.advanced ? 'text-blue-600' : 'text-gray-400'}`}>
                          {isWithdrawn ? '棄権' : stat ? (stat.advanced ? '通過' : '除外') : '－'}
                        </div>
                      </div>
                      <div className="bg-gray-50 rounded-lg p-2 text-center">
                        <div className="text-xs text-gray-400 mb-0.5">勝率</div>
                        <div className="font-bold text-gray-700">{stat ? stat.vm.toFixed(3) : '－'}</div>
                      </div>
                    </div>

                    {/* プール対戦結果（個別） */}
                    {poolBouts.length > 0 && (
                      <div className="mb-3">
                        <p className="text-xs text-gray-500 mb-1.5 font-medium">プール対戦結果</p>
                        <div className="space-y-1">
                          {poolBouts.map(b => {
                            const isA = b.fencerAId === f.id;
                            const oppId = isA ? b.fencerBId : b.fencerAId;
                            const myScore = isA ? b.scoreA : b.scoreB;
                            const opScore = isA ? b.scoreB : b.scoreA;
                            const won = b.winner === (isA ? 'A' : 'B');
                            const done = b.winner !== null;
                            return (
                              <div key={b.id} className={`flex items-center gap-2 text-xs px-2 py-1.5 rounded-lg ${done ? (won ? 'bg-blue-50' : 'bg-red-50') : 'bg-gray-50'}`}>
                                {done ? (
                                  <span className={`font-bold w-4 ${won ? 'text-blue-600' : 'text-red-500'}`}>{won ? 'V' : 'D'}</span>
                                ) : (
                                  <span className="text-gray-300 w-4">―</span>
                                )}
                                <span className="text-gray-600 flex-1">vs {fname(oppId)}</span>
                                {done && (
                                  <span className={`font-mono font-bold ${won ? 'text-blue-600' : 'text-red-500'}`}>
                                    {myScore ?? '-'} - {opScore ?? '-'}
                                  </span>
                                )}
                                {!done && <span className="text-gray-300 text-xs">未消化</span>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {deMatchesForFencer.length > 0 && (
                      <div>
                        <p className="text-xs text-gray-500 mb-1 font-medium">トーナメント</p>
                        <div className="space-y-1">
                          {deMatchesForFencer.filter(m => !m.isBye).map(m => {
                            const isA = m.fencerAId === f.id;
                            const opponent = fname(isA ? m.fencerBId : m.fencerAId);
                            const myScore = isA ? m.scoreA : m.scoreB;
                            const opScore = isA ? m.scoreB : m.scoreA;
                            const won = m.winner === (isA ? 'A' : 'B');
                            const label = m.isThirdPlace
                              ? '3位決定戦'
                              : m.classificationLevel !== undefined
                                ? `${m.placementStart}-${m.placementEnd}位決定`
                                : roundLabel(m.round, maxRound);
                            return (
                              <div key={m.id} className={`text-xs flex items-center gap-2 px-2 py-1 rounded ${won ? 'bg-blue-50' : 'bg-gray-50'}`}>
                                <span className="text-gray-400 w-16 shrink-0">{label}</span>
                                <span className={won ? 'text-blue-600 font-bold' : 'text-gray-400'}>{won ? '勝' : '負'}</span>
                                <span className="text-gray-600">vs {opponent || 'TBD'}</span>
                                {m.winner && (
                                  <span className="ml-auto text-gray-500">{myScore ?? '-'} - {opScore ?? '-'}</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* ── エントリータブ ─────────────────────────── */}
        {activeTab === 'entry' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-gray-800">エントリー選手</h2>
                <p className="text-sm text-gray-500">
                  {tournament.weapon} {tournament.gender}
                  {tournament.format === '団体' && ' 団体'}
                  {' · '}{tournament.ageCategory}
                  {tournament.ageCategory === 'その他' && tournament.ageCategoryCustom ? `（${tournament.ageCategoryCustom}）` : ''}
                  {' · '}{tournament.fencers.length}{tournament.format === '団体' ? 'チーム' : '名'}
                </p>
              </div>
              <p className="text-xs text-gray-400">{tournament.date.replace(/-/g, '/')}</p>
            </div>

            {tournament.fencers.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-xl p-12 text-center text-gray-400">
                <p>選手がまだ登録されていません</p>
              </div>
            ) : (
              <div className="space-y-4">
                {sortedClubs.map(club => (
                  <div key={club} className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                    <div className="bg-slate-600 px-4 py-2 flex items-center justify-between">
                      <h3 className="text-white font-bold text-sm">{club}</h3>
                      <span className="text-slate-300 text-xs">{groupedByClub[club].length}名</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-100 text-gray-500 text-xs bg-gray-50">
                            <th className="px-3 py-2 text-left font-medium">氏名</th>
                            <th className="px-3 py-2 text-left font-medium hidden sm:table-cell">ふりがな</th>
                            <th className="px-3 py-2 text-left font-medium hidden sm:table-cell">学年</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupedByClub[club].map(f => (
                            <tr key={f.id} className="border-b border-gray-50 hover:bg-gray-50">
                              <td className="px-3 py-2 font-medium text-gray-800">
                                {f.lastName}{f.firstName}
                                {tournament.format === '団体' && !!f.members?.length && (
                                  <span className="block text-xs font-normal text-gray-500">{f.members.join('・')}</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-gray-400 text-xs hidden sm:table-cell">
                                {f.lastNameKana}{f.firstNameKana}
                              </td>
                              <td className="px-3 py-2 text-gray-400 text-xs hidden sm:table-cell">
                                {f.grade ?? ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── プール表タブ ─────────────────────────── */}
        {activeTab === 'pools' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-gray-800">プール表</h2>
              {!allPoolsComplete && (
                <span className="text-xs bg-amber-100 text-amber-700 px-3 py-1 rounded-full font-medium">
                  試合進行中 — 結果は随時更新されます
                </span>
              )}
            </div>
            {!hasPools ? (
              <div className="bg-white border border-gray-200 rounded-xl p-12 text-center text-gray-400">
                <p className="font-medium mb-1">プールはまだ作成されていません</p>
                <p className="text-xs">管理画面で「組み合わせを作成」してください</p>
              </div>
            ) : (
              tournament.pools.map(pool => (
                <div key={pool.id} className="pool-card bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                  <div className="bg-slate-600 px-4 py-2 flex items-center justify-between">
                    <h3 className="text-white font-bold">プール {pool.index + 1}</h3>
                    <span className="text-slate-300 text-xs">{pool.fencerIds.length}名</span>
                  </div>
                  <div className="p-3 sm:p-4">
                    <FeuilleDePoule pool={pool} fencers={tournament.fencers} />
                    <BoutSchedule pool={pool} fencers={tournament.fencers} onOpenSheet={setSheetTarget} />
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ── 通過判定タブ（プール戦完了後のみ表示） ─ */}
        {activeTab === 'advancement' && (
          <div>
            <h2 className="text-lg font-bold text-gray-800 mb-4">通過判定</h2>
            {!allPoolsComplete ? (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-8 text-center text-amber-700">
                <p className="font-medium mb-1">プール戦が進行中です</p>
                <p className="text-sm">全試合が終了すると通過判定が表示されます</p>
              </div>
            ) : (
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 text-gray-600 bg-gray-50">
                        <th className="px-3 py-2 text-center">順位</th>
                        <th className="px-3 py-2 text-left">氏名</th>
                        <th className="px-3 py-2 text-left hidden sm:table-cell">所属</th>
                        <th className="px-3 py-2 text-center">勝率</th>
                        <th className="px-3 py-2 text-center hidden sm:table-cell">指数</th>
                        <th className="px-3 py-2 text-center hidden sm:table-cell">得点</th>
                        <th className="px-3 py-2 text-center">判定</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...statsWithAdv].sort((a, b) => a.globalRank - b.globalRank).map(s => {
                        const f = tournament.fencers.find(x => x.id === s.fencerId);
                        return (
                          <tr key={s.fencerId} className={`border-b border-gray-50 ${s.advanced ? 'bg-blue-50' : 'opacity-50'}`}>
                            <td className="px-3 py-2 text-center font-bold text-gray-700">{s.globalRank}</td>
                            <td className="px-3 py-2 font-medium text-gray-800">
                              {f ? `${f.lastName}${f.firstName}` : ''}
                              {s.withdrawn && <span className="text-xs text-red-500 ml-1">棄権</span>}
                            </td>
                            <td className="px-3 py-2 text-gray-500 text-xs hidden sm:table-cell">{f?.club}</td>
                            <td className="px-3 py-2 text-center">{s.vm.toFixed(3)}</td>
                            <td className="px-3 py-2 text-center hidden sm:table-cell">{s.indicator >= 0 ? '+' : ''}{s.indicator}</td>
                            <td className="px-3 py-2 text-center hidden sm:table-cell">{s.touchesScored}</td>
                            <td className="px-3 py-2 text-center">
                              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                                s.withdrawn ? 'bg-red-100 text-red-500' :
                                s.advanced ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-400'
                              }`}>
                                {s.withdrawn ? '棄権' : s.advanced ? '通過' : '除外'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── トーナメントタブ ──────────────────────── */}
        {activeTab === 'bracket' && (
          <div>
            <h2 className="text-lg font-bold text-gray-800 mb-4">トーナメント</h2>
            {tournament.deMatches.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-xl p-12 text-center text-gray-400">
                <p className="font-medium mb-1">トーナメント組み合わせはまだ作成されていません</p>
                <p className="text-xs">プール戦完了後に管理画面で作成されます</p>
              </div>
            ) : (
              <DEBracketView deMatches={tournament.deMatches} fname={fname} onOpenSheet={setSheetTarget} />
            )}
          </div>
        )}

        {/* ── 最終順位タブ ─────────────────────────── */}
        {activeTab === 'results' && (
          <div>
            <h2 className="text-lg font-bold text-gray-800 mb-4">最終順位</h2>
            {!finalPhaseComplete ? (
              <div className="bg-white border border-gray-200 rounded-xl p-12 text-center text-gray-400">
                <p className="font-medium mb-1">まだ確定していません</p>
                <p className="text-xs">全試合が終了すると最終順位が表示されます</p>
              </div>
            ) : finalRankings ? (
              /* DE結果ベースの最終順位 */
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 text-gray-600 bg-gray-50">
                        <th className="px-3 py-2 text-center">順位</th>
                        <th className="px-3 py-2 text-left">氏名</th>
                        <th className="px-3 py-2 text-left hidden sm:table-cell">ふりがな</th>
                        <th className="px-3 py-2 text-left">所属</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...finalRankings].sort((a, b) => a.finalRank - b.finalRank).map(r => {
                        const f = tournament.fencers.find(x => x.id === r.fencerId);
                        const bg = r.finalRank === 1 ? 'bg-yellow-50' : r.finalRank === 2 ? 'bg-gray-50' : r.finalRank === 3 ? 'bg-orange-50' : '';
                        return (
                          <tr key={r.fencerId} className={`border-b border-gray-50 ${bg}`}>
                            <td className="px-3 py-2 text-center font-bold text-gray-700">{r.finalRank}</td>
                            <td className="px-3 py-2 font-medium text-gray-800">
                              {f ? `${f.lastName}${f.firstName}` : ''}
                              {r.withdrawn && <span className="text-xs text-red-500 ml-1">棄権</span>}
                            </td>
                            <td className="px-3 py-2 text-gray-400 text-xs hidden sm:table-cell">
                              {f ? `${f.lastNameKana}${f.firstNameKana}` : ''}
                            </td>
                            <td className="px-3 py-2 text-gray-500 text-xs">{f?.club}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              /* プール最終順位 (DEなし) */
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 text-gray-600 bg-gray-50">
                        <th className="px-3 py-2 text-center">順位</th>
                        <th className="px-3 py-2 text-left">氏名</th>
                        <th className="px-3 py-2 text-left hidden sm:table-cell">ふりがな</th>
                        <th className="px-3 py-2 text-left">所属</th>
                        <th className="px-3 py-2 text-center">勝率</th>
                        <th className="px-3 py-2 text-center hidden sm:table-cell">指数</th>
                        <th className="px-3 py-2 text-center hidden sm:table-cell">得点</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...statsWithAdv].sort((a, b) => a.globalRank - b.globalRank).map(s => {
                        const f = tournament.fencers.find(x => x.id === s.fencerId);
                        const bg = s.globalRank === 1 ? 'bg-yellow-50' : s.globalRank === 2 ? 'bg-gray-50' : s.globalRank === 3 ? 'bg-orange-50' : '';
                        return (
                          <tr key={s.fencerId} className={`border-b border-gray-50 ${bg}`}>
                            <td className="px-3 py-2 text-center font-bold text-gray-700">{s.globalRank}</td>
                            <td className="px-3 py-2 font-medium text-gray-800">
                              {f ? `${f.lastName}${f.firstName}` : ''}
                              {s.withdrawn && <span className="text-xs text-red-500 ml-1">棄権</span>}
                            </td>
                            <td className="px-3 py-2 text-gray-400 text-xs hidden sm:table-cell">
                              {f ? `${f.lastNameKana}${f.firstNameKana}` : ''}
                            </td>
                            <td className="px-3 py-2 text-gray-500 text-xs">{f?.club}</td>
                            <td className="px-3 py-2 text-center">{s.vm.toFixed(3)}</td>
                            <td className="px-3 py-2 text-center hidden sm:table-cell">
                              {s.indicator >= 0 ? '+' : ''}{s.indicator}
                            </td>
                            <td className="px-3 py-2 text-center hidden sm:table-cell">{s.touchesScored}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <Footer />

      {showLogin && <LoginModal onClose={() => setShowLogin(false)} />}
      {showKeyModal && (
        <KeyRedeemModal
          eventId={eventId}
          onSuccess={() => { setShowKeyModal(false); setViewMode('admin'); }}
          onClose={() => setShowKeyModal(false)}
          onOwnerLogin={() => { setShowKeyModal(false); setShowLogin(true); }}
        />
      )}
    </div>
  );
}
