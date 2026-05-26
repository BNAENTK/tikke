-- 시청자 CRM 누적 카드 테이블. Supabase 대시보드 SQL Editor에 붙여서 실행

-- 1) 메인 테이블
CREATE TABLE IF NOT EXISTS public.viewer_crm (
  unique_id       text PRIMARY KEY,
  user_id         text,
  nickname        text,
  profile_pic_url text,
  total_diamond   bigint NOT NULL DEFAULT 0,
  visit_count     integer NOT NULL DEFAULT 0,
  gift_count      integer NOT NULL DEFAULT 0,
  first_seen      timestamptz NOT NULL DEFAULT now(),
  last_seen       timestamptz NOT NULL DEFAULT now(),
  last_gift_at    timestamptz,
  notes           text,
  tags            text[] DEFAULT '{}',
  tier            text NOT NULL DEFAULT 'new',
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- 2) 인덱스
CREATE INDEX IF NOT EXISTS idx_viewer_crm_total_diamond_desc
  ON public.viewer_crm (total_diamond DESC);

CREATE INDEX IF NOT EXISTS idx_viewer_crm_visit_count_desc
  ON public.viewer_crm (visit_count DESC);

CREATE INDEX IF NOT EXISTS idx_viewer_crm_last_seen_desc
  ON public.viewer_crm (last_seen DESC);

CREATE INDEX IF NOT EXISTS idx_viewer_crm_tier
  ON public.viewer_crm (tier);

CREATE INDEX IF NOT EXISTS idx_viewer_crm_tags_gin
  ON public.viewer_crm USING gin (tags);

-- 3) updated_at 자동 갱신 트리거
CREATE OR REPLACE FUNCTION public.viewer_crm_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_viewer_crm_updated_at ON public.viewer_crm;
CREATE TRIGGER trg_viewer_crm_updated_at
  BEFORE UPDATE ON public.viewer_crm
  FOR EACH ROW EXECUTE FUNCTION public.viewer_crm_touch_updated_at();

-- 4) tier 자동 계산 (total_diamond + visit_count 기준)
--    new      : 첫 방문 또는 visit_count < 3
--    regular  : visit_count >= 3 OR total_diamond >= 100
--    vip      : total_diamond >= 1000 OR visit_count >= 20
--    legend   : total_diamond >= 10000
CREATE OR REPLACE FUNCTION public.viewer_crm_calc_tier()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.total_diamond >= 10000 THEN
    NEW.tier = 'legend';
  ELSIF NEW.total_diamond >= 1000 OR NEW.visit_count >= 20 THEN
    NEW.tier = 'vip';
  ELSIF NEW.visit_count >= 3 OR NEW.total_diamond >= 100 THEN
    NEW.tier = 'regular';
  ELSE
    NEW.tier = 'new';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_viewer_crm_calc_tier ON public.viewer_crm;
CREATE TRIGGER trg_viewer_crm_calc_tier
  BEFORE INSERT OR UPDATE OF total_diamond, visit_count ON public.viewer_crm
  FOR EACH ROW EXECUTE FUNCTION public.viewer_crm_calc_tier();

-- 5) RLS — anon 키로 read/write 허용 (tikke 클라이언트가 anon으로 접근)
ALTER TABLE public.viewer_crm ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS viewer_crm_anon_all ON public.viewer_crm;
CREATE POLICY viewer_crm_anon_all
  ON public.viewer_crm
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);
