-- viewer_crm 소유권 2단계(차단). 적용 순간 공개 키로 읽기·수정이 막힌다.
-- 구버전 앱은 오류 없이 빈 결과를 받는다: 단골 카드가 비고 그 기간 CRM 수집이 빠진다.
-- 읽기와 쓰기는 반드시 한 트랜잭션에서 막는다. 읽기만 막으면 구버전이 빈 카드 기준으로 누적값을 덮어쓴다.
-- anon 의 SELECT/INSERT/UPDATE 권한은 일부러 남긴다. 회수하면 구버전 upsert 가 401 을 받아
-- 3초마다 전 시청자를 재전송한다. 구버전이 사라진 뒤 별도 단계로 회수한다.
-- 되돌리기는 viewer_crm_owner_rollback.sql.

-- 1) 그사이 쌓인 접속 기록 반영
INSERT INTO public.viewer_crm_owners (broadcaster_id, user_id)
SELECT DISTINCT lower(btrim(c.tiktok_id)), c.user_id
FROM public.connect_logs c
JOIN auth.users u ON u.id = c.user_id
WHERE length(btrim(coalesce(c.tiktok_id, ''))) BETWEEN 1 AND 64
ON CONFLICT DO NOTHING;

-- 2) 소유자가 아닌 쓰기는 조용히 버린다. 오류로 거부하면 구버전이 무한 재전송한다.
--    BEFORE 트리거가 NULL 을 돌려주면 ON CONFLICT 판정 전에 행이 사라져 기존 값이 보존된다
CREATE OR REPLACE FUNCTION public.viewer_crm_drop_foreign_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'anon' THEN
    RETURN NULL;
  END IF;
  IF current_user = 'authenticated' AND NOT EXISTS (
    SELECT 1 FROM public.viewer_crm_owners o
    WHERE o.broadcaster_id = NEW.broadcaster_id AND o.user_id = auth.uid()
  ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_viewer_crm_00_drop_foreign_write ON public.viewer_crm;
CREATE TRIGGER trg_viewer_crm_00_drop_foreign_write
  BEFORE INSERT ON public.viewer_crm
  FOR EACH ROW EXECUTE FUNCTION public.viewer_crm_drop_foreign_write();

-- 3) 정책을 소유자 전용으로 조인다. 값 범위 검사는 그대로 유지한다
ALTER POLICY "crm read" ON public.viewer_crm
  TO authenticated
  USING (broadcaster_id IN (
    SELECT o.broadcaster_id FROM public.viewer_crm_owners o WHERE o.user_id = (SELECT auth.uid())
  ));

ALTER POLICY "crm insert sane" ON public.viewer_crm
  TO authenticated
  WITH CHECK (
    broadcaster_id IN (
      SELECT o.broadcaster_id FROM public.viewer_crm_owners o WHERE o.user_id = (SELECT auth.uid())
    )
    AND length(broadcaster_id) BETWEEN 1 AND 64
    AND length(unique_id) BETWEEN 1 AND 64
    AND (nickname IS NULL OR length(nickname) <= 200)
    AND (notes IS NULL OR length(notes) <= 4000)
    AND total_diamond BETWEEN 0 AND 100000000000
    AND visit_count BETWEEN 0 AND 10000000
    AND gift_count BETWEEN 0 AND 10000000
    AND length(tier) <= 16
  );

ALTER POLICY "crm update sane" ON public.viewer_crm
  TO authenticated
  USING (broadcaster_id IN (
    SELECT o.broadcaster_id FROM public.viewer_crm_owners o WHERE o.user_id = (SELECT auth.uid())
  ))
  WITH CHECK (
    broadcaster_id IN (
      SELECT o.broadcaster_id FROM public.viewer_crm_owners o WHERE o.user_id = (SELECT auth.uid())
    )
    AND length(broadcaster_id) BETWEEN 1 AND 64
    AND length(unique_id) BETWEEN 1 AND 64
    AND (nickname IS NULL OR length(nickname) <= 200)
    AND (notes IS NULL OR length(notes) <= 4000)
    AND total_diamond BETWEEN 0 AND 100000000000
    AND visit_count BETWEEN 0 AND 10000000
    AND gift_count BETWEEN 0 AND 10000000
    AND length(tier) <= 16
  );
