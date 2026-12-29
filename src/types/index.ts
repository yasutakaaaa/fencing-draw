export type Weapon = 'フルーレ' | 'エペ' | 'サーブル';
export type Gender = '男子' | '女子' | '混合';
export type AgeCategory = 'ベテラン' | 'シニア' | 'ジュニア' | 'カデ' | 'その他';
export type TournamentFormat = '個人' | '団体';
export type TeamMatchFormat = 'relay' | 'wins' | 'wins9';  // リレー / 星取り5試合 / 星取り9試合
export type TournamentStatus = '準備中' | '進行中' | '終了';
export type EventStatus = '未' | '実施中' | '終了';
export type AdvancementType = 'percent' | 'count';
export type AppPhase = 'entry' | 'pool' | 'advancement' | 'bracket' | 'results';

// ── TournamentEvent（大会コンテナ）───────────────────────────────────
export interface TournamentEvent {
  id: string;
  ownerId?: string;
  name: string;
  date: string;
  venue: string;
  status: EventStatus;
  pin: string;
  categoryIds: string[];
  schedule?: ScheduleItem[];  // タイムテーブル
  calls?: EventCall[];        // 本部からの呼び出し
}

// ── タイムテーブル ────────────────────────────────────────────────────
export interface ScheduleItem {
  id: string;
  time: string;         // 予定時刻 HH:MM
  title: string;
  startedAt?: string;   // 実際に始まった時刻 HH:MM（未開始なら未設定）
}

// ── 呼び出し ──────────────────────────────────────────────────────────
export interface EventCall {
  id: string;
  target: string;       // 選手名・チーム名・所属など
  piste?: string;
  note?: string;
  createdAt: string;    // ISO 8601
  done: boolean;
}

export interface Fencer {
  id: string;
  lastName: string;
  firstName: string;
  lastNameKana: string;
  firstNameKana: string;
  club: string;
  grade?: string;
  seed?: number;        // 大会前シード（1が最上位）
  arrived?: boolean;    // 点呼で到着を確認した
  members?: string[];   // 団体戦のメンバー（番手順）。チーム名は lastName に入れる
  absent?: boolean;     // 欠席。組み合わせ作成の対象から外す
}

// 団体戦の星取表の1試合。勝数を Bout / DEMatch の得点として扱う。
export interface TeamBout {
  memberA: string;
  memberB: string;
  winner: 'A' | 'B' | null;
}

export interface Bout {
  id: string;
  fencerAId: string;
  fencerBId: string;
  scoreA: number | null;
  scoreB: number | null;
  winner: 'A' | 'B' | null;
  pisteNumber?: number;  // 試合場番号
  teamBouts?: TeamBout[];
}

export interface Pool {
  id: string;
  index: number;
  fencerIds: string[];
  bouts: Bout[];
  withdrawnFencerIds?: string[];  // 途中棄権した選手ID
}

export interface FencerStats {
  fencerId: string;
  victories: number;
  matches: number;
  vm: number;
  touchesScored: number;
  touchesReceived: number;
  indicator: number;
  poolRank: number;
  globalRank: number;
  advanced: boolean;
  withdrawn?: boolean;
}

export interface DEMatch {
  id: string;
  round: number;
  position: number;
  fencerAId: string | null;
  fencerBId: string | null;
  scoreA: number | null;
  scoreB: number | null;
  winner: 'A' | 'B' | null;
  isBye: boolean;
  teamBouts?: TeamBout[];
  pBlackSide?: 'A' | 'B';  // 消極的試合(t.124)でP黒を受けた側。受けた側の負けになる
  isThirdPlace?: boolean;
  classificationLevel?: number;  // 8=5-8位, 16=9-16位
  classificationRound?: number;
  placementStart?: number;
  placementEnd?: number;
}

// ── Phase configs (設定のみ、データなし) ──────────────────────────────
export interface PoolPhaseConfig {
  id: string;
  type: 'pool';
  maxPoolSize: number;
  advancement: { type: AdvancementType; value: number } | null;
}

export interface DEPhaseConfig {
  id: string;
  type: 'de';
  thirdPlace: boolean;
  classification: boolean;
  classificationPlacements: number[];  // [4]=3-4位, [4,8]=3-8位, [4,8,16]=3-16位
}

export type PhaseConfig = PoolPhaseConfig | DEPhaseConfig;

// ── Phase runtimes (実行時データ) ─────────────────────────────────────
export interface PoolPhaseRuntime {
  phaseId: string;
  type: 'pool';
  pools: Pool[];
  subPhase: 'running' | 'advancement';
  inputFencerIds: string[];
}

export interface DEPhaseRuntime {
  phaseId: string;
  type: 'de';
  deMatches: DEMatch[];
  inputFencerIds: string[];
}

export type PhaseRuntime = PoolPhaseRuntime | DEPhaseRuntime;

// ── Tournament（カテゴリ）───────────────────────────────────────────────
export interface Tournament {
  id: string;
  name: string;
  eventId?: string;
  date: string;
  weapon: Weapon;
  gender: Gender;
  ageCategory: AgeCategory;
  ageCategoryCustom?: string;
  format: TournamentFormat;   // 個人 / 団体
  teamMatchFormat?: TeamMatchFormat;  // 団体のみ。未設定はリレー
  status: TournamentStatus;
  fencers: Fencer[];

  phases: PhaseConfig[];
  phaseRuntimes: PhaseRuntime[];
  activePhaseIdx: number;
}

export interface TournamentLog {
  id: string;
  tournamentId: string;
  name: string;
  date: string;
  weapon: Weapon;
  gender: Gender;
  fencerCount: number;
  savedAt: string;
  snapshot: Tournament;
}
