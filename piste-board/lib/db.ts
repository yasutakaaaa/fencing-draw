import 'server-only'
import postgres from 'postgres'
import type { Piste, PisteChange } from './pistes'

type Row = { id: number; busy: boolean; revision: number; updated: Date }

let client: postgres.Sql | undefined

function sql(): postgres.Sql {
  if (client) return client
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname)
  client = postgres(url, {
    ssl: local ? false : 'require',
    prepare: false, // Transaction poolerは名前付きプリペアド文を引き継がない
    max: 5,
    idle_timeout: 20,
    connect_timeout: 5,
  })
  return client
}

export async function listPistes(): Promise<Piste[]> {
  const rows = await sql()<Row[]>`
    SELECT id, busy, revision, updated FROM public.pistes ORDER BY id`
  return rows.map((row) => ({ ...row, updated: row.updated.toISOString() }))
}

/** 画面で見ていたrevisionのままなら変更する。先着1件だけがtrueになる。 */
export async function changePiste({ id, busy, revision }: PisteChange): Promise<boolean> {
  const rows = await sql()`
    UPDATE public.pistes
    SET busy = ${busy}, revision = revision + 1, updated = now()
    WHERE id = ${id} AND revision = ${revision} AND busy <> ${busy}
    RETURNING id`
  return rows.length === 1
}
