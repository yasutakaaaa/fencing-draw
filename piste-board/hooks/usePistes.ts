'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { mergePistes, parsePistes, pisteLabel, type Piste } from '@/lib/pistes'

const POLL_MS = 3_000
const TIMEOUT_MS = 8_000
const SUCCESS_NOTICE_MS = 4_000

export type Notice = { kind: 'success' | 'error'; text: string }
type ApiResult = { status: number; pistes: Piste[] | null; error: string | null }

async function callApi(signal: AbortSignal, init?: RequestInit): Promise<ApiResult> {
  const response = await fetch('/api/pistes', { ...init, cache: 'no-store', signal })
  const body = (await response.json()) as { pistes?: unknown; error?: unknown }
  return {
    status: response.status,
    pistes: parsePistes(body.pistes),
    error: typeof body.error === 'string' ? body.error : null,
  }
}

export function usePistes() {
  const [pistes, setPistes] = useState<Piste[] | null>(null)
  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const [stale, setStale] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set())
  const [notice, setNotice] = useState<Notice | null>(null)

  // 再描画を待たずに判定する値。連打と重複取得の防止に使う。
  const loading = useRef<AbortController | null>(null)
  const saving = useRef(new Set<number>())
  const writable = useRef(false)

  const accept = useCallback((incoming: Piste[]) => {
    setPistes((current) => mergePistes(current, incoming))
    setCheckedAt(Date.now())
  }, [])

  const markStale = useCallback(() => {
    writable.current = false
    setStale(true)
  }, [])

  /** 全件取得。取得中なら何もしない。restart時は進行中の取得を捨てて取り直す。 */
  const refresh = useCallback(
    async (restart = false) => {
      if (loading.current) {
        if (!restart) return
        loading.current.abort()
      }
      const controller = new AbortController()
      loading.current = controller
      setRefreshing(true)
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
      try {
        const result = await callApi(controller.signal)
        if (loading.current !== controller) return
        if (result.status !== 200 || !result.pistes) throw new Error('unexpected response')
        accept(result.pistes)
        writable.current = true
        setStale(false)
      } catch {
        // 取り直しや画面非表示で捨てた取得は失敗として扱わない。
        if (loading.current === controller) markStale()
      } finally {
        clearTimeout(timer)
        if (loading.current === controller) {
          loading.current = null
          setRefreshing(false)
        }
      }
    },
    [accept, markStale],
  )

  const toggle = useCallback(
    async (piste: Piste) => {
      const { id, revision } = piste
      if (!writable.current || saving.current.has(id)) return
      const busy = !piste.busy
      const label = pisteLabel(id)
      saving.current.add(id)
      setPending(new Set(saving.current))
      setNotice(null)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
      try {
        const result = await callApi(controller.signal, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, busy, revision }),
        })
        if (result.pistes) accept(result.pistes)
        if (result.status === 200 && result.pistes) {
          setNotice({ kind: 'success', text: `${label}を${busy ? '使用中' : '空き'}にしました` })
        } else if (result.status >= 400 && result.status < 500 && result.error) {
          setNotice({ kind: 'error', text: `${label}：${result.error}` })
        } else {
          throw new Error('unexpected response')
        }
      } catch {
        // 保存の成否が不明。再送せず、取り直しが済むまで変更を止める。
        markStale()
        setNotice({
          kind: 'error',
          text: `${label}を保存できたか確認できません。再取得後の状態を確認してください`,
        })
        void refresh(true)
      } finally {
        clearTimeout(timer)
        saving.current.delete(id)
        setPending(new Set(saving.current))
      }
    },
    [accept, markStale, refresh],
  )

  // 成功通知は一覧に重なるため自動で消す。失敗通知は次の操作まで残す。
  useEffect(() => {
    if (notice?.kind !== 'success') return
    const timer = setTimeout(() => setNotice(null), SUCCESS_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = () => {
      clearInterval(timer)
      timer = undefined
    }
    const start = () => {
      stop()
      void refresh(true)
      timer = setInterval(() => void refresh(), POLL_MS)
    }
    const discard = () => {
      const current = loading.current
      loading.current = null
      current?.abort()
      setRefreshing(false)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        start()
      } else {
        stop()
        discard()
      }
    }
    const onOnline = () => {
      if (document.visibilityState === 'visible') start()
    }
    const onOffline = () => {
      discard()
      markStale()
    }

    onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      stop()
      discard()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [markStale, refresh])

  return { pistes, checkedAt, stale, refreshing, pending, notice, refresh, toggle }
}
