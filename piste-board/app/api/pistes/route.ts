import { changePiste, listPistes } from '@/lib/db'
import { parseChange } from '@/lib/pistes'

export const dynamic = 'force-dynamic'

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function unavailable(error: unknown) {
  console.error('pistes: database error', error)
  return json({ error: 'サーバーに接続できません。時間をおいて再取得してください' }, 503)
}

export async function GET() {
  try {
    return json({ pistes: await listPistes() })
  } catch (error) {
    return unavailable(error)
  }
}

export async function PATCH(request: Request) {
  const change = parseChange(await request.json().catch(() => null))
  if (!change) return json({ error: '変更内容が正しくありません' }, 400)
  try {
    const changed = await changePiste(change)
    const pistes = await listPistes()
    if (changed) return json({ pistes })
    return json({ pistes, error: '他の人が変更しました。現在の状態を確認してください' }, 409)
  } catch (error) {
    return unavailable(error)
  }
}
