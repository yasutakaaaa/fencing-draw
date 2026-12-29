# ピスト利用状況

大会会場のピスト22面の空き・使用中を、参加者と運営が同じ画面で共有するWebアプリです。

## 構成

- Next.js（App Router）/ TypeScript、Vercelに配置
- PostgreSQL（Supabase）。ブラウザは `/api/pistes` だけを呼び、DBには直接接続しない

|ファイル|役割|
|---|---|
|`app/page.tsx`|一覧、集計、絞り込み、通知の表示|
|`hooks/usePistes.ts`|取得、保存、通信復旧の管理|
|`app/api/pistes/route.ts`|GETとPATCH|
|`lib/db.ts`|DB接続とSQL|
|`lib/pistes.ts`|検証、更新番号の比較、表示形式|
|`db/`|初期化SQLと接続ロール|

## 公開までの手順

1. Supabaseでプロジェクトを作り、SQL Editorで `db/01_init.sql`、`db/02_role.sql` の順に実行する。
2. 同じくSQL Editorで `ALTER ROLE piste_app PASSWORD '<長いランダム文字列>';` を実行する。記号はURLで特別な意味を持つため、英数字だけにする。
3. Connect画面のTransaction pooler（ポート6543）の接続文字列をもとに、`.env.example` の形で `DATABASE_URL` を作る。
4. Vercelで新しいプロジェクトとしてこのリポジトリを読み込み、Root Directoryを `piste-board` にする。`DATABASE_URL` を環境変数に登録してデプロイする。Function RegionはSupabaseと同じ地域にする。

## 大会前の確認

- Supabaseの無料プランは1週間使わないと停止する。前日と当日朝に画面を開き、停止していればダッシュボードで再開する。
- 定期取得は1台あたり毎時1,200回。Vercel Hobbyの上限（関数呼び出し月100万回）は、延べ約830台時間で使い切る。
- URLを知る人は誰でも状態を変更できる。

全面を空きに戻すSQL（開いている画面と矛盾しないよう更新番号も進める）:

```sql
UPDATE public.pistes SET busy = false, revision = revision + 1, updated = now() WHERE busy;
```

## 開発と検証

```bash
npm install
npm run dev     # .env.local に DATABASE_URL が必要
npm run check   # lint、型検査、単体テスト、ビルド
```

ブラウザテストはローカルのPostgreSQLだけで動きます。実行のたびに表の状態を初期化します。

```bash
export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres   # 管理者
export DATABASE_URL=postgresql://piste_app@127.0.0.1:5432/postgres       # アプリ用
npm run build && npm run e2e
```
