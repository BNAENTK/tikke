-- 표별 크기·행수 요약. 워커의 db-watch 가 불러 이상 증가를 감시한다.
-- 적용됨: Supabase 마이그레이션 db_size_report_function / db_size_report_fix_sort (2026-09-08)
--
-- 왜 함수인가: 크기는 pg_* 카탈로그를 봐야 하는데 PostgREST 로는 못 읽는다.
-- SECURITY DEFINER 로 열되 실행 권한은 service_role 에만 준다 — 크기 정보도 남한테 줄 이유가 없다.
--
-- 주의: 정렬을 json 텍스트로 하면 "8152" > "357433" 이 된다(첫 버전 실제 버그).
-- 반드시 숫자 컬럼으로 정렬할 것.
create or replace function public.db_size_report()
returns json
language sql
security definer
set search_path = public, pg_catalog
as $$
  select json_build_object(
    'total_bytes', (select pg_database_size(current_database())),
    'at', now(),
    'tables', (
      select coalesce(json_agg(
               json_build_object('name', s.name, 'bytes', s.bytes, 'rows', s.rows)
               order by s.bytes desc
             ), '[]'::json)
      from (
        select c.relname as name,
               pg_total_relation_size(c.oid) as bytes,
               (select reltuples::bigint from pg_class where oid = c.oid) as rows
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and pg_total_relation_size(c.oid) > 1048576   -- 1MB 미만은 잡음이라 뺀다
      ) s
    )
  )
$$;

revoke all on function public.db_size_report() from public, anon, authenticated;
grant execute on function public.db_size_report() to service_role;
