'use client'

import { useState } from 'react'
import { usePistes } from '@/hooks/usePistes'
import {
  filterPistes,
  formatTime,
  formatTimeWithSeconds,
  PISTE_COUNT,
  pisteLabel,
  type Filter,
  type Piste,
} from '@/lib/pistes'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: '全件' },
  { value: 'free', label: '空き' },
  { value: 'busy', label: '使用中' },
]
const EMPTY_TEXT: Record<Filter, string> = {
  all: '',
  free: '空いているピストはありません',
  busy: '使用中のピストはありません',
}
const ALL_IDS = Array.from({ length: PISTE_COUNT }, (_, i) => i + 1)

export default function Page() {
  const { pistes, checkedAt, stale, refreshing, pending, notice, refresh, toggle } = usePistes()
  const [filter, setFilter] = useState<Filter>('all')

  const busyCount = pistes?.filter((piste) => piste.busy).length
  const freeCount = busyCount === undefined ? undefined : PISTE_COUNT - busyCount
  const shown = pistes && filterPistes(pistes, filter)

  return (
    <main>
      <header>
        <h1>ピスト利用状況</h1>
        <p>使い始めるときと終わったときに、使うピストの番号を押してください。</p>
      </header>

      <dl className="counts">
        <Count kind="free" label="空き" value={freeCount} />
        <Count kind="busy" label="使用中" value={busyCount} />
      </dl>

      <div className="toolbar">
        <div className="filters" role="group" aria-label="表示の絞り込み">
          {FILTERS.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="refresh" aria-disabled={refreshing} onClick={() => void refresh()}>
          更新
        </button>
      </div>
      <p className="checked">
        最終確認 {checkedAt === null ? '--:--:--' : formatTimeWithSeconds(checkedAt)}
      </p>

      {stale && (
        <p className="warning" role="alert">
          {pistes
            ? '通信できません。表示は最終確認時点の古い情報です。再取得できるまで変更できません。'
            : '状態を取得できません。通信環境を確認してください。自動で再取得します。'}
        </p>
      )}

      {shown === null ? (
        <ul className="grid" aria-label="ピスト一覧" aria-busy="true">
          {ALL_IDS.map((id) => (
            <li key={id} className="piste loading">
              <span className="number">{pisteLabel(id)}</span>
              <span className="state">確認中</span>
            </li>
          ))}
        </ul>
      ) : shown.length === 0 ? (
        <p className="empty">{EMPTY_TEXT[filter]}</p>
      ) : (
        <ul className="grid" aria-label="ピスト一覧">
          {shown.map((piste) => (
            <li key={piste.id}>
              <PisteButton
                piste={piste}
                saving={pending.has(piste.id)}
                locked={stale}
                onPress={() => void toggle(piste)}
              />
            </li>
          ))}
        </ul>
      )}

      <div className="notice-area" role="status">
        {notice && <p className={`notice ${notice.kind}`}>{notice.text}</p>}
      </div>
    </main>
  )
}

function Count({ kind, label, value }: { kind: 'free' | 'busy'; label: string; value: number | undefined }) {
  return (
    <div className={kind}>
      <dt>{label}</dt>
      <dd>
        <strong data-testid={`count-${kind}`}>{value ?? '--'}</strong>
        <span> / {PISTE_COUNT}</span>
      </dd>
    </div>
  )
}

type PisteButtonProps = { piste: Piste; saving: boolean; locked: boolean; onPress: () => void }

function PisteButton({ piste, saving, locked, onPress }: PisteButtonProps) {
  const { id, busy, updated } = piste
  const state = busy ? '使用中' : '空き'
  const since = busy ? formatTime(updated) : null
  const action = saving ? '更新中' : locked ? '現在は変更できません' : `押すと${busy ? '空き' : '使用中'}にします`
  const label = [`${pisteLabel(id)}番`, state, since && `${since}開始`, action].filter(Boolean).join('、')

  return (
    <button
      type="button"
      className={`piste ${busy ? 'busy' : 'free'}`}
      aria-label={label}
      aria-disabled={saving || locked}
      aria-busy={saving}
      onClick={onPress}
    >
      <span className="number">{pisteLabel(id)}</span>
      <span className="state">{saving ? '更新中' : state}</span>
      <span className="since">{since && !saving ? `${since}〜` : ''}</span>
    </button>
  )
}
