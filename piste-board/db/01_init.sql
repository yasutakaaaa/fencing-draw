-- 再実行しても利用中のデータは消えない。
CREATE TABLE IF NOT EXISTS public.pistes (
  id integer PRIMARY KEY CHECK (id BETWEEN 1 AND 22),
  busy boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pistes ENABLE ROW LEVEL SECURITY;
INSERT INTO public.pistes (id)
SELECT generate_series(1,22) ON CONFLICT (id) DO NOTHING;
