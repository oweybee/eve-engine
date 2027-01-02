-- 208: the publisher posts to X from the cloud.
--
-- The go-live desk used to schedule X posts through Owen's own Chrome, so a
-- day his Mac was off (or a run the Mac had not approved) posted nothing to X.
-- X already posts from the cloud elsewhere (prime-post-x, post-to-x.yml) with the
-- X_API_* Edge Function secrets, so meta-post reuses those and X rows go in
-- public.social_queue like Instagram and Facebook.
--
-- * 'x' joins the platform list.
-- * X rows are text or image only. Owen's rule: no video on X (the three
--   animated cards are the one exception and still go by hand).
-- * reply_text is the link self-reply, posted as a reply to the main post
--   straight after it. Any platform may leave it null; only X reads it.
begin;

alter table public.social_queue drop constraint social_queue_platform_check;
alter table public.social_queue add constraint social_queue_platform_check
  check (platform = any (array['facebook','instagram','tiktok','x']));

alter table public.social_queue add constraint social_queue_x_no_video_check
  check (platform <> 'x' or media_type in ('text','image'));

alter table public.social_queue add column if not exists reply_text text;
alter table public.social_queue add column if not exists reply_post_id text;

commit;
