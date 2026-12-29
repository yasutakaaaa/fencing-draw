export const PISTE_COUNT = 22
const MAX_REVISION = 2_147_483_647

export type Piste = { id: number; busy: boolean; revision: number; updated: string }
export type PisteChange = Pick<Piste, 'id' | 'busy' | 'revision'>
export type Filter = 'all' | 'free' | 'busy'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

/** PATCHの本文を検証する。不正ならnull。 */
export function parseChange(value: unknown): PisteChange | null {
  if (!isRecord(value)) return null
  const { id, busy, revision } = value
  if (!isIntegerIn(id, 1, PISTE_COUNT)) return null
  if (typeof busy !== 'boolean') return null
  if (!isIntegerIn(revision, 0, MAX_REVISION)) return null
  return { id, busy, revision }
}

/** 応答のpistesを検証する。1〜22が重複なく揃わなければnull。番号順で返す。 */
export function parsePistes(value: unknown): Piste[] | null {
  if (!Array.isArray(value) || value.length !== PISTE_COUNT) return null
  const byId = new Map<number, Piste>()
  for (const item of value as unknown[]) {
    const change = parseChange(item)
    if (!change) return null
    const { updated } = item as Record<string, unknown>
    if (typeof updated !== 'string' || Number.isNaN(Date.parse(updated))) return null
    byId.set(change.id, { ...change, updated })
  }
  if (byId.size !== PISTE_COUNT) return null
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

/** 面ごとにrevisionを比べ、画面の値より古い応答では上書きしない。 */
export function mergePistes(current: Piste[] | null, incoming: Piste[]): Piste[] {
  if (!current) return incoming
  const shown = new Map(current.map((piste) => [piste.id, piste]))
  return incoming.map((next) => {
    const now = shown.get(next.id)
    return now && next.revision < now.revision ? now : next
  })
}

export function filterPistes(pistes: Piste[], filter: Filter): Piste[] {
  if (filter === 'all') return pistes
  return pistes.filter((piste) => piste.busy === (filter === 'busy'))
}

export function pisteLabel(id: number): string {
  return String(id).padStart(2, '0')
}

const timeFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const timeWithSecondsFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export function formatTime(value: string | number): string {
  return timeFormat.format(new Date(value))
}

export function formatTimeWithSeconds(value: string | number): string {
  return timeWithSecondsFormat.format(new Date(value))
}
