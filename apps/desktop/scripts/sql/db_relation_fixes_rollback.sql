-- db_relation_fixes.sql 되돌리기. prune_viewer_crm 상한(1,500행)과 search_path 는 되돌리지 않는다.
-- 상한을 올리면 8초 제한에 다시 걸린다.
drop index concurrently if exists public.idx_user_league_data_class_score;
drop index concurrently if exists public.idx_user_league_data_updated_at;
drop index concurrently if exists public.idx_viewer_crm_prune_driveby;
drop index concurrently if exists public.idx_viewer_crm_prune_pics;

alter table public.yukke_access drop constraint if exists yukke_access_user_id_fkey;
alter table public.yukke_profiles drop constraint if exists yukke_profiles_user_id_fkey;
alter table public.yukke_features drop constraint if exists yukke_features_user_id_fkey;
alter table public.yukke_sig_config drop constraint if exists yukke_sig_config_user_id_fkey;

alter policy "anon can select rank snapshots" on public.broadcaster_rank_snapshots to anon;

do $$
declare
  old_check text;
begin
  select with_check into old_check from pg_policies
  where schemaname = 'public' and tablename = 'user_league_data' and policyname = 'anon update sane league data';
  execute format('alter policy %I on public.user_league_data with check (%s)', 'anon update sane league data',
    replace(old_check, '(round_end_at <= (now() + ''14 days''::interval))',
      '((round_end_at >= (now() - ''1 day''::interval)) AND (round_end_at <= (now() + ''14 days''::interval)))'));
end $$;

do $$
declare
  f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('fn_viewer_gift_daily', 'fn_viewer_lookup_is_admin', 'fn_viewer_nicknames', 'fn_viewer_search',
                      'fn_viewer_summary', 'fn_viewer_top_gifts', 'fn_viewer_top_hosts')
  loop
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;
