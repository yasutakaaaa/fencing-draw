import { create } from 'zustand';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type {
  Tournament, TournamentEvent, EventStatus,
  Fencer, Bout, DEMatch, AppPhase, TournamentLog, TournamentStatus,
  PhaseConfig, PoolPhaseConfig, DEPhaseConfig, PhaseRuntime, DEPhaseRuntime,
  Pool, FencerStats, Weapon, Gender, AgeCategory, TournamentFormat,
} from '../types';

export function categoryLabel(t: { weapon: Weapon; gender: Gender; ageCategory: AgeCategory; ageCategoryCustom?: string; format?: TournamentFormat }): string {
  const age = t.ageCategory === 'その他' ? (t.ageCategoryCustom || 'その他') : t.ageCategory;
  const fmt = t.format && t.format !== '個人' ? ` ${t.format}` : '';
  return `${age} ${t.gender}${fmt} ${t.weapon}`;
}

import { assignPools, drawPools, presentFencers, sortBySeed } from '../utils/pooling';
import { buildEventBackup, parseEventBackup, type EventBackup } from '../utils/backup';
import {
  isNetworkError, readPendingSaves, removePendingSave, storePendingSave,
  type PendingSave, type TournamentRow,
} from '../utils/pendingSaves';
import { calcGlobalStats, applyAdvancement } from '../utils/ranking';
import {
  buildBracket,
  advanceWinner,
  ensureClassificationMatches,
  revertDEMatch as revertDEMatchUtil,
} from '../utils/bracket';
import { normalizeClassificationPlacements } from '../utils/classification';

function generateId() {
  return Math.random().toString(36).slice(2, 10);
}

// ── デフォルト作成 ────────────────────────────────────────────────────
function defaultPhases(): PhaseConfig[] {
  return [
    { id: generateId(), type: 'pool', maxPoolSize: 7, advancement: { type: 'percent', value: 70 } },
    { id: generateId(), type: 'de', thirdPlace: true, classification: false, classificationPlacements: [4] },
  ];
}

function defaultTournament(id?: string): Tournament {
  return {
    id: id ?? generateId(),
    name: '',
    date: new Date().toISOString().slice(0, 10),
    weapon: 'フルーレ',
    gender: '男子',
    ageCategory: 'シニア',
    ageCategoryCustom: '',
    format: '個人',
    status: '準備中',
    fencers: [],
    phases: defaultPhases(),
    phaseRuntimes: [],
    activePhaseIdx: -1,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function migrateTournament(raw: any): Tournament {
  if (Array.isArray(raw.phases)) {
    const fencers = (raw.fencers ?? []).map(stripLegacyFencer);
    const phases: PhaseConfig[] = raw.phases.map((phase: PhaseConfig) => {
      if (phase.type !== 'de') return phase;
      const stored = (phase as DEPhaseConfig).classificationPlacements;
      const placements = normalizeClassificationPlacements(
        Array.isArray(stored) && stored.length > 0 ? stored : (phase.thirdPlace ? [4] : []),
      );
      return {
        ...phase,
        thirdPlace: placements.includes(4),
        classification: placements.some(level => level > 4),
        classificationPlacements: placements,
      };
    });
    // 3名DEでは3位決定戦が成立しないため、旧データに残ったTBD試合を補正する。
    const phaseRuntimes = (raw.phaseRuntimes ?? []).map((runtime: PhaseRuntime) => {
      if (runtime.type !== 'de') return runtime;
      const entrantCount = runtime.inputFencerIds?.length ?? 0;
      if (entrantCount < 4) {
        return { ...runtime, deMatches: runtime.deMatches.filter(match => !match.isThirdPlace) };
      }
      const config = phases.find(phase => phase.id === runtime.phaseId && phase.type === 'de') as DEPhaseConfig | undefined;
      const runtimePhaseIndex = phases.findIndex(phase => phase.id === runtime.phaseId);
      if (raw.activePhaseIdx !== runtimePhaseIndex) return runtime;
      return {
        ...runtime,
        deMatches: ensureClassificationMatches(
          runtime.deMatches,
          entrantCount,
          config?.classificationPlacements ?? [],
        ),
      };
    });
    const isResultsPhase = raw.activePhaseIdx >= phases.length;
    return {
      ...raw,
      fencers,
      ageCategory: raw.ageCategory ?? 'シニア',
      ageCategoryCustom: raw.ageCategoryCustom ?? '',
      format: raw.format ?? '個人',
      status: isResultsPhase ? '終了' : (raw.status ?? '準備中'),
      // DEPhaseConfig後方互換: classificationPlacements が未設定の場合補完
      phases,
      phaseRuntimes,
    } as Tournament;
  }

  const poolPhaseId = generateId();
  const dePhaseId = generateId();
  const phases: PhaseConfig[] = [];
  const phaseRuntimes: PhaseRuntime[] = [];

  if (raw.poolPhase) {
    phases.push({
      id: poolPhaseId, type: 'pool',
      maxPoolSize: raw.poolPhase.maxPoolSize ?? 7,
      advancement: raw.poolPhase.advancement ?? { type: 'percent', value: 70 },
    });
    const pools: Pool[] = raw.pools ?? [];
    if (pools.length > 0) {
      const inputFencerIds = pools.flatMap((p: Pool) => p.fencerIds);
      phaseRuntimes.push({
        phaseId: poolPhaseId, type: 'pool', pools,
        subPhase: raw.appPhase === 'advancement' ? 'advancement' : 'running',
        inputFencerIds,
      });
    }
  } else {
    phases.push({ id: poolPhaseId, type: 'pool', maxPoolSize: 7, advancement: { type: 'percent', value: 70 } });
  }

  if (raw.dePhase) {
    const thirdPlace = raw.dePhase.thirdPlace ?? true;
    phases.push({ id: dePhaseId, type: 'de', thirdPlace, classification: false, classificationPlacements: thirdPlace ? [4] : [] });
    const deMatches: DEMatch[] = raw.deMatches ?? [];
    if (deMatches.length > 0) {
      const firstRoundMatches = deMatches.filter((m: DEMatch) => m.round === 0 && !m.isBye);
      const inputFencerIds = firstRoundMatches.flatMap((m: DEMatch) =>
        [m.fencerAId, m.fencerBId].filter(Boolean) as string[]);
      phaseRuntimes.push({ phaseId: dePhaseId, type: 'de', deMatches, inputFencerIds });
    }
  } else {
    phases.push({ id: dePhaseId, type: 'de', thirdPlace: true, classification: false, classificationPlacements: [4] });
  }

  let activePhaseIdx = -1;
  if (raw.appPhase === 'pool' || raw.appPhase === 'advancement') activePhaseIdx = 0;
  else if (raw.appPhase === 'bracket') { activePhaseIdx = phases.findIndex(p => p.type === 'de'); if (activePhaseIdx === -1) activePhaseIdx = 0; }
  else if (raw.appPhase === 'results') activePhaseIdx = phases.length;

  const fencers = (raw.fencers ?? []).map(stripLegacyFencer);

  return {
    id: raw.id ?? generateId(), name: raw.name ?? '',
    date: raw.date ?? new Date().toISOString().slice(0, 10),
    weapon: raw.weapon ?? 'フルーレ', gender: raw.gender ?? '男子',
    ageCategory: raw.ageCategory ?? 'シニア', ageCategoryCustom: raw.ageCategoryCustom ?? '',
    format: raw.format ?? '個人',
    status: raw.status ?? '準備中', fencers, phases, phaseRuntimes, activePhaseIdx,
  };
}

function stripLegacyFencer(raw: unknown): Fencer {
  const fencer = { ...(raw as Fencer & { note?: unknown }) };
  delete fencer.note;
  return fencer;
}

// ── Helpers ───────────────────────────────────────────────────────────
function getCurrent(tournaments: Tournament[], currentId: string | null): Tournament | undefined {
  return tournaments.find(t => t.id === currentId);
}
function updateCurrent(tournaments: Tournament[], currentId: string | null, updater: (t: Tournament) => Tournament): Tournament[] {
  return tournaments.map(t => (t.id === currentId ? updater(t) : t));
}
function getActiveConfig(t: Tournament): PhaseConfig | null {
  if (t.activePhaseIdx < 0 || t.activePhaseIdx >= t.phases.length) return null;
  return t.phases[t.activePhaseIdx];
}
function getActiveRuntime(t: Tournament): PhaseRuntime | null {
  const config = getActiveConfig(t);
  if (!config) return null;
  return t.phaseRuntimes.find(r => r.phaseId === config.id) ?? null;
}
function computeAdvancedFencerIds(t: Tournament): string[] {
  const config = getActiveConfig(t);
  const runtime = getActiveRuntime(t);
  if (!config || config.type !== 'pool' || !runtime || runtime.type !== 'pool') return t.fencers.map(f => f.id);
  const stats = calcGlobalStats(runtime.pools, t.fencers);
  const advancement = config.advancement;
  if (!advancement) return stats.sort((a, b) => a.globalRank - b.globalRank).map(s => s.fencerId);
  const withAdv = applyAdvancement(stats, advancement.type, advancement.value, runtime.inputFencerIds.length);
  return withAdv.filter(s => s.advanced).sort((a, b) => a.globalRank - b.globalRank).map(s => s.fencerId);
}

// ── Supabase 保存形式 ─────────────────────────────────────────────────
function buildEventRow(event: TournamentEvent, tournaments: Tournament[], ownerId: string): TournamentRow {
  const categories: Record<string, Tournament> = {};
  event.categoryIds.forEach(id => {
    const category = tournaments.find(tournament => tournament.id === id);
    if (category) categories[id] = category;
  });
  return {
    id: event.id,
    owner_id: ownerId,
    name: event.name,
    date: event.date || null,
    status: event.status,
    data: {
      venue: event.venue, pin: event.pin, categoryIds: event.categoryIds, categories,
      schedule: event.schedule ?? [], calls: event.calls ?? [],
    },
  };
}

/** jsonbはキーの順序を保たないため、順序を無視して内容を比べる。 */
function sameContent(a: unknown, b: unknown): boolean {
  const sortKeys = (_key: string, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => x < y ? -1 : 1))
      : value;
  return JSON.stringify(a, sortKeys) === JSON.stringify(b, sortKeys);
}

// ── Supabase 読み込みパーサー ──────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseSupabaseRows(rows: any[]): { events: TournamentEvent[]; tournaments: Tournament[] } {
  const events: TournamentEvent[] = [];
  const tournaments: Tournament[] = [];

  for (const row of rows) {
    const data = row.data ?? {};
    events.push({
      id: row.id,
      ownerId: row.owner_id ?? undefined,
      name: row.name ?? '',
      date: row.date ?? '',
      venue: data.venue ?? '',
      status: (row.status as EventStatus) ?? '未',
      pin: data.pin ?? '',
      categoryIds: data.categoryIds ?? [],
      schedule: data.schedule ?? [],
      calls: data.calls ?? [],
    });
    const categories: Record<string, unknown> = data.categories ?? {};
    for (const cat of Object.values(categories)) {
      const tournament = migrateTournament(cat);
      // 大会全体が終了している場合、旧データのカテゴリ状態が進行中でも
      // 表示上は終了として扱う。読み込みだけではDBを書き換えない。
      tournaments.push(row.status === '終了' ? { ...tournament, status: '終了' } : tournament);
    }
  }

  return { events, tournaments };
}

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
export type ViewMode = 'admin' | 'viewer';

