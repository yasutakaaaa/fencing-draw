-- API専用の接続ロール。全件の参照と、状態3列の更新だけを許可する。
-- 実行後、パスワードを別途設定する（値をファイルやGitに残さない）:
--   ALTER ROLE piste_app PASSWORD '<長いランダム文字列>';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'piste_app') THEN
    CREATE ROLE piste_app LOGIN;
  END IF;
  -- Supabaseの公開API用ロールからの直接アクセスを外す。
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.pistes FROM anon, authenticated;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO piste_app;
GRANT SELECT, UPDATE (busy, revision, updated) ON public.pistes TO piste_app;

DROP POLICY IF EXISTS piste_app_select ON public.pistes;
CREATE POLICY piste_app_select ON public.pistes FOR SELECT TO piste_app USING (true);
DROP POLICY IF EXISTS piste_app_update ON public.pistes;
CREATE POLICY piste_app_update ON public.pistes FOR UPDATE TO piste_app USING (true) WITH CHECK (true);
