-- viewer_crm 소유권 1단계(확장). 기존 정책을 건드리지 않아 설치본에 영향이 없다.
-- 차단은 viewer_crm_owner_contract.sql 에서 한다. 근거는 context-notes-viewer-crm-rls.md.

-- 1) 소유자 표 — broadcaster_id 는 틱톡 아이디라 auth.uid 와 직접 연결이 없어 여기서 잇는다
CREATE TABLE IF NOT EXISTS public.viewer_crm_owners (
  broadcaster_id text NOT NULL,
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (broadcaster_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_viewer_crm_owners_user_id
  ON public.viewer_crm_owners (user_id);

ALTER TABLE public.viewer_crm_owners ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.viewer_crm_owners FROM anon, authenticated;
GRANT SELECT ON public.viewer_crm_owners TO authenticated;

DROP POLICY IF EXISTS viewer_crm_owners_read_own ON public.viewer_crm_owners;
CREATE POLICY viewer_crm_owners_read_own
  ON public.viewer_crm_owners
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- 2) 기존 접속 기록으로 시드 — 재실행해도 안전하다. 탈퇴한 계정은 FK 때문에 제외한다
INSERT INTO public.viewer_crm_owners (broadcaster_id, user_id)
SELECT DISTINCT lower(btrim(c.tiktok_id)), c.user_id
FROM public.connect_logs c
JOIN auth.users u ON u.id = c.user_id
WHERE length(btrim(coalesce(c.tiktok_id, ''))) BETWEEN 1 AND 64
ON CONFLICT DO NOTHING;

-- 3) 소유권 등록 — 임자 없는 방은 먼저 연결한 계정이 갖는다. 계정당 5개로 대량 수확을 막는다
CREATE OR REPLACE FUNCTION public.fn_crm_claim_broadcaster(p_broadcaster text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id  text := lower(btrim(coalesce(p_broadcaster, '')));
BEGIN
  IF v_uid IS NULL OR length(v_id) NOT BETWEEN 1 AND 64 THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.viewer_crm_owners o WHERE o.broadcaster_id = v_id AND o.user_id = v_uid) THEN
    RETURN true;
  END IF;
  IF EXISTS (SELECT 1 FROM public.viewer_crm_owners o WHERE o.broadcaster_id = v_id) THEN
    RETURN false;
  END IF;
  IF (SELECT count(*) FROM public.viewer_crm_owners o WHERE o.user_id = v_uid) >= 5 THEN
    RETURN false;
  END IF;
  INSERT INTO public.viewer_crm_owners (broadcaster_id, user_id)
  VALUES (v_id, v_uid)
  ON CONFLICT DO NOTHING;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.fn_crm_claim_broadcaster(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_crm_claim_broadcaster(text) TO authenticated;

-- 4) 앱이 쓰지 않는 과한 권한 회수. TRUNCATE 는 RLS 를 타지 않는다
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.viewer_crm FROM authenticated;
