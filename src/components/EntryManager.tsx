import { useState, useRef } from 'react';
import { useStore, useTournament } from '../store/useStore';
import AttendancePanel from './AttendancePanel';
import { TEAM_MATCH_FORMATS, parseMembers, parseTeamRows } from '../utils/team';
import { presentFencers } from '../utils/pooling';
import type { Fencer, Weapon, Gender, AgeCategory, TournamentFormat, PoolPhaseConfig, DEPhaseConfig, PhaseConfig, TeamMatchFormat } from '../types';
import {
  normalizeClassificationPlacements,
  toggleClassificationPlacement,
  type ClassificationLevel,
} from '../utils/classification';

function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let col = '';
  let row: string[] = [];
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuote) {
      if (ch === '"') {
        if (text[i + 1] === '"') { col += '"'; i++; }
        else inQuote = false;
      } else { col += ch; }
    } else {
      if (ch === '"') { inQuote = true; }
      else if (ch === ',') { row.push(col); col = ''; }
      else if (ch === '\n') {
        row.push(col); col = '';
        if (row.some(c => c !== '')) rows.push(row);
        row = [];
      } else { col += ch; }
    }
  }
  row.push(col);
  if (row.some(c => c !== '')) rows.push(row);
  return rows;
}

const WEAPONS: Weapon[] = ['フルーレ', 'エペ', 'サーブル'];
const GENDERS: Gender[] = ['男子', '女子', '混合'];
const AGE_CATEGORIES: AgeCategory[] = ['ベテラン', 'シニア', 'ジュニア', 'カデ', 'その他'];
const CLASSIFICATION_OPTIONS: Array<{ level: ClassificationLevel; label: string; detail: string }> = [
  { level: 4, label: '3位まで', detail: '3位・4位を決定' },
  { level: 8, label: '5-8位まで', detail: '3位決定戦に加えて5-8位を決定' },
  { level: 16, label: '9-16位まで', detail: '上位の順位決定戦もすべて実施' },
];

/** 空欄は undefined、1以上の整数でなければ null。 */
function parseSeed(value: string | undefined): number | undefined | null {
  const text = value?.trim();
  if (!text) return undefined;
  return /^[1-9]\d*$/.test(text) ? Number(text) : null;
}

function generateId() { return Math.random().toString(36).slice(2, 10); }

const emptyFencer = (): Omit<Fencer, 'id'> => ({
  lastName: '', firstName: '', lastNameKana: '', firstNameKana: '', club: '', grade: '',
});