/** 「元に戻す」1回分。変更前のカテゴリを丸ごと持つ。 */
interface UndoEntry {
  label: string;
  at: number;
  tournament: Tournament;
}
const UNDO_LIMIT = 30;
// 1回の操作で続けて起きる更新（入力の連打、勝者確定と繰り上げ）を1件にまとめる間隔
const UNDO_MERGE_MS = 800;

interface StoreState {
  // ── Auth ──────────────────────────────────────────────────
  user: User | null;
  isLoading: boolean;
  saveStatus: SaveStatus;
  saveErrorDetail: string | null; // 保存失敗時の詳細（ユーザー向けメッセージ）
  hasLocalData: boolean;

  // ── 未送信データ・操作の取り消し ──────────────────────────
  pendingSaves: PendingSave[];  // 前回このページを閉じた時点で送れていなかった保存
  resendPendingSave: (eventId: string, overwrite?: boolean) => Promise<{ ok: boolean; newerOnServer?: boolean; error?: string }>;
  discardPendingSave: (eventId: string) => void;
  undoStack: UndoEntry[];
  undo: () => void;

  // ── データ ────────────────────────────────────────────────
  events: TournamentEvent[];
  tournaments: Tournament[];
  currentId: string | null;
  currentEventId: string | null;
  viewMode: ViewMode;
  logs: TournamentLog[];

  // ── 共同編集 ──────────────────────────────────────────────
  editorEventIds: string[];             // 自分が編集キーで認証済みの大会ID
  collabEnabledMap: Record<string, boolean>; // 自分がオーナーの大会の「共同編集ON」状態

  // ── Realtime / 同時編集 ────────────────────────────────────
  lastUpdated: Date | null;
  conflictWarning: boolean;
  dismissConflict: () => void;

  // ── Auth アクション ────────────────────────────────────────
  initializeStore: () => Promise<void>;
  signIn: (email: string, password: string, captchaToken: string) => Promise<{ error?: string }>;
  signUp: (email: string, password: string, captchaToken: string) => Promise<{ error?: string }>;
  requestPasswordReset: (email: string, captchaToken: string) => Promise<{ error?: string }>;
  completePasswordRecovery: (newPassword: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string, captchaToken: string) => Promise<{ error?: string }>;
  deleteAccount: (password: string, captchaToken: string) => Promise<{ error?: string }>;
  migrateFromLocalStorage: () => Promise<void>;

  // ── マイページ ────────────────────────────────────────────
  myPageOpen: boolean;
  passwordRecoveryOpen: boolean;
  suppressAuthReload: boolean; // 再認証（PW変更・アカウント削除・匿名認証）中はauthイベント起因の再ロードを抑止
  openMyPage: () => void;
  closeMyPage: () => void;
  openPasswordRecovery: () => void;
  closePasswordRecovery: () => void;

  // ── プライバシーポリシー ──────────────────────────────────
  privacyOpen: boolean;
  openPrivacy: () => void;
  closePrivacy: () => void;

  // ── 共同編集アクション ────────────────────────────────────
  redeemCollabKey: (eventId: string, key: string, captchaToken?: string) => Promise<{ ok: boolean; error?: string }>;
  setCollabSettings: (eventId: string, enabled: boolean, key?: string) => Promise<{ ok: boolean; error?: string }>;

  // ── イベント管理 ────────────────────────────────────────────
  createEvent: (data: Omit<TournamentEvent, 'id' | 'categoryIds' | 'ownerId'>) => string;
  updateEvent: (id: string, updates: Partial<Omit<TournamentEvent, 'id' | 'categoryIds' | 'ownerId'>>, immediate?: boolean) => void;
  duplicateEvent: (id: string) => string | null;
  exportEventBackup: (id: string) => EventBackup | null;
  restoreEventBackup: (json: string) => string;
  deleteEvent: (id: string) => Promise<void>;
  addCategory: (eventId: string, weapon: Weapon, gender: Gender, ageCategory: AgeCategory, ageCategoryCustom?: string, format?: TournamentFormat) => string;
  removeCategory: (categoryId: string) => void;

  // ── ホーム画面 ──────────────────────────────────────────────
  openEvent: (eventId: string) => void;
  closeEvent: () => void;
  createTournament: () => void;
  openTournament: (id: string) => void;
  closeTournament: () => void;
  duplicateTournament: (id: string) => void;
  deleteTournament: (id: string) => void;
  setTournamentStatus: (id: string, status: TournamentStatus) => void;
  exportTournamentJSON: (id: string) => string;
  importTournamentJSON: (json: string) => void;

  // ── 閲覧モード ──────────────────────────────────────────────
  setViewMode: (mode: ViewMode) => void;

