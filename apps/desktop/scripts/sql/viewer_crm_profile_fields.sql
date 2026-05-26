-- viewer_crm 프로필 필드 확장 (TikTok user info 메타). 2026-05-27

ALTER TABLE public.viewer_crm
  ADD COLUMN IF NOT EXISTS sec_uid         text,
  ADD COLUMN IF NOT EXISTS follower_count  bigint,
  ADD COLUMN IF NOT EXISTS following_count bigint,
  ADD COLUMN IF NOT EXISTS is_verified     boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS signature       text,
  ADD COLUMN IF NOT EXISTS region          text,
  ADD COLUMN IF NOT EXISTS last_profile_fetch timestamptz;

CREATE INDEX IF NOT EXISTS idx_viewer_crm_follower_count_desc
  ON public.viewer_crm (follower_count DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_viewer_crm_is_verified
  ON public.viewer_crm (is_verified) WHERE is_verified = true;
