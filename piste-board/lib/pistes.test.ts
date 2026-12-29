import { describe, expect, it } from 'vitest'
import { filterPistes, formatTime, mergePistes, parseChange, parsePistes, type Piste } from './pistes'

const list = (overrides: Partial<Piste>[] = []): Piste[] =>
  Array.from({ length: 22 }, (_, i) => ({
    id: i + 1,
    busy: false,
    revision: 0,
    updated: '2026-12-27T01:05:00.000Z',
    ...overrides.find((o) => o.id === i + 1),
  }))

describe('parseChange', () => {
  it('正しい変更を受け付ける', () => {
    expect(parseChange({ id: 7, busy: false, revision: 3 })).toEqual({ id: 7, busy: false, revision: 3 })
  })
  it.each([
    null,
    [],
    'x',
    { id: 0, busy: true, revision: 0 },
    { id: 23, busy: true, revision: 0 },
    { id: 1.5, busy: true, revision: 0 },
    { id: '7', busy: true, revision: 0 },
    { id: 7, busy: 'true', revision: 0 },
    { id: 7, busy: true, revision: -1 },
    { id: 7, busy: true, revision: 2 ** 31 },
    { id: 7, busy: true },
  ])('不正な値を拒否する: %j', (value) => {
    expect(parseChange(value)).toBeNull()
  })
})

describe('parsePistes', () => {
  it('番号順に並べ替える', () => {
    expect(parsePistes(list().reverse())?.map((p) => p.id)).toEqual(list().map((p) => p.id))
  })
  it('不足、重複、不正な日時を拒否する', () => {
    expect(parsePistes(list().slice(1))).toBeNull()
    expect(parsePistes([...list().slice(1), list()[1]])).toBeNull()
    expect(parsePistes(list([{ id: 3, updated: 'x' }]))).toBeNull()
    expect(parsePistes(undefined)).toBeNull()
  })
})

describe('mergePistes', () => {
  it('面ごとに新しいrevisionを残す', () => {
    const current = list([{ id: 7, busy: true, revision: 2 }])
    const incoming = list([
      { id: 7, busy: false, revision: 1 },
      { id: 8, busy: true, revision: 1 },
    ])
    const merged = mergePistes(current, incoming)
    expect(merged[6]).toMatchObject({ busy: true, revision: 2 })
    expect(merged[7]).toMatchObject({ busy: true, revision: 1 })
  })
})

it('絞り込みは状態で選ぶ', () => {
  const pistes = list([{ id: 7, busy: true }])
  expect(filterPistes(pistes, 'busy').map((p) => p.id)).toEqual([7])
  expect(filterPistes(pistes, 'free')).toHaveLength(21)
  expect(filterPistes(pistes, 'all')).toHaveLength(22)
})

it('時刻は日本時間の24時間表記', () => {
  expect(formatTime('2026-12-27T01:05:00.000Z')).toBe('10:05')
  expect(formatTime('2026-12-26T15:00:00.000Z')).toBe('00:00')
})