  // ── 大会設定 ────────────────────────────────────────────────
  setTournamentField: (field: keyof Tournament, value: unknown) => void;
  setPhases: (phases: PhaseConfig[]) => void;
  updatePhaseConfig: (phaseId: string, updates: Partial<PoolPhaseConfig> | Partial<DEPhaseConfig>) => void;
  setPoolPhaseField: <K extends string>(key: K, value: unknown) => void;
  setDEPhaseField: <K extends string>(key: K, value: unknown) => void;

  // ── 選手管理 ────────────────────────────────────────────────
  addFencer: (fencer: Omit<Fencer, 'id'>) => void;
  updateFencer: (id: string, fencer: Partial<Omit<Fencer, 'id'>>) => void;
  updateFencers: (ids: string[], fencer: Partial<Omit<Fencer, 'id'>>) => void;
  applyCheckin: (arrivedIds: string[], absentIds: string[]) => void;
  deleteFencer: (id: string) => void;
  importFencers: (fencers: Omit<Fencer, 'id'>[]) => void;

  // ── フェーズ遷移 ────────────────────────────────────────────
  startFirstPhase: () => void;
  setPoolSubPhase: (sub: 'running' | 'advancement') => void;
  startNextPhase: () => void;
  goBackToEntry: () => void;
  goToPreviousPhase: () => void;

  // ── レガシー互換 ────────────────────────────────────────────
  generatePools: () => void;
  generateBracket: () => void;
  setAppPhase: (phase: AppPhase) => void;

  // ── プール操作 ──────────────────────────────────────────────
  redrawPools: () => void;
  assignPoolPistes: (pisteCount: number) => void;
  updateBout: (poolId: string, boutId: string, updates: Partial<Bout>) => void;
  setBoutPiste: (poolId: string, boutId: string, pisteNumber: number | undefined) => void;
  setFencerWithdrawn: (poolId: string, fencerId: string, withdrawn: boolean) => void;

  // ── DEブラケット ────────────────────────────────────────────
  updateDEMatch: (matchId: string, updates: Partial<DEMatch>) => void;
  confirmDEMatch: (matchId: string) => void;
  revertDEMatch: (matchId: string) => void;

  // ── ログ ────────────────────────────────────────────────────
  saveTournamentLog: () => string;
  deleteLog: (id: string) => void;
  restoreFromLog: (id: string) => void;

  // ── レガシー ────────────────────────────────────────────────
  exportJSON: () => string;
  importJSON: (json: string) => void;
  resetTournament: () => void;
}

