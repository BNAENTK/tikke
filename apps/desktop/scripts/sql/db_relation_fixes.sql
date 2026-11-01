-- 2026-11-01 백엔드·릴레이션 점검에서 나온 저장 오류 수정. 되돌리기: db_relation_fixes_rollback.sql
-- 인덱스는 CONCURRENTLY 라 트랜잭션 밖에서 따로 만든다(파일 맨 아래).

-- 로그인 사용자의 순위 upsert 가 403 이던 원인. ON CONFLICT DO UPDATE 는 SELECT 정책도 통과해야 하는데
-- authenticated 에 SELECT 정책이 없었다.
alter policy "anon can select rank snapshots" on public.broadcaster_rank_snapshots to anon, authenticated;

-- UPDATE 의 WITH CHECK 는 바꾸지 않는 칸까지 본다. 라운드가 끝나 하루 지난 행은 round_end_at 때문에
-- 어떤 값으로도 갱신이 안 됐다. 과거 값은 정상 상태이므로 UPDATE 에서만 하한을 뺀다.
do $$
declare
  old_check text;
  new_check text;
begin
  select with_check into old_check from pg_policies
  where schemaname = 'public' and tablename = 'user_league_data' and policyname = 'anon update sane league data';
  new_check := replace(old_check,
    '((round_end_at >= (now() - ''1 day''::interval)) AND (round_end_at <= (now() + ''14 days''::interval)))',
    '(round_end_at <= (now() + ''14 days''::interval))');
  if new_check = old_check then raise exception 'round_end_at 조건을 찾지 못함'; end if;
  execute format('alter policy %I on public.user_league_data with check (%s)', 'anon update sane league data', new_check);
end $$;

-- 1회 1,500행으로 줄인다. 1만 행은 19초, 2,500행은 7.1초라 8초 제한에 걸리거나 너무 가깝다. 워커가 하루 30회 나눠 부른다.
create or replace function public.prune_viewer_crm(p_stale_days integer default 7, p_driveby_days integer default 14, p_max_rows integer default 1500)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
DECLARE
  n_deleted integer;
  n_nulled  integer;
  v_stale   integer := greatest(coalesce(p_stale_days, 7), 7);
  v_driveby integer := greatest(coalesce(p_driveby_days, 14), 14);
  v_max     integer := least(greatest(coalesce(p_max_rows, 1500), 1), 1500);
BEGIN
  WITH victims AS (
    SELECT ctid
    FROM public.viewer_crm
    WHERE visit_count <= 1
      AND gift_count = 0
      AND total_diamond = 0
      AND last_seen < now() - make_interval(days => v_driveby)
      AND (notes IS NULL OR notes = '')
      AND (tags IS NULL OR array_length(tags, 1) IS NULL)
    LIMIT v_max
  )
  DELETE FROM public.viewer_crm t
  USING victims v
  WHERE t.ctid = v.ctid;
  GET DIAGNOSTICS n_deleted = ROW_COUNT;

  WITH targets AS (
    SELECT ctid
    FROM public.viewer_crm
    WHERE profile_pic_url IS NOT NULL
      AND last_seen < now() - make_interval(days => v_stale)
    LIMIT v_max
  )
  UPDATE public.viewer_crm t
  SET profile_pic_url = NULL,
      last_profile_fetch = NULL
  FROM targets g
  WHERE t.ctid = g.ctid;
  GET DIAGNOSTICS n_nulled = ROW_COUNT;

  RETURN jsonb_build_object('deleted', n_deleted, 'pics_cleared', n_nulled);
END;
$function$;

-- 시청자 조회 RPC 는 함수 안에서 관리자만 통과시키지만, 비로그인 호출 경로 자체를 닫는다.
do $$
declare
  f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('fn_viewer_gift_daily', 'fn_viewer_lookup_is_admin', 'fn_viewer_nicknames', 'fn_viewer_search',
                      'fn_viewer_summary', 'fn_viewer_top_gifts', 'fn_viewer_top_hosts')
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  for f in select oid::regprocedure from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('cutoff_coverage', 'viewer_crm_touch_updated_at', 'viewer_crm_calc_tier', 'league_cutoffs_keep_max', 'is_canon_cutoff_pct')
  loop
    execute format('alter function %s set search_path = public', f);
  end loop;
end $$;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- 돈과 무관한 yukke 표만 사용자 삭제에 따라가게 한다. 후원·크레딧·원장은 일부러 묶지 않는다
-- (사용자를 지울 때 정산 기록까지 사라지면 안 된다).
alter table public.yukke_access add constraint yukke_access_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade;
alter table public.yukke_profiles add constraint yukke_profiles_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade;
alter table public.yukke_features add constraint yukke_features_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade;
alter table public.yukke_sig_config add constraint yukke_sig_config_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade;

-- 트랜잭션 밖에서 하나씩 실행한다.
-- create index concurrently if not exists idx_user_league_data_class_score on public.user_league_data (class_type, score desc);
-- create index concurrently if not exists idx_user_league_data_updated_at on public.user_league_data (updated_at desc);
-- create index concurrently if not exists idx_viewer_crm_prune_driveby on public.viewer_crm (last_seen) where visit_count <= 1 and gift_count = 0 and total_diamond = 0;
-- create index concurrently if not exists idx_viewer_crm_prune_pics on public.viewer_crm (last_seen) where profile_pic_url is not null;
