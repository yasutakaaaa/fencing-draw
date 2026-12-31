// Supabase 無料プランは7日間アクセスがないとプロジェクトを一時停止する。
// Vercel Cron から1日1回呼び出し、公開読み取り可能な tournaments を1件だけ読む。
// 接続情報はVercelに設定済みの VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY を使う。
export default async function handler(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
    res.status(401).json({ ok: false });
    return;
  }

  const url = process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    res.status(500).json({ ok: false, error: 'Supabase env vars are missing' });
    return;
  }

  const response = await fetch(`${url}/rest/v1/tournaments?select=id&limit=1`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
  });

  res.status(response.ok ? 200 : 502).json({ ok: response.ok, status: response.status });
}