export const useStore = create<StoreState>()((set, get) => {
  // ── Supabase 保存ヘルパー ──────────────────────────────────
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // 自分が起動した保存を Realtime ループから区別するフラグ
  let selfSaving = false;
  let realtimeChannel: ReturnType<typeof supabase.channel> | null = null;
  // owner_id を DB と突き合わせ済みのイベントID（保存のたびに問い合わせないためのキャッシュ）
  const ownerChecked = new Set<string>();

  /**
   * 保存に使う owner_id を決定する。
   * - DB に行が無い（＝新規INSERT）→ 必ず現在のログインユーザー。
   *   ローカルに残った古い ownerId（削除済みアカウント等）をそのまま送ると
   *   RLS 違反(42501) / 外部キー違反(23503) で永久に保存できなくなるため。
   * - DB に行がある → DB 側の owner_id を尊重する（共同編集者が保存しても
   *   オーナーを書き換えない）。
   */
  async function resolveOwnerId(eventId: string, localOwnerId: string | undefined, userId: string): Promise<string> {
    if (ownerChecked.has(eventId)) return localOwnerId ?? userId;
    const { data, error } = await supabase
      .from('tournaments')
      .select('owner_id')
      .eq('id', eventId)
      .maybeSingle();
    // 問い合わせ自体が失敗した場合は従来動作にフォールバック（保存を止めない）
    if (error) return localOwnerId ?? userId;
    const resolved = data ? (data.owner_id ?? userId) : userId;
    ownerChecked.add(eventId);
    if (resolved !== localOwnerId) {
      set(s => ({ events: s.events.map(e => e.id === eventId ? { ...e, ownerId: resolved } : e) }));
    }
    return resolved;
  }

  async function saveEvent(eventId: string) {
    const { events, tournaments, user } = get();
    if (!user) return;
    const event = events.find(e => e.id === eventId);
    if (!event) return;

    set({ saveStatus: 'saving' });
    selfSaving = true;
    let row = buildEventRow(event, tournaments, event.ownerId ?? user.id);
    try {
      // 既存行は DB の owner_id を保持し、DB に無ければ自分をオーナーとして INSERT する。
      const ownerId = await resolveOwnerId(event.id, event.ownerId, user.id);
      row = { ...row, owner_id: ownerId };
      const { error } = await supabase.from('tournaments').upsert(row, { onConflict: 'id' });
      if (error) throw error;
      unsentEventIds.delete(event.id);
      removePendingSave(event.id);
      set({ saveStatus: 'saved', saveErrorDetail: null, lastUpdated: new Date() });
      setTimeout(() => { if (get().saveStatus === 'saved') set({ saveStatus: 'idle' }); }, 2500);
    } catch (err) {
      console.error('[FencingDraw] Save failed:', err);
      // 次回の保存で owner_id を再判定させる（オーナー情報のズレが原因の失敗を引きずらない）
      ownerChecked.delete(event.id);
      const e = err as { code?: string; message?: string; status?: number };
      const msg = e?.message ?? '';
      let detail = `保存エラー: ${msg || '不明なエラー'}`;
      if (e?.code === '23503' || /foreign key/i.test(msg)) {
        // owner_id が auth.users に存在しない = 削除済みアカウントのセッションが残っている
        detail = 'このアカウントは既に削除されています。ログアウトして、再度アカウント登録またはログインしてください。';
      } else if (e?.status === 401 || e?.code === 'PGRST301' || /JWT|expired/i.test(msg)) {
        detail = 'ログインセッションの有効期限が切れました。ログアウトして再ログインしてください。';
      } else if (e?.code === '42501' || /row-level security/i.test(msg)) {
        detail = 'この大会を保存する権限がありません（所有者または編集キー認証済みユーザーのみ保存できます）。';
      }
      if (isNetworkError(err)) {
        const stored = storePendingSave({ row, userId: user.id, savedAt: new Date().toISOString() });
        unsentEventIds.add(event.id);
        scheduleRetry();
        detail = stored
          ? '通信できませんでした。入力内容はこの端末に保存してあり、通信が戻りしだい自動で送信します。'
          : '通信できませんでした。通信が戻りしだい自動で送信します。それまでこのページを閉じないでください。';
      }
      set({ saveStatus: 'error', saveErrorDetail: detail });
    } finally {
      setTimeout(() => { selfSaving = false; }, 3000);
    }
  }

  // ── 送信できなかった保存の再送 ─────────────────────────────
  const unsentEventIds = new Set<string>();
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  async function resendUnsent() {
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    // 退避した時点の内容ではなく、その後の入力も含む最新の状態を送る。
    for (const eventId of [...unsentEventIds]) await saveEvent(eventId);
  }
  function scheduleRetry() {
    if (!retryTimer) retryTimer = setTimeout(() => { void resendUnsent(); }, 15000);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { void resendUnsent(); });
  }

  /** まだサーバーに届いていない変更がある大会か。 */
  const hasUnsavedChanges = (eventId: string) => saveTimers.has(eventId) || unsentEventIds.has(eventId);

  /** 未保存の大会は手元の内容を優先して、読み込んだ一覧に重ねる。 */
  function keepUnsaved(loaded: { events: TournamentEvent[]; tournaments: Tournament[] }) {
    const { events, tournaments } = get();
    const kept = events.filter(event => hasUnsavedChanges(event.id));
    if (kept.length === 0) return loaded;
    const keptIds = new Set(kept.map(event => event.id));
    const keptCategoryIds = new Set(kept.flatMap(event => event.categoryIds));
    const replacedCategoryIds = new Set(
      loaded.events.filter(event => keptIds.has(event.id)).flatMap(event => event.categoryIds)
    );
    return {
      events: [
        ...kept.filter(event => !loaded.events.some(item => item.id === event.id)),
        ...loaded.events.map(event => kept.find(item => item.id === event.id) ?? event),
      ],
      tournaments: [
        ...loaded.tournaments.filter(item => !replacedCategoryIds.has(item.id) && !keptCategoryIds.has(item.id)),
        ...tournaments.filter(item => keptCategoryIds.has(item.id)),
      ],
    };
  }

  function scheduleSave(eventId: string, delay = 1500) {
    if (saveTimers.has(eventId)) clearTimeout(saveTimers.get(eventId)!);
    saveTimers.set(eventId, setTimeout(() => {
      saveTimers.delete(eventId);
      saveEvent(eventId);
    }, delay));
  }

  function saveCurrentEvent(immediate = false) {
    const { currentId, tournaments } = get();
    if (!currentId) return;
    const t = tournaments.find(x => x.id === currentId);
    if (!t?.eventId) return;
    if (immediate) saveEvent(t.eventId);
    else scheduleSave(t.eventId);
  }

  /** 現在のカテゴリを更新し、同じ保存タイミングで大会全体を永続化する。 */
  function updateCurrentTournament(
    label: string,
    updater: (tournament: Tournament) => Tournament,
    immediate = false,
  ) {
    set(state => {
      const before = getCurrent(state.tournaments, state.currentId);
      if (!before) return state;
      const last = state.undoStack.at(-1);
      const now = Date.now();
      const continues = last?.label === label && last.tournament.id === before.id && now - last.at < UNDO_MERGE_MS;
      return {
        tournaments: updateCurrent(state.tournaments, state.currentId, updater),
        undoStack: continues
          ? [...state.undoStack.slice(0, -1), { ...last, at: now }]
          : [...state.undoStack, { label, at: now, tournament: before }].slice(-UNDO_LIMIT),
      };
    });
    saveCurrentEvent(immediate);
  }

  // ── localStorage マイグレーション検出 ─────────────────────
  const LS_KEY = 'fencing-tournament-v2';
  const hasLocalData = !!localStorage.getItem(LS_KEY);

  return {
    user: null,
    isLoading: true,
    saveStatus: 'idle',
    saveErrorDetail: null,
    hasLocalData,
    events: [],
    tournaments: [],
    currentId: null,
    currentEventId: null,
    viewMode: 'viewer',
    logs: [],
    pendingSaves: [],
    undoStack: [],
    lastUpdated: null,
    conflictWarning: false,
    editorEventIds: [],
    collabEnabledMap: {},
    myPageOpen: false,
    passwordRecoveryOpen: false,
    suppressAuthReload: false,
    privacyOpen: false,

    // ── Auth ────────────────────────────────────────────────
    initializeStore: async () => {
      if (get().suppressAuthReload) return;
      set({ isLoading: true });
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const { data: rows, error } = await supabase
          .from('tournaments')
          .select('id, owner_id, name, date, status, data')
          .order('created_at', { ascending: false });
        if (error) throw error;
        const { events, tournaments } = keepUnsaved(parseSupabaseRows(rows ?? []));

        let editorEventIds: string[] = [];
        let collabEnabledMap: Record<string, boolean> = {};
        if (session?.user) {
          const [editorsRes, collabRes] = await Promise.all([
            supabase.from('tournament_editors').select('tournament_id').eq('user_id', session.user.id),
            supabase.from('collab_keys').select('tournament_id, enabled'),
          ]);
          editorEventIds = (editorsRes.data ?? []).map(r => r.tournament_id as string);
          collabEnabledMap = Object.fromEntries(
            (collabRes.data ?? []).map(r => [r.tournament_id as string, !!r.enabled])
          );
        }

        set({
          user: session?.user ?? null,
          events,
          tournaments,
          isLoading: false,
          lastUpdated: new Date(),
          hasLocalData: !!localStorage.getItem(LS_KEY),
          editorEventIds,
          collabEnabledMap,
          pendingSaves: readPendingSaves().filter(save =>
            save.userId === session?.user.id && !unsentEventIds.has(save.row.id)
          ),
        });

        // ── Supabase Realtime 購読 ──────────────────────────
        // Auth変更などで再初期化する際は、同名チャンネルへ購読後に
        // コールバックを追加しないよう、古い購読を先に破棄する。
        if (realtimeChannel) {
          await supabase.removeChannel(realtimeChannel);
        }
        realtimeChannel = supabase
          .channel('fencing-draw-realtime')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'tournaments' }, (payload) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const newRow = (payload as any).new;
            if (!newRow?.id) return;

            // 自分自身の保存による Realtime は無視（ループ防止）
            if (selfSaving) return;

            const { events: curEvents, viewMode, currentId, tournaments: curTournaments } = get();
            const affectedEvent = curEvents.find(e => e.id === newRow.id);
            if (!affectedEvent) {
              // 新しい大会が追加された場合：再ロード
              get().initializeStore();
              return;
            }

            const remote = parseSupabaseRows([newRow]);

            // 編集中の大会が他の端末で更新された。編集中のカテゴリだけ手元を残し、
            // 他のカテゴリや呼び出しは取り込む（次の保存で相手の入力を消さないため）。
            const current = getCurrent(curTournaments, currentId);
            if (viewMode === 'admin' && current && current.eventId === newRow.id) {
              if (hasUnsavedChanges(newRow.id)) {
                set({ conflictWarning: true });
                return;
              }
              const remoteCurrent = remote.tournaments.find(item => item.id === current.id);
              set(s => ({
                conflictWarning: s.conflictWarning || !remoteCurrent || !sameContent(remoteCurrent, current),
                events: remoteCurrent ? s.events.map(e => e.id === newRow.id ? remote.events[0] : e) : s.events,
                tournaments: remoteCurrent ? [
                  ...s.tournaments.filter(item => item.id === current.id || !affectedEvent.categoryIds.includes(item.id)),
                  ...remote.tournaments.filter(item => item.id !== current.id),
                ] : s.tournaments,
              }));
              return;
            }

            // 閲覧モード: データを更新
            const { events: updatedEvents, tournaments: updatedTournaments } = remote;
            set(s => ({
              events: s.events.map(e => e.id === newRow.id ? (updatedEvents[0] ?? e) : e),
              tournaments: s.tournaments.map(t => {
                const updated = updatedTournaments.find(ut => ut.id === t.id);
                // 現在編集中の tournament は上書きしない
                if (s.viewMode === 'admin' && t.id === s.currentId) return t;
                return updated ?? t;
              }),
              lastUpdated: new Date(),
            }));
          })
          .subscribe();

      } catch (err) {
        console.error('[FencingDraw] Load failed:', err);
        set({ isLoading: false });
      }
    },

    dismissConflict: () => set({ conflictWarning: false }),

    // ── 未送信データ ────────────────────────────────────────
    resendPendingSave: async (eventId, overwrite = false) => {
      const save = readPendingSaves().find(item => item.row.id === eventId);
      const { user } = get();
      if (!save || user?.id !== save.userId) return { ok: false, error: '送信するデータが見つかりません。' };
      if (!overwrite) {
        const { data, error } = await supabase.from('tournaments').select('updated_at').eq('id', eventId).maybeSingle();
        if (error) return { ok: false, error: 'サーバーに接続できませんでした。' };
        if (data && new Date(data.updated_at) > new Date(save.savedAt)) return { ok: false, newerOnServer: true };
      }
      const { error } = await supabase.from('tournaments').upsert(save.row, { onConflict: 'id' });
      if (error) return { ok: false, error: '送信できませんでした。通信状態を確認してください。' };
      removePendingSave(eventId);
      await get().initializeStore();
      return { ok: true };
    },

    discardPendingSave: (eventId) => {
      removePendingSave(eventId);
      set(s => ({ pendingSaves: s.pendingSaves.filter(save => save.row.id !== eventId) }));
    },

    undo: () => {
      const { undoStack, currentId } = get();
      const entry = undoStack.findLast(item => item.tournament.id === currentId);
      if (!entry) return;
      set(s => ({
        undoStack: s.undoStack.filter(item => item !== entry),
        tournaments: updateCurrent(s.tournaments, s.currentId, () => entry.tournament),
      }));
      saveCurrentEvent(true);
    },

    signIn: async (email, password, captchaToken) => {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } });
      if (error) return { error: error.message };
      set({ user: data.user });
      await get().initializeStore();
      return {};
    },

    signUp: async (email, password, captchaToken) => {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { captchaToken } });
      if (error) return { error: error.message };
      set({ user: data.user ?? null });
      return {};
    },

    requestPasswordReset: async (email, captchaToken) => {
      const redirectUrl = new URL(window.location.href);
      redirectUrl.searchParams.set('password-reset', '1');
      redirectUrl.hash = '';
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: redirectUrl.toString(),
        captchaToken,
      });
      if (error) return { error: '再設定メールの送信に失敗しました。時間をおいて再度お試しください。' };
      return {};
    },

    completePasswordRecovery: async (newPassword) => {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        if (/same|different from the old/i.test(error.message)) {
          return { error: '現在とは異なるパスワードを設定してください。' };
        }
        return { error: '再設定リンクの有効期限が切れている可能性があります。もう一度メールを送信してください。' };
      }
      return {};
    },

    signOut: async () => {
      await supabase.auth.signOut();
      set({ user: null, currentId: null, currentEventId: null, viewMode: 'viewer', editorEventIds: [], collabEnabledMap: {}, myPageOpen: false });
    },

    changePassword: async (currentPassword, newPassword, captchaToken) => {
      const { user } = get();
      if (!user?.email) return { error: 'ログインしていません' };
      set({ suppressAuthReload: true });
      try {
        // 現在のパスワードで再認証してから変更する
        const { error: authErr } = await supabase.auth.signInWithPassword({ email: user.email, password: currentPassword, options: { captchaToken } });
        if (authErr) return { error: '現在のパスワードが正しくありません' };
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) {
          if (error.message.includes('different from the old')) return { error: '新しいパスワードが現在のパスワードと同じです' };
          return { error: 'パスワードの変更に失敗しました' };
        }
        return {};
      } finally {
        set({ suppressAuthReload: false });
      }
    },

    deleteAccount: async (password, captchaToken) => {
      const { user } = get();
      if (!user?.email) return { error: 'ログインしていません' };
      set({ suppressAuthReload: true });
      try {
        // パスワード再認証（本人確認）
        const { error: authErr } = await supabase.auth.signInWithPassword({ email: user.email, password, options: { captchaToken } });
        if (authErr) return { error: 'パスワードが正しくありません' };
        // サーバー側で「管理する大会の全削除 → アカウント削除」を1トランザクションで実行
        const { error } = await supabase.rpc('delete_own_account');
        if (error) {
          console.error('[FencingDraw] Account deletion failed:', error);
          return { error: '削除に失敗しました。時間をおいて再度お試しください。' };
        }
        const deletedUserId = user.id;
        // ユーザーは既に存在しないため、ローカルセッションのみ破棄する
        await supabase.auth.signOut({ scope: 'local' });
        // ローカル状態から自分が管理していた大会を除去
        set(s => {
          const ownedIds = new Set(s.events.filter(e => e.ownerId === deletedUserId).map(e => e.id));
          const ownedCatIds = new Set(s.events.filter(e => ownedIds.has(e.id)).flatMap(e => e.categoryIds));
          return {
            user: null, currentId: null, currentEventId: null, viewMode: 'viewer',
            editorEventIds: [], collabEnabledMap: {},
            events: s.events.filter(e => !ownedIds.has(e.id)),
            tournaments: s.tournaments.filter(t => !ownedCatIds.has(t.id)),
          };
        });
        return {};
      } finally {
        set({ suppressAuthReload: false });
      }
    },

    openMyPage: () => set({ myPageOpen: true }),
    closeMyPage: () => set({ myPageOpen: false }),
    openPasswordRecovery: () => set({ passwordRecoveryOpen: true, myPageOpen: false, privacyOpen: false }),
    closePasswordRecovery: () => {
      const url = new URL(window.location.href);
      url.searchParams.delete('password-reset');
      url.hash = '';
      history.replaceState('', document.title, `${url.pathname}${url.search}`);
      set({ passwordRecoveryOpen: false });
    },

    openPrivacy: () => set({ privacyOpen: true }),
    closePrivacy: () => set({ privacyOpen: false }),

    redeemCollabKey: async (eventId, key, captchaToken) => {
      // 未ログインなら匿名セッションを自動作成（審判はアカウント登録不要でキーだけで編集できる）
      if (!get().user) {
        set({ suppressAuthReload: true });
        try {
          const { data: anonData, error: anonErr } = await supabase.auth.signInAnonymously({ options: { captchaToken } });
          if (anonErr || !anonData.user) {
            console.error('[FencingDraw] Anonymous sign-in failed:', anonErr);
            return { ok: false, error: '認証に失敗しました。時間をおいて再度お試しください。' };
          }
          set({ user: anonData.user });
        } finally {
          set({ suppressAuthReload: false });
        }
      }
      const { data, error } = await supabase.rpc('redeem_collab_key', {
        p_tournament_id: eventId,
        p_key: key,
      });
      if (error) {
        const msg = error.message.includes('too many attempts')
          ? '試行回数が上限に達しました。しばらくしてから再度お試しください。'
          : 'エラーが発生しました。';
        return { ok: false, error: msg };
      }
      if (data === true) {
        set(s => ({ editorEventIds: s.editorEventIds.includes(eventId) ? s.editorEventIds : [...s.editorEventIds, eventId] }));
        return { ok: true };
      }
      return { ok: false, error: 'キーが正しくないか、共同編集が許可されていません。' };
    },

    setCollabSettings: async (eventId, enabled, key) => {
      const { error } = await supabase.rpc('set_collab_key', {
        p_tournament_id: eventId,
        p_enabled: enabled,
        p_key: enabled ? (key ?? null) : null,
      });
      if (error) return { ok: false, error: 'エラーが発生しました。' };
      set(s => ({ collabEnabledMap: { ...s.collabEnabledMap, [eventId]: enabled } }));
      return { ok: true };
    },

    migrateFromLocalStorage: async () => {
      const { user } = get();
      if (!user) return;
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) { set({ hasLocalData: false }); return; }
      try {
        const parsed = JSON.parse(raw);
        const state = parsed.state ?? parsed;
        const oldEvents: TournamentEvent[] = Array.isArray(state.events) ? state.events : [];
        const oldTournaments: Tournament[] = (Array.isArray(state.tournaments) ? state.tournaments : []).map(migrateTournament);

        // すでに unlinked な tournament を event でラップ
        if (oldEvents.length === 0) {
          for (const t of oldTournaments) {
            if (!t.eventId) {
              const eid = generateId();
              t.eventId = eid;
              oldEvents.push({
                id: eid, name: t.name || '無題大会', date: t.date, venue: '', pin: '',
                status: (t.status === '終了' ? '終了' : t.status === '進行中' ? '実施中' : '未') as EventStatus,
                categoryIds: [t.id],
              });
            }
          }
        }

        for (const event of oldEvents) {
          await supabase.from('tournaments').upsert(
            buildEventRow(event, oldTournaments, user.id), { onConflict: 'id' },
          );
        }

        localStorage.removeItem(LS_KEY);
        set({ hasLocalData: false });
        await get().initializeStore();
      } catch (err) {
        console.error('[FencingDraw] Migration failed:', err);
      }
    },

    // ── イベント管理 ────────────────────────────────────────
    createEvent: (data) => {
      const { user } = get();
      const id = generateId();
      const event: TournamentEvent = { ...data, id, categoryIds: [], ownerId: user?.id };
      set(s => ({ events: [event, ...s.events] }));
      saveEvent(id);
      return id;
    },

    updateEvent: (id, updates, immediate = false) => {
      set(s => ({ events: s.events.map(e => e.id === id ? { ...e, ...updates } : e) }));
      if (immediate) saveEvent(id);
      else scheduleSave(id, 500);
    },

    duplicateEvent: (id) => {
      const { events, tournaments, user } = get();
      const source = events.find(event => event.id === id);
      if (!source || !user) return null;
      const newId = generateId();
      const categories = tournaments
        .filter(tournament => source.categoryIds.includes(tournament.id))
        .sort((a, b) => source.categoryIds.indexOf(a.id) - source.categoryIds.indexOf(b.id))
        .map((tournament): Tournament => ({
          ...tournament,
          id: generateId(), eventId: newId, status: '準備中',
          phases: tournament.phases.map(phase => ({ ...phase, id: generateId() })),
          fencers: [], phaseRuntimes: [], activePhaseIdx: -1,
        }));
      const event: TournamentEvent = {
        ...source, id: newId, ownerId: user.id, name: `${source.name}（コピー）`, status: '未', pin: '',
        categoryIds: categories.map(category => category.id),
        schedule: source.schedule?.map(item => ({ id: generateId(), time: item.time, title: item.title })),
        calls: [],
      };
      set(s => ({ events: [event, ...s.events], tournaments: [...s.tournaments, ...categories] }));
      saveEvent(newId);
      return newId;
    },

    exportEventBackup: (id) => {
      const { events, tournaments } = get();
      const event = events.find(item => item.id === id);
      return event ? buildEventBackup(event, tournaments) : null;
    },

    // 既存の大会を上書きしないよう、必ず新しいIDで取り込む。
    restoreEventBackup: (json) => {
      const { user } = get();
      if (!user) throw new Error('ログインしてください。');
      const backup = parseEventBackup(json);
      const newId = generateId();
      const categories = backup.categories.map(category => ({
        ...migrateTournament(category), id: generateId(), eventId: newId,
      }));
      const event: TournamentEvent = {
        id: newId, ownerId: user.id, pin: '', calls: [],
        name: backup.event.name, date: backup.event.date ?? '', venue: backup.event.venue ?? '',
        status: backup.event.status ?? '未', schedule: backup.event.schedule ?? [],
        categoryIds: categories.map(category => category.id),
      };
      set(s => ({ events: [event, ...s.events], tournaments: [...s.tournaments, ...categories] }));
      saveEvent(newId);
      return newId;
    },

    deleteEvent: async (id) => {
      const { events } = get();
      const event = events.find(e => e.id === id);
      if (!event) return;
      const keepIds = new Set(event.categoryIds);
      set(s => ({
        events: s.events.filter(e => e.id !== id),
        tournaments: s.tournaments.filter(t => !keepIds.has(t.id)),
        currentId: keepIds.has(s.currentId ?? '') ? null : s.currentId,
        currentEventId: s.currentEventId === id ? null : s.currentEventId,
      }));
      await supabase.from('tournaments').delete().eq('id', id);
    },

    addCategory: (eventId, weapon, gender, ageCategory, ageCategoryCustom = '', format = '個人') => {
      const t = defaultTournament();
      const category: Tournament = { ...t, eventId, weapon, gender, ageCategory, ageCategoryCustom, format, name: '' };
      set(s => ({
        tournaments: [...s.tournaments, category],
        events: s.events.map(e => e.id === eventId ? { ...e, categoryIds: [...e.categoryIds, category.id] } : e),
      }));
      saveEvent(eventId);
      return category.id;
    },

    removeCategory: (categoryId) => {
      const { tournaments } = get();
      const t = tournaments.find(x => x.id === categoryId);
      const eventId = t?.eventId;
      set(s => ({
        tournaments: s.tournaments.filter(t => t.id !== categoryId),
        events: s.events.map(e => ({ ...e, categoryIds: e.categoryIds.filter(id => id !== categoryId) })),
        currentId: s.currentId === categoryId ? null : s.currentId,
        currentEventId: s.currentId === categoryId ? (eventId ?? null) : s.currentEventId,
      }));
      if (eventId) saveEvent(eventId);
    },

    // ── ホーム画面 ──────────────────────────────────────────
    openEvent: (eventId) => set({ currentEventId: eventId, currentId: null }),
    closeEvent: () => set({ currentEventId: null, currentId: null }),

    createTournament: () => {
      const t = defaultTournament();
      set(s => ({ tournaments: [t, ...s.tournaments], currentId: t.id, viewMode: 'admin' }));
    },

    openTournament: (id) => {
      const { tournaments } = get();
      const t = tournaments.find(x => x.id === id);
      set({ currentId: id, viewMode: 'viewer', currentEventId: t?.eventId ?? null });
    },
    closeTournament: () => set({ currentId: null }),

    duplicateTournament: (id) => {
      const { tournaments } = get();
      const src = tournaments.find(t => t.id === id);
      if (!src) return;
      const copy: Tournament = {
        ...JSON.parse(JSON.stringify(src)), id: generateId(),
        name: `${src.name}（コピー）`, status: '準備中',
        phases: src.phases.map(p => ({ ...p, id: generateId() })),
        phaseRuntimes: [], activePhaseIdx: -1,
      };
      set(s => ({ tournaments: [copy, ...s.tournaments] }));
    },

    deleteTournament: (id) =>
      set(s => ({ tournaments: s.tournaments.filter(t => t.id !== id), currentId: s.currentId === id ? null : s.currentId })),

    setTournamentStatus: (id, status) =>
      set(s => ({ tournaments: s.tournaments.map(t => t.id === id ? { ...t, status } : t) })),

    exportTournamentJSON: (id) => JSON.stringify(get().tournaments.find(x => x.id === id) ?? {}, null, 2),

    importTournamentJSON: (json) => {
      try {
        const data = JSON.parse(json);
        const migrated = migrateTournament(data);
        set(s => {
          const exists = s.tournaments.some(t => t.id === migrated.id);
          const tournaments = exists ? s.tournaments.map(t => t.id === migrated.id ? migrated : t) : [migrated, ...s.tournaments];
          return { tournaments };
        });
        alert('インポートしました。');
      } catch { alert('JSONの読み込みに失敗しました'); }
    },

    // ── 閲覧モード ──────────────────────────────────────────
    setViewMode: (mode) => set({ viewMode: mode }),

    // ── 大会設定 ────────────────────────────────────────────
    setTournamentField: (field, value) =>
      updateCurrentTournament('大会設定', tournament => ({ ...tournament, [field]: value })),

    setPhases: phases =>
      updateCurrentTournament('試合形式の変更', tournament => ({ ...tournament, phases })),

    updatePhaseConfig: (phaseId, updates) =>
      updateCurrentTournament('試合形式の変更', tournament => ({
        ...tournament,
        phases: tournament.phases.map(phase =>
          phase.id === phaseId ? { ...phase, ...updates } as PhaseConfig : phase
        ),
      })),

    setPoolPhaseField: (key, value) =>
      updateCurrentTournament('試合形式の変更', tournament => {
        const poolPhase = tournament.phases.find(phase => phase.type === 'pool') as PoolPhaseConfig | undefined;
        if (!poolPhase) return tournament;
        return {
          ...tournament,
          phases: tournament.phases.map(phase =>
            phase.id === poolPhase.id ? { ...phase, [key]: value } : phase
          ),
        };
      }),

    setDEPhaseField: (key, value) =>
      updateCurrentTournament('試合形式の変更', tournament => {
        const dePhase = tournament.phases.find(phase => phase.type === 'de') as DEPhaseConfig | undefined;
        if (!dePhase) return tournament;
        return {
          ...tournament,
          phases: tournament.phases.map(phase =>
            phase.id === dePhase.id ? { ...phase, [key]: value } : phase
          ),
        };
      }),

    // ── 選手管理 ────────────────────────────────────────────
    addFencer: fencer =>
      updateCurrentTournament('選手の追加', tournament => ({
        ...tournament,
        fencers: [...tournament.fencers, { ...fencer, id: generateId() }],
      }), true),

    updateFencer: (id, updates) =>
      updateCurrentTournament('選手情報の変更', tournament => ({
        ...tournament,
        fencers: tournament.fencers.map(fencer => fencer.id === id ? { ...fencer, ...updates } : fencer),
      })),

    updateFencers: (ids, updates) =>
      updateCurrentTournament('選手情報の変更', tournament => ({
        ...tournament,
        fencers: tournament.fencers.map(fencer => ids.includes(fencer.id) ? { ...fencer, ...updates } : fencer),
      })),

    // 受付結果の到着と欠席を1回の操作で反映する。「元に戻す」でまとめて戻せる。
    applyCheckin: (arrivedIds, absentIds) =>
      updateCurrentTournament('受付結果の取り込み', tournament => ({
        ...tournament,
        fencers: tournament.fencers.map(fencer =>
          arrivedIds.includes(fencer.id) ? { ...fencer, arrived: true, absent: false }
            : absentIds.includes(fencer.id) ? { ...fencer, arrived: false, absent: true }
              : fencer),
      }), true),

    deleteFencer: id =>
      updateCurrentTournament('選手の削除', tournament => ({
        ...tournament,
        fencers: tournament.fencers.filter(fencer => fencer.id !== id),
      }), true),

    importFencers: fencers =>
      updateCurrentTournament('CSVインポート', tournament => ({
        ...tournament,
        fencers: [...tournament.fencers, ...fencers.map(fencer => ({ ...fencer, id: generateId() }))],
      })),

    // ── フェーズ遷移 ────────────────────────────────────────
    startFirstPhase: () =>
      updateCurrentTournament('組み合わせの作成', tournament => {
          const firstConfig = tournament.phases[0];
          if (!firstConfig) return tournament;
          let newRuntime: PhaseRuntime;
          const entrants = presentFencers(tournament.fencers);
          const seeded = entrants.some(fencer => fencer.seed !== undefined);
          const inputFencerIds = entrants.map(fencer => fencer.id);
          if (firstConfig.type === 'pool') {
            const pools = seeded
              ? drawPools(entrants, firstConfig.maxPoolSize)
              : assignPools(entrants, firstConfig.maxPoolSize);
            newRuntime = { phaseId: firstConfig.id, type: 'pool', pools, subPhase: 'running', inputFencerIds };
          } else {
            const fakeStats: FencerStats[] = sortBySeed(entrants).map((fencer, index) => ({
              fencerId: fencer.id, victories: 0, matches: 0, vm: 0,
              touchesScored: 0, touchesReceived: 0, indicator: 0,
              poolRank: index + 1, globalRank: index + 1, advanced: true,
            }));
            const deConfig = firstConfig as DEPhaseConfig;
            const deMatches = buildBracket(fakeStats, deConfig.thirdPlace, deConfig.classificationPlacements);
            newRuntime = { phaseId: firstConfig.id, type: 'de', deMatches, inputFencerIds };
          }
          const existingRuntimes = tournament.phaseRuntimes.filter(runtime => runtime.phaseId !== firstConfig.id);
          return {
            ...tournament,
            phaseRuntimes: [...existingRuntimes, newRuntime],
            activePhaseIdx: 0,
            status: '進行中',
          };
      }, true),

    setPoolSubPhase: sub =>
      updateCurrentTournament('画面の移動', tournament => {
        const config = getActiveConfig(tournament);
        if (!config || config.type !== 'pool') return tournament;
        return {
          ...tournament,
          phaseRuntimes: tournament.phaseRuntimes.map(runtime =>
            runtime.phaseId === config.id && runtime.type === 'pool' ? { ...runtime, subPhase: sub } : runtime
          ),
        };
      }, true),

    startNextPhase: () =>
      updateCurrentTournament('次のフェーズへ進む', tournament => {
          const nextIdx = tournament.activePhaseIdx + 1;
          if (nextIdx >= tournament.phases.length) {
            return { ...tournament, activePhaseIdx: tournament.phases.length, status: '終了' };
          }
          const nextConfig = tournament.phases[nextIdx];
          const existingRuntime = tournament.phaseRuntimes.find(runtime => runtime.phaseId === nextConfig.id);
          if (existingRuntime) return { ...tournament, activePhaseIdx: nextIdx };
          const advancedIds = computeAdvancedFencerIds(tournament);
          let newRuntime: PhaseRuntime;
          if (nextConfig.type === 'pool') {
            const inputFencers = advancedIds
              .map(id => tournament.fencers.find(fencer => fencer.id === id))
              .filter(Boolean) as Fencer[];
            const pools = assignPools(inputFencers, nextConfig.maxPoolSize);
            newRuntime = { phaseId: nextConfig.id, type: 'pool', pools, subPhase: 'running', inputFencerIds: advancedIds };
          } else {
            const fakeStats: FencerStats[] = advancedIds.map((id, index) => ({
              fencerId: id, victories: 0, matches: 0, vm: 0,
              touchesScored: 0, touchesReceived: 0, indicator: 0,
              poolRank: index + 1, globalRank: index + 1, advanced: true,
            }));
            const deMatches = buildBracket(fakeStats, nextConfig.thirdPlace, nextConfig.classificationPlacements);
            newRuntime = { phaseId: nextConfig.id, type: 'de', deMatches, inputFencerIds: advancedIds };
          }
          const existingRuntimes = tournament.phaseRuntimes.filter(runtime => runtime.phaseId !== nextConfig.id);
          return { ...tournament, phaseRuntimes: [...existingRuntimes, newRuntime], activePhaseIdx: nextIdx };
      }, true),

    goBackToEntry: () =>
      updateCurrentTournament('画面の移動', tournament => ({ ...tournament, activePhaseIdx: -1 }), true),

    goToPreviousPhase: () =>
      updateCurrentTournament('画面の移動', tournament => ({
        ...tournament,
        activePhaseIdx: Math.max(-1, tournament.activePhaseIdx - 1),
      }), true),

    generatePools: () => get().startFirstPhase(),
    generateBracket: () => get().startNextPhase(),
    setAppPhase: (phase) => {
      const { setPoolSubPhase, goBackToEntry } = get();
      if (phase === 'entry') return goBackToEntry();
      if (phase === 'pool') return setPoolSubPhase('running');
      if (phase === 'advancement') return setPoolSubPhase('advancement');
    },

    // ── プールスコア ────────────────────────────────────────
    updateBout: (poolId, boutId, updates) =>
      updateCurrentTournament('プールの得点', tournament => ({
          ...tournament,
          phaseRuntimes: tournament.phaseRuntimes.map(runtime =>
            runtime.type !== 'pool' ? runtime : {
              ...runtime,
              pools: runtime.pools.map(pool =>
                pool.id !== poolId ? pool : {
                  ...pool,
                  bouts: pool.bouts.map(bout => bout.id !== boutId ? bout : { ...bout, ...updates }),
                }
              ),
            }
          ),
      })),

    // 得点を消して組み直す。確認は呼び出し側で行う。
    redrawPools: () =>
      updateCurrentTournament('プールの再抽選', tournament => {
        const config = getActiveConfig(tournament);
        const runtime = getActiveRuntime(tournament);
        if (config?.type !== 'pool' || runtime?.type !== 'pool') return tournament;
        // 大会前シードを使うのは最初のフェーズだけ。以降は前フェーズの通過者を抽選する。
        const isFirstPhase = tournament.activePhaseIdx === 0;
        const entrants = tournament.fencers
          .filter(fencer => runtime.inputFencerIds.includes(fencer.id))
          .map(fencer => isFirstPhase ? fencer : { ...fencer, seed: undefined });
        const pools = drawPools(entrants, config.maxPoolSize);
        return {
          ...tournament,
          phaseRuntimes: tournament.phaseRuntimes.map(item =>
            item.phaseId === runtime.phaseId ? { ...runtime, pools } : item
          ),
        };
      }, true),

    assignPoolPistes: (pisteCount) =>
      updateCurrentTournament('ピストの一括割り当て', tournament => {
        const runtime = getActiveRuntime(tournament);
        if (runtime?.type !== 'pool' || pisteCount < 1) return tournament;
        return {
          ...tournament,
          phaseRuntimes: tournament.phaseRuntimes.map(item => item.phaseId !== runtime.phaseId ? item : {
            ...runtime,
            pools: runtime.pools.map(pool => ({
              ...pool,
              bouts: pool.bouts.map(bout => ({ ...bout, pisteNumber: (pool.index % pisteCount) + 1 })),
            })),
          }),
        };
      }, true),

    setBoutPiste: (poolId, boutId, pisteNumber) =>
      updateCurrentTournament('ピストの変更', tournament => ({
          ...tournament,
          phaseRuntimes: tournament.phaseRuntimes.map(runtime =>
            runtime.type !== 'pool' ? runtime : {
              ...runtime,
              pools: runtime.pools.map(pool =>
                pool.id !== poolId ? pool : {
                  ...pool,
                  bouts: pool.bouts.map(bout => bout.id !== boutId ? bout : { ...bout, pisteNumber }),
                }
              ),
            }
          ),
      }), true),

    setFencerWithdrawn: (poolId, fencerId, withdrawn) =>
      updateCurrentTournament('棄権の変更', tournament => ({
          ...tournament,
          phaseRuntimes: tournament.phaseRuntimes.map(runtime =>
            runtime.type !== 'pool' ? runtime : {
              ...runtime,
              pools: runtime.pools.map(pool => {
                if (pool.id !== poolId) return pool;
                const current = pool.withdrawnFencerIds ?? [];
                const next = withdrawn
                  ? [...new Set([...current, fencerId])]
                  : current.filter(id => id !== fencerId);
                return { ...pool, withdrawnFencerIds: next };
              }),
            }
          ),
      }), true),

    // ── DEブラケット ────────────────────────────────────────
    updateDEMatch: (matchId, updates) =>
      updateCurrentTournament('トーナメントの結果', tournament => ({
          ...tournament,
          phaseRuntimes: tournament.phaseRuntimes.map(runtime =>
            runtime.type !== 'de' ? runtime : {
              ...runtime,
              deMatches: runtime.deMatches.map(match => match.id !== matchId ? match : { ...match, ...updates }),
            }
          ),
      })),

    confirmDEMatch: matchId => {
      const { tournaments, currentId } = get();
      const t = getCurrent(tournaments, currentId);
      if (!t) return;
      const deRuntime = getActiveRuntime(t) as DEPhaseRuntime | null;
      if (!deRuntime || deRuntime.type !== 'de') return;
      const updated = advanceWinner(deRuntime.deMatches, matchId);
      updateCurrentTournament('トーナメントの結果', tournament => ({
        ...tournament,
        phaseRuntimes: tournament.phaseRuntimes.map(runtime =>
          runtime.phaseId === deRuntime.phaseId ? { ...runtime, deMatches: updated } : runtime
        ),
      }), true);
    },

    revertDEMatch: matchId => {
      const { tournaments, currentId } = get();
      const t = getCurrent(tournaments, currentId);
      if (!t) return;
      const deRuntime = getActiveRuntime(t) as DEPhaseRuntime | null;
      if (!deRuntime || deRuntime.type !== 'de') return;
      const updated = revertDEMatchUtil(deRuntime.deMatches, matchId);
      updateCurrentTournament('結果の取り消し', tournament => ({
        ...tournament,
        phaseRuntimes: tournament.phaseRuntimes.map(runtime =>
          runtime.phaseId === deRuntime.phaseId ? { ...runtime, deMatches: updated } : runtime
        ),
      }), true);
    },

    // ── ログ ────────────────────────────────────────────────
    saveTournamentLog: () => {
      const { tournaments, currentId, logs } = get();
      const t = getCurrent(tournaments, currentId);
      if (!t) return '';
      const logId = generateId();
      const entry: TournamentLog = {
        id: logId, tournamentId: t.id,
        name: t.name || '無題大会', date: t.date, weapon: t.weapon, gender: t.gender,
        fencerCount: t.fencers.length, savedAt: new Date().toISOString(),
        snapshot: JSON.parse(JSON.stringify(t)),
      };
      set(s => ({
        logs: [entry, ...logs],
        tournaments: updateCurrent(s.tournaments, s.currentId, x => ({ ...x, status: '終了' })),
      }));
      // logsも同時更新するため、カテゴリ専用ヘルパーには統合しない。
      saveCurrentEvent(true);
      return logId;
    },

    deleteLog: (id) => set(s => ({ logs: s.logs.filter(l => l.id !== id) })),

    restoreFromLog: (id) => {
      const { logs } = get();
      const log = logs.find(l => l.id === id);
      if (!log) return;
      const restored = migrateTournament(JSON.parse(JSON.stringify(log.snapshot)));
      set(s => {
        const exists = s.tournaments.some(t => t.id === restored.id);
        const tournaments = exists ? s.tournaments.map(t => t.id === restored.id ? restored : t) : [restored, ...s.tournaments];
        return { tournaments, currentId: restored.id };
      });
      // currentIdを復元先へ切り替えてから、その大会を保存する必要がある。
      saveCurrentEvent(true);
    },

    // ── レガシー ────────────────────────────────────────────
    exportJSON: () => {
      const { tournaments, currentId } = get();
      return JSON.stringify(getCurrent(tournaments, currentId) ?? {}, null, 2);
    },
    importJSON: (json) => get().importTournamentJSON(json),
    resetTournament: () => {
      const t = defaultTournament();
      set(s => ({ tournaments: [t, ...s.tournaments], currentId: t.id }));
    },
  };
});