// ── フェーズビルダー ────────────────────────────────────────────────
function PhaseBuilder({ phases, onChange }: {
  phases: PhaseConfig[];
  onChange: (phases: PhaseConfig[]) => void;
}) {
  const canDelete = phases.length > 1;

  const addPool = () => {
    const newPhase: PoolPhaseConfig = {
      id: generateId(),
      type: 'pool',
      maxPoolSize: 7,
      advancement: { type: 'percent', value: 70 },
    };
    onChange([...phases, newPhase]);
  };

  const addDE = () => {
    const newPhase: DEPhaseConfig = {
      id: generateId(),
      type: 'de',
      thirdPlace: true,
      classification: false,
      classificationPlacements: [4],
    };
    onChange([...phases, newPhase]);
  };

  const remove = (id: string) => {
    if (!canDelete) return;
    onChange(phases.filter(p => p.id !== id));
  };

  const moveUp = (idx: number) => {
    if (idx === 0) return;
    const next = [...phases];
    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    onChange(next);
  };

  const moveDown = (idx: number) => {
    if (idx === phases.length - 1) return;
    const next = [...phases];
    [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
    onChange(next);
  };

  const updatePhase = (id: string, updates: Partial<PoolPhaseConfig> | Partial<DEPhaseConfig>) => {
    onChange(phases.map(p => p.id === id ? { ...p, ...updates } as PhaseConfig : p));
  };

  // バリデーション: 最後でないプールは通過設定が必須
  const errors: string[] = [];
  phases.forEach((p, i) => {
    const isLast = i === phases.length - 1;
    if (p.type === 'pool' && !isLast && !p.advancement) {
      errors.push(`フェーズ${i + 1}（プール）に通過設定が必要です`);
    }
  });

  return (
    <div className="space-y-3">
      {phases.map((phase, idx) => {
        const isLast = idx === phases.length - 1;
        return (
          <div key={phase.id} className="border border-gray-200 rounded-lg p-4 bg-gray-50">
            {/* ヘッダー行 */}
            <div className="flex items-center gap-2 mb-3">
              <span className="text-xs font-bold text-gray-500 w-16">
                フェーズ {idx + 1}
              </span>
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                phase.type === 'pool'
                  ? 'bg-blue-100 text-blue-700'
                  : 'bg-purple-100 text-purple-700'
              }`}>
                {phase.type === 'pool' ? 'プール' : 'DE'}
              </span>
              <div className="ml-auto flex items-center gap-1">
                <button
                  className="text-gray-400 hover:text-gray-700 p-1 disabled:opacity-30"
                  onClick={() => moveUp(idx)}
                  disabled={idx === 0}
                  title="上へ"
                >↑</button>
                <button
                  className="text-gray-400 hover:text-gray-700 p-1 disabled:opacity-30"
                  onClick={() => moveDown(idx)}
                  disabled={isLast}
                  title="下へ"
                >↓</button>
                <button
                  className="text-red-400 hover:text-red-600 p-1 disabled:opacity-30 ml-1"
                  onClick={() => remove(phase.id)}
                  disabled={!canDelete}
                  title="削除"
                >×</button>
              </div>
            </div>

            {/* プール設定 */}
            {phase.type === 'pool' && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-gray-500 mb-1">プール最大人数</label>
                    <input
                      type="number" min={3} max={10}
                      className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                      value={phase.maxPoolSize}
                      onChange={e => updatePhase(phase.id, { maxPoolSize: Number(e.target.value) })}
                    />
                  </div>
                  {!isLast && (
                    <>
                      <div>
                        <label className="block text-xs text-gray-500 mb-1">通過方式</label>
                        <select
                          className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                          value={phase.advancement?.type ?? 'percent'}
                          onChange={e => updatePhase(phase.id, {
                            advancement: { type: e.target.value as 'percent' | 'count', value: phase.advancement?.value ?? 70 },
                          })}
                        >
                          <option value="percent">パーセント</option>
                          <option value="count">人数</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-gray-500 mb-1">
                          {phase.advancement?.type === 'count' ? '通過人数' : '通過率 (%)'}
                        </label>
                        <input
                          type="number" min={1}
                          className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                          value={phase.advancement?.value ?? 70}
                          onChange={e => updatePhase(phase.id, {
                            advancement: { type: phase.advancement?.type ?? 'percent', value: Number(e.target.value) },
                          })}
                        />
                      </div>
                    </>
                  )}
                </div>
                {isLast && (
                  <p className="text-xs text-gray-400">最終フェーズ — プール順位が最終結果になります</p>
                )}
              </div>
            )}

            {/* DE設定 */}
            {phase.type === 'de' && (
              <div>
                <p className="text-sm font-medium text-gray-700 mb-2">順位決定戦</p>
                <div className="space-y-2">
                  {CLASSIFICATION_OPTIONS.map(({ level, label, detail }) => {
                    const placements = normalizeClassificationPlacements(phase.classificationPlacements);
                    return (
                      <label key={level} className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
                        <input
                          type="checkbox"
                          className="w-4 h-4 mt-0.5 accent-blue-600"
                          checked={placements.includes(level)}
                          onChange={event => {
                            const next = toggleClassificationPlacement(placements, level, event.target.checked);
                            updatePhase(phase.id, {
                              thirdPlace: next.includes(4),
                              classification: next.some(candidate => candidate > 4),
                              classificationPlacements: next,
                            });
                          }}
                        />
                        <span>
                          <span className="font-medium">{label}</span>
                          <span className="block text-xs text-gray-400">{detail}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-xs text-gray-400 mt-2">
                  下位の順位まで選ぶと、上位の順位決定戦も自動で選択されます。すべて外すと順位決定戦は行いません。
                </p>
              </div>
            )}
          </div>
        );
      })}

      {/* 追加ボタン */}
      <div className="flex gap-2">
        <button
          className="flex-1 border border-dashed border-blue-300 text-blue-600 hover:bg-blue-50 text-sm py-2 rounded-lg transition-colors"
          onClick={addPool}
        >
          + プールフェーズを追加
        </button>
        <button
          className="flex-1 border border-dashed border-purple-300 text-purple-600 hover:bg-purple-50 text-sm py-2 rounded-lg transition-colors"
          onClick={addDE}
        >
          + DEフェーズを追加
        </button>
      </div>

      {errors.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {errors.map((e, i) => (
            <p key={i} className="text-red-600 text-xs">{e}</p>
          ))}
        </div>
      )}
    </div>
  );
}

// ── メインコンポーネント ───────────────────────────────────────────────
export default function EntryManager() {
  const tournament = useTournament();
  const {
    setTournamentField, setPhases,
    addFencer, updateFencer, deleteFencer, importFencers, startFirstPhase,
  } = useStore();

  const [form, setForm] = useState(emptyFencer());
  const [editId, setEditId] = useState<string | null>(null);
  const [membersText, setMembersText] = useState('');
  const [seedText, setSeedText] = useState('');
  const [error, setError] = useState('');
  const csvRef = useRef<HTMLInputElement>(null);

  if (!tournament) return null;
  const isTeam = tournament.format === '団体';
  const teamMatchFormat = tournament.teamMatchFormat ?? 'relay';
  const unit = isTeam ? 'チーム' : '名';
  const entrant = isTeam ? 'チーム' : '選手';

  const handleSubmit = () => {
    if (!form.lastName.trim() || (!isTeam && !form.firstName.trim())) {
      setError(isTeam ? 'チーム名は必須です' : '苗字と名前は必須です');
      return;
    }
    const seed = parseSeed(seedText);
    if (seed === null) { setError('シードは1以上の整数で入力してください'); return; }
    const entry = isTeam ? { ...form, firstName: '', members: parseMembers(membersText), seed } : { ...form, seed };
    if (editId) { updateFencer(editId, entry); setEditId(null); }
    else addFencer(entry);
    setForm(emptyFencer());
    setSeedText('');
    setMembersText('');
    setError('');
  };

  const startEdit = (f: Fencer) => {
    setEditId(f.id);
    setSeedText(f.seed?.toString() ?? '');
    setMembersText((f.members ?? []).join('\n'));
    setForm({
      lastName: isTeam ? `${f.lastName}${f.firstName}` : f.lastName, firstName: isTeam ? '' : f.firstName,
      lastNameKana: f.lastNameKana, firstNameKana: f.firstNameKana,
      club: f.club, grade: f.grade ?? '',
    });
  };

  const cancelEdit = () => { setEditId(null); setForm(emptyFencer()); setSeedText(''); setMembersText(''); setError(''); };

  const handleCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const raw = (ev.target?.result as string) ?? '';
      const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const rows = parseCSV(text);
      const parsed: Omit<Fencer, 'id'>[] = isTeam ? parseTeamRows(rows) : [];
      for (const cols of isTeam ? [] : rows) {
        if (cols.length < 2) continue;
        let offset = 0;
        if (/^(No\.?|番号|#|\d+)$/i.test(cols[0].trim())) offset = 1;
        if (/^(苗字|lastName|last.?name)$/i.test(cols[offset]?.trim() ?? '')) continue;
        if (!cols[offset]?.trim()) continue;
        parsed.push({
          lastName:      cols[offset]?.trim() ?? '',
          firstName:     cols[offset + 1]?.trim() ?? '',
          lastNameKana:  cols[offset + 2]?.trim() ?? '',
          firstNameKana: cols[offset + 3]?.trim() ?? '',
          club:          cols[offset + 4]?.trim() ?? '',
          grade:         cols[offset + 5]?.trim() ?? '',
          seed:          parseSeed(cols[offset + 6]) ?? undefined,
        });
      }
      if (parsed.length === 0) { alert('インポートできる${entrant}データが見つかりませんでした。'); return; }
      importFencers(parsed);
      alert(`${parsed.length}${unit}をインポートしました。`);
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const downloadTemplate = () => {
    const header = isTeam ? ['No.', 'チーム名', '所属', 'メンバー1', 'メンバー2', 'メンバー3', 'メンバー4', 'シード'] : ['No.', '苗字', '名前', '苗字かな', '名前かな', '所属', '学年', 'シード'];
    const samples = isTeam ? [
      ['1', '東京A', '東京大学', '山田太郎', '鈴木一郎', '佐藤次郎', '', '1'],
      ['2', '大阪B', '大阪大学', '田中三郎', '高橋四郎', '伊藤五郎', '渡辺六郎', ''],
    ] : [
      ['1', '山田', '太郎', 'やまだ', 'たろう', '東京フェンシングクラブ', '高2', '1'],
      ['2', '鈴木', '花子', 'すずき', 'はなこ', '大阪FC', '', '2'],
      ['3', '佐藤', '次郎', 'さとう', 'じろう', '名古屋クラブ', '', ''],
    ];
    const csv = [header, ...samples].map(r => r.map(c => `"${c}"`).join(',')).join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = isTeam ? 'fencing_team_template.csv' : 'fencing_entry_template.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const entrantCount = presentFencers(tournament.fencers).length;
  const canGenerate = entrantCount >= 2;
  const seeds = tournament.fencers.flatMap(f => f.seed === undefined ? [] : [f.seed]);
  const duplicateSeeds = [...new Set(seeds.filter((seed, index) => seeds.indexOf(seed) !== index))].sort((a, b) => a - b);

  // 作成済みの組み合わせがあるときは、結果が消える前に確認する。
  const handleStart = () => {
    const firstPhaseId = tournament.phases[0]?.id;
    const exists = tournament.phaseRuntimes.some(runtime => runtime.phaseId === firstPhaseId);
    if (exists && !confirm('組み合わせを作り直しますか？このフェーズに入力済みの結果は消えます。')) return;
    startFirstPhase();
  };

  // フェーズ設定のバリデーション
  const phaseErrors = tournament.phases.map((p, i) => {
    const isLast = i === tournament.phases.length - 1;
    if (p.type === 'pool' && !isLast && !p.advancement) return `フェーズ${i + 1}に通過設定が必要`;
    return null;
  }).filter(Boolean);
  const hasPhaseErrors = phaseErrors.length > 0;

  const firstPhaseLabel = tournament.phases[0]
    ? tournament.phases[0].type === 'pool' ? 'プール分け' : 'トーナメント作成'
    : 'フェーズ開始';

  return (
    <div className="space-y-6">
      {/* ── 大会設定 ───────────────────────────────── */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
        <h2 className="text-lg font-bold text-gray-800 mb-4">大会設定</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-1">大会名</label>
            <input
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={tournament.name}
              onChange={e => setTournamentField('name', e.target.value)}
              placeholder="○○フェンシング大会"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">開催日</label>
            <input
              type="date"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={tournament.date}
              onChange={e => setTournamentField('date', e.target.value)}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">種目</label>
            <select
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={tournament.weapon}
              onChange={e => setTournamentField('weapon', e.target.value as Weapon)}
            >
              {WEAPONS.map(w => <option key={w}>{w}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">性別</label>
            <select
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={tournament.gender}
              onChange={e => setTournamentField('gender', e.target.value as Gender)}
            >
              {GENDERS.map(g => <option key={g}>{g}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">個人/団体</label>
            <div className="flex gap-2">
              {(['個人', '団体'] as TournamentFormat[]).map(f => (
                <button
                  key={f}
                  onClick={() => setTournamentField('format', f)}
                  className={`flex-1 py-2 text-sm rounded-lg border font-medium transition-colors ${
                    (tournament.format ?? '個人') === f
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'border-gray-300 text-gray-600 hover:border-blue-400'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
          {isTeam && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="team-match-format">団体戦の方式</label>
              <select
                id="team-match-format"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={teamMatchFormat}
                onChange={e => setTournamentField('teamMatchFormat', e.target.value as TeamMatchFormat)}
              >
                {TEAM_MATCH_FORMATS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
              <p className="text-xs text-gray-500 mt-1">{TEAM_MATCH_FORMATS.find(item => item.value === teamMatchFormat)?.detail}</p>
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">年代カテゴリ</label>
            <select
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={tournament.ageCategory}
              onChange={e => setTournamentField('ageCategory', e.target.value as AgeCategory)}
            >
              {AGE_CATEGORIES.map(c => <option key={c}>{c}</option>)}
            </select>
          </div>
          {tournament.ageCategory === 'その他' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">カテゴリ詳細</label>
              <input
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={tournament.ageCategoryCustom ?? ''}
                onChange={e => setTournamentField('ageCategoryCustom', e.target.value)}
                placeholder="例: U13, マスターズ50"
              />
            </div>
          )}
        </div>

        {/* フェーズビルダー */}
        <div className="mt-5">
          <h3 className="text-sm font-bold text-gray-700 mb-3">試合形式（フェーズ設定）</h3>
          <PhaseBuilder
            phases={tournament.phases}
            onChange={setPhases}
          />
        </div>
      </div>

      {/* ── 選手追加フォーム ─────────────────────── */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
        <h2 className="text-lg font-bold text-gray-800 mb-4">
          {entrant}{editId ? '編集' : '追加'}
        </h2>
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {(isTeam ? [
            { label: 'チーム名*', key: 'lastName', placeholder: '東京A' },
            { label: '所属',      key: 'club',     placeholder: '○○大学' },
          ] as const : [
            { label: '苗字*',       key: 'lastName',      placeholder: '山田' },
            { label: '名前*',       key: 'firstName',     placeholder: '太郎' },
            { label: '苗字（かな）', key: 'lastNameKana',  placeholder: 'やまだ' },
            { label: '名前（かな）', key: 'firstNameKana', placeholder: 'たろう' },
            { label: '所属',        key: 'club',          placeholder: '○○大学' },
            { label: '学年',        key: 'grade',         placeholder: '高2' },
          ] as const).map(({ label, key, placeholder }) => (
            <div key={key}>
              <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
              <input
                className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={form[key] ?? ''}
                onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
                placeholder={placeholder}
                onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
              />
            </div>
          ))}
          {isTeam && (
            <div className="col-span-2 sm:col-span-3 sm:order-last">
              <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="team-members">メンバー（番手順に1行1名・任意）</label>
              <textarea
                id="team-members" rows={4}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder={'山田太郎\n鈴木一郎\n佐藤次郎'} value={membersText}
                onChange={e => setMembersText(e.target.value)}
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="fencer-seed">シード（任意）</label>
            <input
              id="fencer-seed"
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              inputMode="numeric" placeholder="1" value={seedText}
              onChange={e => setSeedText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
            />
          </div>
        </div>
        <div className="mt-3 flex gap-2 flex-wrap">
          <button
            className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-lg text-sm font-bold transition-colors"
            onClick={handleSubmit}
          >
            {editId ? '更新' : '追加'}
          </button>
          {editId && (
            <button
              className="bg-gray-200 hover:bg-gray-300 text-gray-700 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors"
              onClick={cancelEdit}
            >
              キャンセル
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button
              className="bg-gray-100 hover:bg-gray-200 text-gray-600 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors"
              onClick={downloadTemplate}
            >
              テンプレートDL
            </button>
            <label className="bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 rounded-lg text-sm font-bold transition-colors cursor-pointer">
              CSVインポート
              <input ref={csvRef} type="file" accept=".csv" className="hidden" onChange={handleCSV} />
            </label>
          </div>
        </div>
        <p className="text-xs text-gray-400 mt-2">
          {isTeam
            ? 'CSV: No.,チーム名,所属,メンバー1,メンバー2,メンバー3,メンバー4,シード（UTF-8・メンバーとシードは任意）'
            : 'CSV: No.,苗字,名前,苗字かな,名前かな,所属,学年,シード（UTF-8・シードは任意）'}
        </p>
      </div>

      {tournament.fencers.length > 0 && <AttendancePanel fencers={tournament.fencers} />}

      {/* ── 選手一覧 ──────────────────────────────── */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-gray-800">
            エントリー{entrant} <span className="text-blue-600 font-bold">{tournament.fencers.length}</span>{unit}
          </h2>
        </div>

        {tournament.fencers.length === 0 ? (
          <p className="text-gray-400 text-sm py-8 text-center">{entrant}が登録されていません</p>
        ) : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-gray-600">
                  <th className="pb-2 px-1 font-medium w-8">#</th>
                  <th className="pb-2 px-1 font-medium">シード</th>
                  <th className="pb-2 px-1 font-medium">氏名</th>
                  <th className="pb-2 px-1 font-medium hidden sm:table-cell">ふりがな</th>
                  <th className="pb-2 px-1 font-medium">所属</th>
                  <th className="pb-2 px-1 font-medium hidden sm:table-cell">学年</th>
                  <th className="pb-2 px-1"></th>
                </tr>
              </thead>
              <tbody>
                {tournament.fencers.map((f, i) => (
                  <tr key={f.id} className={`border-b border-gray-100 ${editId === f.id ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                    <td className="py-2 px-1 text-gray-400">{i + 1}</td>
                    <td className="py-2 px-1 text-gray-600">{f.seed ?? ''}</td>
                    <td className="py-2 px-1 font-medium text-gray-800">
                      {f.lastName}{f.firstName}
                      {isTeam && !!f.members?.length && <span className="block text-xs font-normal text-gray-500">{f.members.join('・')}</span>}
                      {f.absent && <span className="ml-1 text-xs font-bold text-red-500">欠席</span>}
                    </td>
                    <td className="py-2 px-1 text-gray-500 hidden sm:table-cell">{f.lastNameKana}{f.firstNameKana}</td>
                    <td className="py-2 px-1 text-gray-600">{f.club}</td>
                    <td className="py-2 px-1 text-gray-400 text-xs hidden sm:table-cell">{f.grade}</td>
                    <td className="py-2 px-1">
                      <div className="flex gap-3 justify-end">
                        <button className="text-blue-600 hover:text-blue-800 text-xs py-1" onClick={() => startEdit(f)}>編集</button>
                        <button className="text-red-500 hover:text-red-700 text-xs py-1" onClick={() => deleteFencer(f.id)}>削除</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-4">
          <button
            className={`w-full py-3.5 rounded-xl font-bold text-base transition-colors ${
              canGenerate && !hasPhaseErrors
                ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-md'
                : 'bg-gray-200 text-gray-400 cursor-not-allowed'
            }`}
            disabled={!canGenerate || hasPhaseErrors}
            onClick={handleStart}
          >
            組み合わせを作成（{firstPhaseLabel}・{entrantCount}{unit}）→
          </button>
          {duplicateSeeds.length > 0 && (
            <p className="text-xs text-amber-700 text-center mt-1">
              シード{duplicateSeeds.join('・')}が重複しています。同じ番号は登録順に扱います。
            </p>
          )}
          {!canGenerate && (
            <p className="text-xs text-gray-400 text-center mt-1">欠席を除く{entrant}が2{unit}以上必要です</p>
          )}
          {hasPhaseErrors && canGenerate && (
            <p className="text-xs text-red-500 text-center mt-1">フェーズ設定を確認してください</p>
          )}
        </div>
      </div>
    </div>
  );
}
