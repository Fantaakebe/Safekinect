-- Finishing step 5:
--   1. Photo approval. Sitters appear in Discover only after an admin approves their profile photo.
--      Families appear without one (their photo is optional), but a family photo is also shown to others
--      only after approval. Everyone always sees their own photo.
--   2. Reviews after an unmatch. If both people said "Yes, we met" before an unmatch, each can still
--      leave (or edit) a review for 14 days afterwards. After a block, no reviews in either direction.
-- Run after 20261206000000_hide_admin_accounts.sql. Every function here is create or replace.

-- ─── Photo approval ─────────────────────────────────────────────────────────

-- Approved by an admin, and not replaced since (a new photo clears the approval).
create or replace function public.photo_approved(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.photo_path is not null and p.photo_reviewed_at is not null and p.photo_rejected_at is null
                     from public.profiles p where p.id = p_user), false);
$$;

-- Sitters need an approved photo before families can find them. Families don't.
create or replace function public.ready_for_discover(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.role = 'family' or public.photo_approved(p.id)
                     from public.profiles p where p.id = p_user), false);
$$;

-- Public card: photos waiting for review (or rejected) are hidden from everyone but the owner.
create or replace function public.build_card(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id',           p.id,
    'role',         p.role,
    'display_name', public.display_name_for(p.id),
    -- Others see a photo only once an admin has approved it; you always see your own.
    'photo_path',   case when p.id = (select auth.uid()) or public.photo_approved(p.id) then p.photo_path end,
    'neighborhood', jsonb_build_object('id', n.id, 'name', n.name, 'city', n.city),
    'hourly_rate',  p.hourly_rate,
    'availability', to_jsonb(p.availability),
    'bio',          p.bio,
    'badges',       to_jsonb(public.badges_for(p.id)),
    'rating',       (select jsonb_build_object('average', round(avg(r.rating)::numeric, 1), 'count', count(*))
                       from public.reviews r where r.reviewee_id = p.id and r.status = 'visible'),
    'sitter', case when p.role = 'sitter' then jsonb_build_object(
        'experience_years',  s.experience_years,
        'age_groups',        to_jsonb(s.age_groups),
        'languages',         to_jsonb(s.languages),
        'faith',             s.faith,
        'dietary_practices', s.dietary_practices,
        -- Counts only: reference names and emails stay private.
        'reference_count',   (select count(*) from public.sitter_references r where r.sitter_id = p.id),
        'confirmed_reference_count',
                             (select count(*) from public.sitter_references r
                               where r.sitter_id = p.id and r.confirmed_at is not null)
      ) end,
    'family', case when p.role = 'family' then jsonb_build_object(
        'kids_ages',     to_jsonb(f.kids_ages),
        'pets',          f.pets,
        'house_rules',   f.house_rules,
        'special_needs', f.special_needs
      ) end
  )
  from public.profiles p
  left join public.neighborhoods  n on n.id = p.neighborhood_id
  left join public.sitter_profiles s on s.user_id = p.id
  left join public.family_profiles f on f.user_id = p.id
  where p.id = p_user;
$$;

create or replace function public.browse_profiles(p_limit integer default 50, p_offset integer default 0)
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.build_card(p.id)
    from public.profiles p
   where p.role <> (select me.role from public.profiles me where me.id = (select auth.uid()))
     and public.is_profile_complete(p.id)
     and p.suspended_at is null
     and not public.is_admin_account(p.id)
     and public.ready_for_discover(p.id)
     and not public.is_blocked_pair((select auth.uid()), p.id)
   order by p.created_at desc
   limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
$$;

