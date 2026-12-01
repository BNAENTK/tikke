-- league_cutoffs 보존 정책 v2 — tikdo parity (지난주 비교 열 지원)
--
-- 변경 이유: '저번주'/'저번주지금' 열을 내려면 지난주 같은 요일 데이터가 남아 있어야 한다.
-- 기존 함수는 오늘 포함 7일만 남겨 today-7 이 이미 삭제됐다.
--
-- 정책:
--   - source='final' (자정 확정 스냅샷, 하루 18리그×~4구간 = ~72행): 오늘 포함 15일 보존.
--   - 그 외 원시 수집행(source='tikke'/'user'/'rank' 등, 하루 250~300행): 오늘 포함 7일 보존.
--   - source='canary' (league_date=2099-12-31, 도용 탐지 트랩): 절대 삭제 금지.
--   - league_date 손상 행(1716 등 과거 파싱 사고 잔재): 함께 정리.
--
-- SECURITY DEFINER 유지 — anon 키로 호출해도 이 고정 로직 이상은 못 지운다.
-- 반환: 삭제된 행 수(cutoff-retention.ts 가 Number 로 읽는다).
--
-- 적용: Supabase SQL Editor 또는 MCP execute_sql 로 이 파일 실행(CREATE OR REPLACE).
--       배포 승인 전까지는 적용하지 않는다.

CREATE OR REPLACE FUNCTION public.prune_league_cutoffs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  kst_today   date := ((now() AT TIME ZONE 'Asia/Seoul'))::date;
  cut_final   date := kst_today - 14;  -- 오늘 포함 15일
  cut_raw     date := kst_today - 6;   -- 오늘 포함 7일
  n integer;
BEGIN
  WITH deleted AS (
    DELETE FROM public.league_cutoffs
    WHERE source IS DISTINCT FROM 'canary'
      AND (
        -- 손상된 날짜(미래 2099 카나리 제외, 비정상 과거/범위 밖)
        league_date < date '2020-01-01'
        OR league_date > kst_today
        -- 확정 스냅샷: 15일 초과
        OR (source = 'final' AND league_date < cut_final)
        -- 원시 수집행: 7일 초과
        OR (source <> 'final' AND league_date < cut_raw)
      )
    RETURNING 1
  )
  SELECT count(*) INTO n FROM deleted;
  RETURN n;
END;
$$;
