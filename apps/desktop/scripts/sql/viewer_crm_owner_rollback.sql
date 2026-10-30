-- viewer_crm_owner_contract.sql 되돌리기. 공개 접근이 다시 열리므로 장애 복구에만 쓴다.
DROP TRIGGER IF EXISTS trg_viewer_crm_00_drop_foreign_write ON public.viewer_crm;
DROP FUNCTION IF EXISTS public.viewer_crm_drop_foreign_write();

ALTER POLICY "crm read" ON public.viewer_crm
  TO anon, authenticated
  USING (true);

ALTER POLICY "crm insert sane" ON public.viewer_crm
  TO anon, authenticated
  WITH CHECK (
    length(broadcaster_id) BETWEEN 1 AND 64
    AND length(unique_id) BETWEEN 1 AND 64
    AND (nickname IS NULL OR length(nickname) <= 200)
    AND (notes IS NULL OR length(notes) <= 4000)
    AND total_diamond BETWEEN 0 AND 100000000000
    AND visit_count BETWEEN 0 AND 10000000
    AND gift_count BETWEEN 0 AND 10000000
    AND length(tier) <= 16
  );

ALTER POLICY "crm update sane" ON public.viewer_crm
  TO anon, authenticated
  USING (true)
  WITH CHECK (
    length(broadcaster_id) BETWEEN 1 AND 64
    AND length(unique_id) BETWEEN 1 AND 64
    AND (nickname IS NULL OR length(nickname) <= 200)
    AND (notes IS NULL OR length(notes) <= 4000)
    AND total_diamond BETWEEN 0 AND 100000000000
    AND visit_count BETWEEN 0 AND 10000000
    AND gift_count BETWEEN 0 AND 10000000
    AND length(tier) <= 16
  );