// ── useTournament: 後方互換フィールド付きで返す ────────────────────────
export function useTournament() {
  const { tournaments, currentId } = useStore();
  const raw = tournaments.find(t => t.id === currentId);
  if (!raw) return null;

  const isResultsPhase = raw.activePhaseIdx >= raw.phases.length;
  const activeConfig = (!isResultsPhase && raw.activePhaseIdx >= 0) ? raw.phases[raw.activePhaseIdx] : null;
  const activeRuntime = activeConfig ? raw.phaseRuntimes.find(r => r.phaseId === activeConfig.id) ?? null : null;

  const lastPoolRuntime = [...raw.phaseRuntimes].reverse().find(r => r.type === 'pool') ?? null;
  const lastDeRuntime   = [...raw.phaseRuntimes].reverse().find(r => r.type === 'de')   ?? null;

  const pools = activeRuntime?.type === 'pool' ? activeRuntime.pools
    : (lastPoolRuntime?.type === 'pool' ? lastPoolRuntime.pools : []);
  const deMatches = activeRuntime?.type === 'de' ? activeRuntime.deMatches
    : (lastDeRuntime?.type === 'de' ? lastDeRuntime.deMatches : []);

  const lastPoolConfig = lastPoolRuntime ? raw.phases.find(p => p.id === lastPoolRuntime.phaseId) as PoolPhaseConfig | undefined : undefined;
  const lastDeConfig   = lastDeRuntime   ? raw.phases.find(p => p.id === lastDeRuntime.phaseId)   as DEPhaseConfig   | undefined : undefined;

  const poolPhase = (activeConfig?.type === 'pool' ? activeConfig : lastPoolConfig) ?? null;
  const dePhase   = (activeConfig?.type === 'de'   ? activeConfig : lastDeConfig)   ?? null;

  let appPhase: AppPhase;
  if (raw.activePhaseIdx === -1) appPhase = 'entry';
  else if (isResultsPhase) appPhase = 'results';
  else if (activeConfig?.type === 'pool') appPhase = (activeRuntime?.type === 'pool' && activeRuntime.subPhase === 'advancement') ? 'advancement' : 'pool';
  else appPhase = 'bracket';

  return {
    ...raw, appPhase, pools, deMatches,
    poolPhase: (poolPhase ?? { id: '', type: 'pool' as const, maxPoolSize: 7, advancement: { type: 'percent' as const, value: 70 } }),
    dePhase:   (dePhase   ?? { id: '', type: 'de'   as const, thirdPlace: true, classification: false, classificationPlacements: [4] }),
  };
}