-- One card: your own, or a complete, available, non-admin profile on the other side that you haven't
-- blocked. Sitters also need an approved photo, unless you're already matched with them.
create or replace function public.profile_card(p_target uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_target = (select auth.uid()) then public.build_card(p_target)
    when exists (
      select 1 from public.profiles t, public.profiles me
       where t.id = p_target and me.id = (select auth.uid()) and t.role <> me.role and t.suspended_at is null
    ) and public.is_profile_complete(p_target)
      and not public.is_admin_account(p_target)
      -- A sitter waiting for photo approval stays visible to people they've already matched with.
      and (public.ready_for_discover(p_target)
           or exists (select 1 from public.matches m
                       where (m.family_id, m.sitter_id) in (((select auth.uid()), p_target), (p_target, (select auth.uid())))))
      and not public.is_blocked_pair((select auth.uid()), p_target) then public.build_card(p_target)
  end;
$$;

create or replace function public.get_deck(p_filters jsonb default '{}', p_limit integer default 20)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me          public.profiles;
  f           jsonb := coalesce(p_filters, '{}'::jsonb);
  max_miles   numeric;
  min_rate    integer;
  max_rate    integer;
  days        text[];
  blocks      text[];
  want_badges text[];
  want_ages   text[];
begin
  select * into me from public.profiles where id = (select auth.uid());
  if me.id is null then
    raise exception 'Please sign in again.' using errcode = 'SK400';
  end if;
  if me.suspended_at is not null then
    raise exception 'Your account is on hold while we review a report. We’ll be in touch by email.' using errcode = 'SK400';
  end if;
  if public.is_admin_account(me.id) then
    raise exception 'Admin accounts don’t use Discover. Use the Admin tab instead.' using errcode = 'SK400';
  end if;
  if not public.is_profile_complete(me.id) then
    raise exception 'Please finish your profile to start swiping.' using errcode = 'SK400';
  end if;

  begin
    max_miles   := nullif(f ->> 'max_miles', '')::numeric;
    min_rate    := nullif(f ->> 'min_rate', '')::integer;
    max_rate    := nullif(f ->> 'max_rate', '')::integer;
    days        := array(select jsonb_array_elements_text(coalesce(f -> 'days', '[]')));
    blocks      := array(select jsonb_array_elements_text(coalesce(f -> 'blocks', '[]')));
    want_badges := array(select jsonb_array_elements_text(coalesce(f -> 'badges', '[]')));
    want_ages   := array(select jsonb_array_elements_text(coalesce(f -> 'age_groups', '[]')));
  exception when others then
    raise exception 'Some filters aren’t valid. Please reset them and try again.' using errcode = 'SK400';
  end;

  return query
  select public.build_card(c.id) || jsonb_build_object('fit', c.fit)
    from (
      select o.id, public.fit_score(me.id, o.id) as fit
        from public.profiles o
        left join public.sitter_profiles s on s.user_id = o.id
        left join public.family_profiles fp on fp.user_id = o.id
       where o.role <> me.role
         and public.is_profile_complete(o.id)
         and o.suspended_at is null
         and not public.is_admin_account(o.id)
         and public.ready_for_discover(o.id)
         and not public.is_blocked_pair(me.id, o.id)
         and not exists (select 1 from public.swipes sw where sw.swiper_id = me.id and sw.target_id = o.id)
         and not exists (select 1 from public.matches m
                          where (m.family_id, m.sitter_id) in ((me.id, o.id), (o.id, me.id)))
         and (min_rate is null or o.hourly_rate >= min_rate)
         and (max_rate is null or o.hourly_rate <= max_rate)
         and (max_miles is null or public.miles_between(me.neighborhood_id, o.neighborhood_id) <= max_miles)
         and (cardinality(days) = 0 and cardinality(blocks) = 0
              or exists (select 1 from unnest(o.availability) slot
                          where (cardinality(days) = 0 or split_part(slot, ':', 1) = any (days))
                            and (cardinality(blocks) = 0 or split_part(slot, ':', 2) = any (blocks))))
         and public.badges_for(o.id) @> want_badges
         -- Families looking at sitters
         and (me.role <> 'family' or coalesce((f ->> 'fits_my_kids')::boolean, false) = false
              or (select bool_and(public.age_group_for(k) = any (s.age_groups))
                    from public.family_profiles mine, unnest(mine.kids_ages) k
                   where mine.user_id = me.id))
         -- Sitters looking at families
         and (me.role <> 'sitter' or cardinality(want_ages) = 0
              or exists (select 1 from unnest(fp.kids_ages) k where public.age_group_for(k) = any (want_ages)))
         and (me.role <> 'sitter' or coalesce((f ->> 'no_pets')::boolean, false) = false
              or nullif(trim(fp.pets), '') is null)
    ) c
   order by (c.fit ->> 'score')::int desc, c.id
   limit least(greatest(coalesce(p_limit, 20), 1), 50);
end;
$$;

create or replace function public.record_swipe(p_target uuid, p_liked boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me        public.profiles;
  other     public.profiles;
  match_row public.matches;
begin
  select * into me from public.profiles where id = (select auth.uid());
  if me.id is null then
    raise exception 'Please sign in again.' using errcode = 'SK400';
  end if;
  if me.suspended_at is not null then
    raise exception 'Your account is on hold while we review a report. We’ll be in touch by email.' using errcode = 'SK400';
  end if;
  if public.is_admin_account(me.id) then
    raise exception 'Admin accounts don’t use Discover. Use the Admin tab instead.' using errcode = 'SK400';
  end if;
  if not public.is_profile_complete(me.id) then
    raise exception 'Please finish your profile to start swiping.' using errcode = 'SK400';
  end if;
  select * into other from public.profiles where id = p_target;
  if other.id is null or other.role = me.role or not public.is_profile_complete(other.id)
     or other.suspended_at is not null or public.is_admin_account(other.id)
     or not public.ready_for_discover(other.id)
     or public.is_blocked_pair(me.id, other.id) then
    raise exception 'This profile isn’t available anymore.' using errcode = 'SK400';
  end if;
  if exists (select 1 from public.swipes
              where ended_match and (swiper_id, target_id) in ((me.id, other.id), (other.id, me.id))) then
    raise exception 'This profile isn’t available anymore.' using errcode = 'SK400';
  end if;
  if p_liked is null then
    raise exception 'Please choose interested or pass.' using errcode = 'SK400';
  end if;

  insert into public.swipes (swiper_id, target_id, liked)
  values (me.id, other.id, p_liked)
  on conflict (swiper_id, target_id) do update set liked = excluded.liked, created_at = now();

  if p_liked and exists (select 1 from public.swipes
                          where swiper_id = other.id and target_id = me.id and liked) then
    insert into public.matches (family_id, sitter_id)
    values (case when me.role = 'family' then me.id else other.id end,
            case when me.role = 'sitter' then me.id else other.id end)
    on conflict (family_id, sitter_id) do nothing;
    select * into match_row from public.matches
     where family_id = case when me.role = 'family' then me.id else other.id end
       and sitter_id = case when me.role = 'sitter' then me.id else other.id end;
    return jsonb_build_object('matched', true, 'match_id', match_row.id);
  end if;

  return jsonb_build_object('matched', false);
end;
$$;

-- ─── Reviews after an unmatch ───────────────────────────────────────────────

-- Kept when a match ends after both people said they met. Lets each of them review for 14 days.
create table if not exists public.review_windows (
  match_id  uuid primary key,
  family_id uuid not null references public.profiles (id) on delete cascade,
  sitter_id uuid not null references public.profiles (id) on delete cascade,
  ended_at  timestamptz not null default now()
);
create index if not exists review_windows_by_family on public.review_windows (family_id);
create index if not exists review_windows_by_sitter on public.review_windows (sitter_id);
alter table public.review_windows enable row level security;
revoke all on public.review_windows from anon, authenticated;

-- Runs before any match is deleted. Skips blocks (the block is recorded first) and deleted accounts.
create or replace function public.keep_review_window()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.meetups where match_id = old.id and met) = 2
     and not public.is_blocked_pair(old.family_id, old.sitter_id)
     and exists (select 1 from public.profiles where id = old.family_id)
     and exists (select 1 from public.profiles where id = old.sitter_id) then
    insert into public.review_windows (match_id, family_id, sitter_id)
    values (old.id, old.family_id, old.sitter_id)
    on conflict (match_id) do nothing;
  end if;
  return old;
end;
$$;

drop trigger if exists matches_keep_review_window on public.matches;
create trigger matches_keep_review_window
  before delete on public.matches
  for each row execute function public.keep_review_window();

-- Backend only: may p_reviewer review the other person in p_match right now? Returns {"reviewee_id": ...}.
-- Works for a live match once both said they met, or for 14 days after such a match ended in an unmatch.
create or replace function public.review_check(p_reviewer uuid, p_match uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  match_row public.matches;
  win       public.review_windows;
  reviewee  uuid;
begin
  select * into match_row from public.matches where id = p_match and p_reviewer in (family_id, sitter_id);
  if match_row.id is null then
    select * into win from public.review_windows where match_id = p_match and p_reviewer in (family_id, sitter_id);
    if win.match_id is null then
      raise exception 'This match no longer exists.' using errcode = 'SK400';
    end if;
    reviewee := case when win.family_id = p_reviewer then win.sitter_id else win.family_id end;
  else
    reviewee := case when match_row.family_id = p_reviewer then match_row.sitter_id else match_row.family_id end;
  end if;

  if (select suspended_at from public.profiles where id = p_reviewer) is not null then
    raise exception 'Your account is on hold while we review a report, so you can’t leave reviews right now.'
      using errcode = 'SK400';
  end if;
  if public.is_blocked_pair(p_reviewer, reviewee) then
    raise exception 'This person isn’t available anymore.' using errcode = 'SK400';
  end if;
  if public.is_admin_account(p_reviewer) or public.is_admin_account(reviewee) then
    raise exception 'Admin accounts can’t leave or receive reviews.' using errcode = 'SK400';
  end if;
  if win.match_id is not null and win.ended_at < now() - interval '14 days' then
    raise exception 'Reviews can be left for 14 days after an unmatch, and that time has passed.' using errcode = 'SK400';
  end if;
  if match_row.id is not null
     and (select count(*) from public.meetups where match_id = p_match and met) < 2 then
    raise exception 'You can leave a review once you’ve both confirmed that you met up.' using errcode = 'SK400';
  end if;
  return jsonb_build_object('reviewee_id', reviewee);
end;
$$;

-- Ended matches you can still review, newest first: name and approved photo only, plus your review.
create or replace function public.get_review_windows()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'match_id',     w.match_id,
           'ended_at',     w.ended_at,
           'review_until', w.ended_at + interval '14 days',
           'person',       jsonb_build_object(
                             'id',           x.other,
                             'role',         o.role,
                             'display_name', public.display_name_for(x.other),
                             'photo_path',   case when public.photo_approved(x.other) then o.photo_path end),
           'my_review',    (select jsonb_build_object('rating', r.rating, 'comment', r.comment, 'status', r.status)
                              from public.reviews r where r.reviewer_id = x.me and r.reviewee_id = x.other))
    from public.review_windows w
   cross join lateral (
     select (select auth.uid()) as me,
            case when w.family_id = (select auth.uid()) then w.sitter_id else w.family_id end as other
   ) x
    join public.profiles o on o.id = x.other
   where x.me in (w.family_id, w.sitter_id)
     and w.ended_at > now() - interval '14 days'
     and o.suspended_at is null
     and not public.is_blocked_pair(x.me, x.other)
     and not public.is_admin_account(x.me)
     and not public.is_admin_account(x.other)
   order by w.ended_at desc;
$$;

-- ─── Function permissions ───────────────────────────────────────────────────

revoke execute on function public.photo_approved(uuid)     from public, anon, authenticated;
revoke execute on function public.ready_for_discover(uuid) from public, anon, authenticated;
revoke execute on function public.keep_review_window()     from public, anon, authenticated;
revoke execute on function public.get_review_windows()     from public, anon;
grant  execute on function public.get_review_windows()     to authenticated;
