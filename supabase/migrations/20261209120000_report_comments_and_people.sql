-- Report a comment or a person (App Store Review Guideline 1.2).
--
-- Posts and conversations could already be reported. Comments (on Open Media posts and on web
-- feed items) and people's profiles can now be reported too. Reports land in the same
-- public.abuse_reports queue that operators review, with the same daily limit per reporter.
-- A comment report never counts against the post it sits under.

alter table public.abuse_reports
  add column if not exists comment_id uuid;

create unique index if not exists abuse_reports_reporter_comment_idx
  on public.abuse_reports (reporter_id, comment_id)
  where comment_id is not null;

create or replace function app_private.check_report_allowed(p_reporter uuid, p_reported uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_reporter is null then raise exception 'A valid Open Media session is required.' using errcode = '42501'; end if;
  if p_reported is null then raise exception 'That is unavailable.' using errcode = 'P0002'; end if;
  if p_reported = p_reporter then raise exception 'You cannot report yourself.' using errcode = '22023'; end if;
  if p_reason not in ('harassment', 'spam', 'other', 'scam', 'counterfeit', 'prohibited', 'misleading', 'ip', 'child_safety') then
    raise exception 'Choose a reason for the report.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_reporter::text, 2));
  if (select count(*) from public.abuse_reports where reporter_id = p_reporter and created_at >= pg_catalog.clock_timestamp() - interval '1 day') >= 20 then
    raise exception 'Your daily report limit has been reached.' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function app_private.check_report_allowed(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.open_media_report_comment(p_comment_id uuid, p_reason text default 'other', p_details text default '')
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_author_id uuid;
  v_report_id uuid;
begin
  select author_id into v_author_id from public.post_comments where id = p_comment_id and removed_at is null;
  if v_author_id is null then
    select author_id into v_author_id from public.web_item_comments where id = p_comment_id and removed_at is null;
  end if;
  select id into v_report_id from public.abuse_reports where reporter_id = v_user_id and comment_id = p_comment_id;
  if v_report_id is not null then return v_report_id; end if;
  perform app_private.check_report_allowed(v_user_id, v_author_id, p_reason);
  insert into public.abuse_reports (reporter_id, reported_user_id, comment_id, reason, details)
  values (v_user_id, v_author_id, p_comment_id, p_reason, left(coalesce(btrim(p_details), ''), 500))
  returning id into v_report_id;
  return v_report_id;
end;
$$;

create or replace function public.open_media_report_person(p_user_id uuid, p_reason text default 'other', p_details text default '')
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_report_id uuid;
begin
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'That Open Media profile does not exist.' using errcode = 'P0002';
  end if;
  perform app_private.check_report_allowed(v_user_id, p_user_id, p_reason);
  insert into public.abuse_reports (reporter_id, reported_user_id, reason, details)
  values (v_user_id, p_user_id, p_reason, left(coalesce(btrim(p_details), ''), 500))
  returning id into v_report_id;
  return v_report_id;
end;
$$;

revoke all on function public.open_media_report_comment(uuid, text, text) from public, anon;
revoke all on function public.open_media_report_person(uuid, text, text) from public, anon;
grant execute on function public.open_media_report_comment(uuid, text, text) to authenticated;
grant execute on function public.open_media_report_person(uuid, text, text) to authenticated;

-- The people you blocked, with their handles. A blocked person's profile is hidden from you
-- (open_media_public_profile returns null), so their profile page uses this to show Unblock.
-- It lists only your own blocks and returns nothing but the ID and handle.
create or replace function public.open_media_my_blocked_people()
returns table (id uuid, handle text)
language sql stable security definer set search_path = ''
as $$
  select profile.id, profile.handle
  from public.user_blocks as block
  join public.profiles as profile on profile.id = block.blocked_id
  where block.blocker_id = auth.uid();
$$;

revoke all on function public.open_media_my_blocked_people() from public, anon;
grant execute on function public.open_media_my_blocked_people() to authenticated;
