-- Steps 5 and 6: report, block, account holds, admin review, meet-ups and reviews.
--
-- Step 5
--   * Block: ends any match and keeps the two people apart everywhere (Discover, Matches, profiles, chat).
--   * Report a person, a message they sent you, or a review they wrote about you. Optionally block too.
--   * Account hold (suspension), set by an admin: the account can't swipe or message, and nobody sees it.
--   * Admin review: reports, flagged/blocked messages, certificates, profile photos, video ID requests,
--     reviews waiting for approval, and accounts on hold. Admins are listed in public.admins (see README).
-- Step 6
--   * "Did you meet up?" for each match. When BOTH say yes, each can leave a 1–5 star review with an
--     optional comment. Comments go through the backend (contact-info and scam check); possible scams
--     wait for admin approval. Visible reviews show on profiles with an average rating.
--
-- Privacy: reports, blocks, meet-up answers and review flags are never readable by clients. Only admins
-- see who reported whom, and only admins see email addresses (to schedule video ID calls).

-- ─── Admins ─────────────────────────────────────────────────────────────────

create table public.admins (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;

create function public.require_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only SafeKinect admins can do this.' using errcode = 'SK400';
  end if;
end;
$$;

-- ─── New profile fields ─────────────────────────────────────────────────────

alter table public.profiles
  -- Set by an admin. While set, the account can't swipe or message and is hidden from everyone.
  add column suspended_at          timestamptz,
  add column suspended_reason      text check (suspended_reason is null or char_length(suspended_reason) <= 500),
  -- Photo review: sitters need a clear photo of their face; families must not show children's faces.
  add column photo_reviewed_at     timestamptz,
  add column photo_rejected_at     timestamptz,
  -- When the user asked for a video ID check (cleared when an admin decides).
  add column video_id_requested_at timestamptz;

-- A new photo needs a new review.
create function public.reset_photo_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.photo_path is distinct from old.photo_path and new.photo_path is not null then
    new.photo_reviewed_at := null;
    new.photo_rejected_at := null;
  end if;
  return new;
end;
$$;
create trigger profiles_reset_photo_review
  before update of photo_path on public.profiles
  for each row execute function public.reset_photo_review();

-- Public name: sitters show their first name, families their family name.
create function public.display_name_for(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case p.role when 'sitter' then split_part(trim(p.full_name), ' ', 1) else f.family_name end
    from public.profiles p
    left join public.family_profiles f on f.user_id = p.id
   where p.id = p_user;
$$;

-- ─── Blocks ─────────────────────────────────────────────────────────────────

create table public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocks_by_blocked on public.blocks (blocked_id, blocker_id);
alter table public.blocks enable row level security;
revoke all on public.blocks from anon, authenticated;

create function public.is_blocked_pair(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.blocks
                  where (blocker_id, blocked_id) in ((a, b), (b, a)));
$$;

-- Internal: a blocks b. Ends any match and keeps them apart for good.
create function public.block_pair(a uuid, b uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  insert into public.blocks (blocker_id, blocked_id) values (a, b) on conflict do nothing;
  delete from public.matches where (family_id, sitter_id) in ((a, b), (b, a));
  insert into public.swipes (swiper_id, target_id, liked, ended_match) values (a, b, false, true)
  on conflict (swiper_id, target_id) do update set liked = false, ended_match = true, created_at = now();
end;
$$;

create function public.block_user(p_target uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'Please sign in again.' using errcode = 'SK400';
  end if;
  if p_target is null or p_target = me or not exists (select 1 from public.profiles where id = p_target) then
    raise exception 'This person isn’t available anymore.' using errcode = 'SK400';
  end if;
  perform public.block_pair(me, p_target);
end;
$$;

-- ─── Step 6 tables (reviews are referenced by reports) ──────────────────────

-- "Did you meet up?" answers, one per person per match.
create table public.meetups (
  match_id    uuid not null references public.matches (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  met         boolean not null,
  answered_at timestamptz not null default now(),
  primary key (match_id, user_id)
);
alter table public.meetups enable row level security;
revoke all on public.meetups from anon, authenticated;

create type public.review_visibility as enum ('visible', 'pending', 'hidden');

-- One review per reviewer per person (editing replaces it). Kept after an unmatch or block.
create table public.reviews (
  id           uuid primary key default gen_random_uuid(),
  reviewer_id  uuid not null references public.profiles (id) on delete cascade,
  reviewee_id  uuid not null references public.profiles (id) on delete cascade,
  rating       smallint not null check (rating between 1 and 5),
  comment      text check (comment is null or char_length(comment) between 1 and 500),
  -- visible: on the profile · pending: waiting for admin approval · hidden: removed by an admin
  status       public.review_visibility not null default 'visible',
  -- Internal: why a comment needs approval. Never shown in the app.
  flag_reasons text[] not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (reviewer_id, reviewee_id),
  check (reviewer_id <> reviewee_id)
);
create index reviews_by_reviewee on public.reviews (reviewee_id, created_at desc) where status = 'visible';
alter table public.reviews enable row level security;
revoke all on public.reviews from anon, authenticated;

-- ─── Reports ────────────────────────────────────────────────────────────────

create table public.reports (
  id           uuid primary key default gen_random_uuid(),
  reporter_id  uuid not null references public.profiles (id) on delete cascade,
  reported_id  uuid not null references public.profiles (id) on delete cascade,
  reason       text not null check (reason in ('scam', 'inappropriate', 'harassment', 'safety', 'fake_profile',
                                               'no_show', 'other')),
  details      text check (details is null or char_length(details) <= 1000),
  message_id   uuid references public.messages (id) on delete set null,
  review_id    uuid references public.reviews (id) on delete set null,
  status       text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  admin_note   text check (admin_note is null or char_length(admin_note) <= 1000),
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  check (reporter_id <> reported_id)
);
create index reports_open on public.reports (created_at) where status = 'open';
alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;

-- p: {target_id, reason, details?, message_id?, review_id?, block?}
create function public.report_user(p jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me       uuid := (select auth.uid());
  target   uuid;
  msg      uuid;
  rev      uuid;
  reason   text := p ->> 'reason';
  details  text := nullif(trim(coalesce(p ->> 'details', '')), '');
  do_block boolean;
begin
  if me is null then
    raise exception 'Please sign in again.' using errcode = 'SK400';
  end if;
  begin
    target   := (p ->> 'target_id')::uuid;
    msg      := nullif(p ->> 'message_id', '')::uuid;
    rev      := nullif(p ->> 'review_id', '')::uuid;
    do_block := coalesce((p ->> 'block')::boolean, false);
  exception when others then
    raise exception 'We couldn’t send that report. Please try again.' using errcode = 'SK400';
  end;
  if target is null or target = me or not exists (select 1 from public.profiles where id = target) then
    raise exception 'This person isn’t available anymore.' using errcode = 'SK400';
  end if;
  if reason is null or reason not in ('scam', 'inappropriate', 'harassment', 'safety', 'fake_profile', 'no_show', 'other') then
    raise exception 'Please choose a reason for your report.' using errcode = 'SK400';
  end if;
  if char_length(details) > 1000 then
    raise exception 'Please keep the details under 1,000 characters.' using errcode = 'SK400';
  end if;
  -- You can only report messages sent to you, and reviews written about you.
  if msg is not null and not exists (select 1 from public.messages
                                      where id = msg and sender_id = target and recipient_id = me) then
    raise exception 'That message can’t be reported.' using errcode = 'SK400';
  end if;
  if rev is not null and not exists (select 1 from public.reviews
                                      where id = rev and reviewer_id = target and reviewee_id = me) then
    raise exception 'That review can’t be reported.' using errcode = 'SK400';
  end if;
  if (select count(*) from public.reports where reporter_id = me and created_at > now() - interval '1 day') >= 10 then
    raise exception 'You’ve sent a lot of reports today. Please try again tomorrow.' using errcode = 'SK400';
  end if;

  insert into public.reports (reporter_id, reported_id, reason, details, message_id, review_id)
  values (me, target, reason, details, msg, rev);
  if do_block then
    perform public.block_pair(me, target);
  end if;
end;
$$;

-- ─── Video ID requests ──────────────────────────────────────────────────────

create function public.request_video_id()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid());
  if me.id is null then
    raise exception 'Please sign in again.' using errcode = 'SK400';
  end if;
  if me.video_id_verified_at is not null then
    raise exception 'You’ve already passed the video ID check.' using errcode = 'SK400';
  end if;
  update public.profiles set video_id_requested_at = coalesce(video_id_requested_at, now()) where id = me.id;
end;
$$;

-- ─── Messages: admin review marker ──────────────────────────────────────────

alter table public.message_flags add column reviewed_at timestamptz;

-- ─── Existing rules, now aware of blocks and account holds ─────────────────

create or replace function public.can_message(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.email_verified_at is not null
       and p.suspended_at is null
       and (p.phone_verified_at is not null
            or p.video_id_verified_at is not null
            or case p.role
                 when 'family' then p.work_email_verified_at is not null
                 when 'sitter' then p.edu_verified_at is not null
                 else false
               end)
       and (not s.phone_verification_enabled or p.phone_verified_at is not null)
      from public.profiles p
     cross join public.app_settings s
     where p.id = user_id
  ), false);
$$;

create or replace function public.message_send_check(p_sender uuid, p_match uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  match_row public.matches;
  sender    public.profiles;
  recipient uuid;
  phone_on  boolean := (select phone_verification_enabled from public.app_settings);
begin
  select * into match_row from public.matches where id = p_match and p_sender in (family_id, sitter_id);
  if match_row.id is null then
    raise exception 'This match no longer exists.' using errcode = 'SK400';
  end if;
  recipient := case when match_row.family_id = p_sender then match_row.sitter_id else match_row.family_id end;

  select * into sender from public.profiles where id = p_sender;
  if sender.suspended_at is not null then
    raise exception 'Your account is on hold while we review a report, so you can’t send messages right now.'
      using errcode = 'SK400';
  end if;
  if (select suspended_at from public.profiles where id = recipient) is not null
     or public.is_blocked_pair(p_sender, recipient) then
    raise exception 'This person isn’t available right now.' using errcode = 'SK400';
  end if;
  if not public.can_message(p_sender) then
    if sender.email_verified_at is null then
      raise exception 'Confirm your email address to send messages.' using errcode = 'SK400';
    end if;
    if phone_on and sender.phone_verified_at is null then
      raise exception 'Verify your phone number to send messages. You’ll find it under My profile → Safety checks.'
        using errcode = 'SK400';
    end if;
    raise exception 'To message %, verify % or complete a video ID check. You’ll find these under My profile → Safety checks.',
      case sender.role when 'family' then 'sitters' else 'families' end,
      case sender.role when 'family' then 'your work email' else 'your .edu email' end
      using errcode = 'SK400';
  end if;

  -- Rate limits: plenty for real conversations, too few for spam.
  if (select count(*) from public.messages
       where sender_id = p_sender and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You’re sending messages very quickly. Please wait a minute and try again.' using errcode = 'SK400';
  end if;
  if (select count(*) from public.messages
       where sender_id = p_sender and created_at > now() - interval '1 day') >= 300 then
    raise exception 'You’ve reached today’s message limit. Please try again tomorrow.' using errcode = 'SK400';
  end if;

  return jsonb_build_object('recipient_id', recipient);
end;
$$;

-- Public card, now with the average rating from visible reviews.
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
    'photo_path',   p.photo_path,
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
     and not public.is_blocked_pair((select auth.uid()), p.id)
   order by p.created_at desc
   limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
$$;

-- One card: your own, or a complete, available profile on the other side that you haven't blocked.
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
  if not public.is_profile_complete(me.id) then
    raise exception 'Please finish your profile to start swiping.' using errcode = 'SK400';
  end if;
  select * into other from public.profiles where id = p_target;
  if other.id is null or other.role = me.role or not public.is_profile_complete(other.id)
     or other.suspended_at is not null or public.is_blocked_pair(me.id, other.id) then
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

-- ─── Step 6: meet-ups and reviews ───────────────────────────────────────────

create function public.answer_meetup(p_match uuid, p_met boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me        uuid := (select auth.uid());
  match_row public.matches;
begin
  select * into match_row from public.matches where id = p_match and me in (family_id, sitter_id);
  if match_row.id is null then
    raise exception 'This match no longer exists.' using errcode = 'SK400';
  end if;
  if p_met is null then
    raise exception 'Please choose yes or not yet.' using errcode = 'SK400';
  end if;
  insert into public.meetups (match_id, user_id, met) values (p_match, me, p_met)
  on conflict (match_id, user_id) do update set met = excluded.met, answered_at = now();
  return jsonb_build_object('both_met',
    (select count(*) from public.meetups where match_id = p_match and met) = 2);
end;
$$;

-- Backend only: may p_reviewer review the other person in p_match right now? Returns {"reviewee_id": ...}.
create function public.review_check(p_reviewer uuid, p_match uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  match_row public.matches;
begin
  select * into match_row from public.matches where id = p_match and p_reviewer in (family_id, sitter_id);
  if match_row.id is null then
    raise exception 'This match no longer exists.' using errcode = 'SK400';
  end if;
  if (select suspended_at from public.profiles where id = p_reviewer) is not null then
    raise exception 'Your account is on hold while we review a report, so you can’t leave reviews right now.'
      using errcode = 'SK400';
  end if;
  if (select count(*) from public.meetups where match_id = p_match and met) < 2 then
    raise exception 'You can leave a review once you’ve both confirmed that you met up.' using errcode = 'SK400';
  end if;
  return jsonb_build_object('reviewee_id',
    case when match_row.family_id = p_reviewer then match_row.sitter_id else match_row.family_id end);
end;
$$;

-- Backend only: stores (or replaces) a review after the comment check.
create function public.post_review(
  p_reviewer uuid,
  p_match    uuid,
  p_rating   integer,
  p_comment  text,
  p_status   text,
  p_reasons  text[]
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  reviewee uuid;
  comment  text := nullif(trim(coalesce(p_comment, '')), '');
  rev      public.reviews;
begin
  reviewee := (public.review_check(p_reviewer, p_match) ->> 'reviewee_id')::uuid;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'Please choose 1 to 5 stars.' using errcode = 'SK400';
  end if;
  if char_length(comment) > 500 then
    raise exception 'Please keep your review under 500 characters.' using errcode = 'SK400';
  end if;
  if p_status not in ('visible', 'pending') then
    raise exception 'invalid status %', p_status;
  end if;
  insert into public.reviews (reviewer_id, reviewee_id, rating, comment, status, flag_reasons)
  values (p_reviewer, reviewee, p_rating, comment, p_status::public.review_visibility, coalesce(p_reasons, '{}'))
  on conflict (reviewer_id, reviewee_id) do update
    set rating = excluded.rating, comment = excluded.comment, status = excluded.status,
        flag_reasons = excluded.flag_reasons, updated_at = now()
  returning * into rev;
  return jsonb_build_object('id', rev.id, 'rating', rev.rating, 'comment', rev.comment, 'status', rev.status);
end;
$$;

-- Visible reviews about someone whose profile you can see (or yourself), newest first.
create function public.get_reviews(p_user uuid)
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'id',            r.id,
           'rating',        r.rating,
           'comment',       r.comment,
           'created_at',    r.created_at,
           'reviewer_id',   r.reviewer_id,
           'reviewer_name', public.display_name_for(r.reviewer_id),
           'reviewer_role', (select role from public.profiles where id = r.reviewer_id))
    from public.reviews r
   where r.reviewee_id = p_user
     and r.status = 'visible'
     and public.profile_card(p_user) is not null
   order by r.created_at desc
   limit 50;
$$;

-- Matches list: latest message, meet-up prompt and your review. Hides people whose account is on hold.
create or replace function public.get_my_matches()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'match_id',   m.id,
           'matched_at', m.created_at,
           'card',       public.build_card(x.other),
           'last_message', (
             select jsonb_build_object('body', msg.body, 'from_me', msg.sender_id = x.me, 'created_at', msg.created_at)
               from public.messages msg
              where msg.match_id = m.id and msg.status <> 'blocked'
              order by msg.created_at desc
              limit 1),
           'meetup', jsonb_build_object(
             'my_answer', mine.met,
             'both_met',  (select count(*) from public.meetups mu where mu.match_id = m.id and mu.met) = 2,
             -- Ask once you've matched for a day or messaged each other; ask again 3 days after "not yet".
             'ask', coalesce((mine.met is null
                     and (m.created_at < now() - interval '1 day'
                          or (exists (select 1 from public.messages a where a.match_id = m.id and a.sender_id = x.me)
                              and exists (select 1 from public.messages b where b.match_id = m.id and b.sender_id = x.other))))
                    or (mine.met = false and mine.answered_at < now() - interval '3 days'), false),
             'my_review', (select jsonb_build_object('rating', r.rating, 'comment', r.comment, 'status', r.status)
                             from public.reviews r where r.reviewer_id = x.me and r.reviewee_id = x.other)))
    from public.matches m
   cross join lateral (
     select (select auth.uid()) as me,
            case when m.family_id = (select auth.uid()) then m.sitter_id else m.family_id end as other
   ) x
    left join public.meetups mine on mine.match_id = m.id and mine.user_id = x.me
   where x.me in (m.family_id, m.sitter_id)
     and (select o.suspended_at from public.profiles o where o.id = x.other) is null
   order by greatest(m.created_at,
                     coalesce((select max(msg.created_at) from public.messages msg
                                where msg.match_id = m.id and msg.status <> 'blocked'), m.created_at)) desc;
$$;

-- ─── Own account: admin flag, hold, photo review, video ID request ─────────

create or replace function public.get_my_account()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id',                      p.id,
    'role',                    p.role,
    'full_name',               p.full_name,
    'email_verified_at',       p.email_verified_at,
    'phone_verified_at',       p.phone_verified_at,
    'edu_verified_at',         p.edu_verified_at,
    'work_email_verified_at',  p.work_email_verified_at,
    'video_id_verified_at',    p.video_id_verified_at,
    'video_id_requested_at',   p.video_id_requested_at,
    'photo_path',              p.photo_path,
    'photo_status',            case when p.photo_rejected_at is not null then 'rejected'
                                    when p.photo_path is null then 'none'
                                    when p.photo_reviewed_at is not null then 'approved'
                                    else 'pending' end,
    'suspended',               p.suspended_at is not null,
    'is_admin',                exists (select 1 from public.admins a where a.user_id = p.id),
    'neighborhood_id',         p.neighborhood_id,
    'bio',                     p.bio,
    'hourly_rate',             p.hourly_rate,
    'availability',            to_jsonb(p.availability),
    'sitter', (select jsonb_build_object(
                 'experience_years', s.experience_years, 'age_groups', to_jsonb(s.age_groups),
                 'languages', to_jsonb(s.languages), 'faith', s.faith, 'dietary_practices', s.dietary_practices)
                 from public.sitter_profiles s where s.user_id = p.id),
    'family', (select jsonb_build_object(
                 'family_name', f.family_name, 'kids_ages', to_jsonb(f.kids_ages), 'pets', f.pets,
                 'house_rules', f.house_rules, 'special_needs', f.special_needs)
                 from public.family_profiles f where f.user_id = p.id),
    'street_address', (select a.street_address from public.family_addresses a where a.user_id = p.id),
    'references', coalesce((select jsonb_agg(jsonb_build_object(
                     'name', r.name, 'email', r.email, 'confirmed', r.confirmed_at is not null) order by r.created_at)
                     from public.sitter_references r where r.sitter_id = p.id), '[]'::jsonb),
    'certifications', coalesce((select jsonb_agg(jsonb_build_object(
                     'id', c.id, 'kind', c.kind, 'status', c.status, 'uploaded_at', c.uploaded_at) order by c.uploaded_at desc)
                     from public.certifications c where c.user_id = p.id), '[]'::jsonb),
    'badges',                     to_jsonb(public.badges_for(p.id)),
    'profile_complete',           public.is_profile_complete(p.id),
    'can_message',                public.can_message(p.id),
    'phone_verification_enabled', (select s.phone_verification_enabled from public.app_settings s)
  )
  from public.profiles p
  where p.id = (select auth.uid());
$$;

-- ─── Admin ──────────────────────────────────────────────────────────────────

-- Internal: who someone is, for admin screens only (includes their email).
create function public.admin_person(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'id', p.id, 'role', p.role, 'full_name', p.full_name,
           'display_name', public.display_name_for(p.id),
           'email', u.email, 'photo_path', p.photo_path, 'suspended', p.suspended_at is not null)
    from public.profiles p
    left join auth.users u on u.id = p.id
   where p.id = p_user;
$$;

-- Everything waiting for an admin, oldest first (max 50 per list).
create function public.admin_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  return jsonb_build_object(
    'reports', coalesce((
      select jsonb_agg(x.j order by x.created_at) from (
        select r.created_at, jsonb_build_object(
                 'id', r.id, 'reason', r.reason, 'details', r.details, 'created_at', r.created_at,
                 'reporter', public.admin_person(r.reporter_id),
                 'reported', public.admin_person(r.reported_id),
                 'times_reported', (select count(*) from public.reports o where o.reported_id = r.reported_id),
                 'message', (select jsonb_build_object('body', m.body, 'status', m.status, 'created_at', m.created_at)
                               from public.messages m where m.id = r.message_id),
                 'review', (select jsonb_build_object('rating', v.rating, 'comment', v.comment, 'status', v.status)
                              from public.reviews v where v.id = r.review_id)) as j
          from public.reports r where r.status = 'open' order by r.created_at limit 50) x), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(x.j order by x.created_at) from (
        select m.created_at, jsonb_build_object(
                 'id', m.id, 'body', m.body, 'status', m.status, 'created_at', m.created_at,
                 'reasons', to_jsonb(f.reasons), 'source', f.source,
                 'sender', public.admin_person(m.sender_id),
                 'recipient', public.admin_person(m.recipient_id)) as j
          from public.messages m join public.message_flags f on f.message_id = m.id
         where f.reviewed_at is null order by m.created_at limit 50) x), '[]'::jsonb),
    'certifications', coalesce((
      select jsonb_agg(x.j order by x.uploaded_at) from (
        select c.uploaded_at, jsonb_build_object(
                 'id', c.id, 'kind', c.kind, 'file_path', c.file_path, 'uploaded_at', c.uploaded_at,
                 'user', public.admin_person(c.user_id)) as j
          from public.certifications c where c.status = 'pending' order by c.uploaded_at limit 50) x), '[]'::jsonb),
    'photos', coalesce((
      select jsonb_agg(x.j order by x.updated_at) from (
        select p.updated_at, public.admin_person(p.id) as j
          from public.profiles p
         where p.photo_path is not null and p.photo_reviewed_at is null and p.photo_rejected_at is null
           and p.photo_path not like 'seed/%'
         order by p.updated_at limit 50) x), '[]'::jsonb),
    'video_requests', coalesce((
      select jsonb_agg(x.j order by x.video_id_requested_at) from (
        select p.video_id_requested_at,
               public.admin_person(p.id) || jsonb_build_object('requested_at', p.video_id_requested_at) as j
          from public.profiles p
         where p.video_id_requested_at is not null and p.video_id_verified_at is null
         order by p.video_id_requested_at limit 50) x), '[]'::jsonb),
    'reviews', coalesce((
      select jsonb_agg(x.j order by x.created_at) from (
        select v.created_at, jsonb_build_object(
                 'id', v.id, 'rating', v.rating, 'comment', v.comment, 'created_at', v.created_at,
                 'reasons', to_jsonb(v.flag_reasons),
                 'reviewer', public.admin_person(v.reviewer_id),
                 'reviewee', public.admin_person(v.reviewee_id)) as j
          from public.reviews v where v.status = 'pending' order by v.created_at limit 50) x), '[]'::jsonb),
    'suspended', coalesce((
      select jsonb_agg(x.j order by x.suspended_at desc) from (
        select p.suspended_at,
               public.admin_person(p.id) || jsonb_build_object('suspended_at', p.suspended_at,
                                                               'reason', p.suspended_reason) as j
          from public.profiles p where p.suspended_at is not null order by p.suspended_at desc limit 50) x), '[]'::jsonb)
  );
end;
$$;

create function public.admin_resolve_report(p_report uuid, p_status text, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if p_status not in ('resolved', 'dismissed') then
    raise exception 'Choose resolved or dismissed.' using errcode = 'SK400';
  end if;
  update public.reports
     set status = p_status, admin_note = nullif(trim(coalesce(p_note, '')), ''), resolved_at = now()
   where id = p_report;
end;
$$;

create function public.admin_set_suspended(p_user uuid, p_suspended boolean, p_reason text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if p_user = (select auth.uid()) then
    raise exception 'You can’t put your own account on hold.' using errcode = 'SK400';
  end if;
  update public.profiles
     set suspended_at     = case when p_suspended then coalesce(suspended_at, now()) end,
         suspended_reason = case when p_suspended then nullif(trim(coalesce(p_reason, '')), '') end
   where id = p_user;
end;
$$;

create function public.admin_review_message(p_message uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  update public.message_flags set reviewed_at = now() where message_id = p_message;
end;
$$;

create function public.admin_review_certification(p_id uuid, p_approve boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  update public.certifications
     set status = case when p_approve then 'approved' else 'rejected' end::public.review_status,
         reviewed_at = now()
   where id = p_id;
end;
$$;

-- Approve keeps the photo. Reject removes it from the profile and asks the person for a new one.
create function public.admin_review_photo(p_user uuid, p_approve boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if p_approve then
    update public.profiles set photo_reviewed_at = now(), photo_rejected_at = null where id = p_user;
  else
    update public.profiles set photo_path = null, photo_reviewed_at = null, photo_rejected_at = now() where id = p_user;
  end if;
end;
$$;

create function public.admin_set_video_id(p_user uuid, p_verified boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  update public.profiles
     set video_id_verified_at  = case when p_verified then coalesce(video_id_verified_at, now()) end,
         video_id_requested_at = null
   where id = p_user;
end;
$$;

create function public.admin_review_review(p_review uuid, p_approve boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  update public.reviews
     set status = case when p_approve then 'visible' else 'hidden' end::public.review_visibility, updated_at = now()
   where id = p_review;
end;
$$;

-- Admins can open certificate files to review them.
create policy "Admins view certification files"
  on storage.objects for select to authenticated
  using (bucket_id = 'certifications' and public.is_admin());

-- ─── Function permissions ───────────────────────────────────────────────────

-- Internal helpers: never callable by clients.
revoke execute on function public.require_admin()                from public, anon, authenticated;
revoke execute on function public.reset_photo_review()           from public, anon, authenticated;
revoke execute on function public.display_name_for(uuid)         from public, anon, authenticated;
revoke execute on function public.is_blocked_pair(uuid, uuid)    from public, anon, authenticated;
revoke execute on function public.block_pair(uuid, uuid)         from public, anon, authenticated;
revoke execute on function public.admin_person(uuid)             from public, anon, authenticated;

-- Backend only (service key).
revoke execute on function public.review_check(uuid, uuid)                                from public, anon, authenticated;
revoke execute on function public.post_review(uuid, uuid, integer, text, text, text[])    from public, anon, authenticated;
grant  execute on function public.review_check(uuid, uuid)                                to service_role;
grant  execute on function public.post_review(uuid, uuid, integer, text, text, text[])    to service_role;

-- Signed-in users (admin functions check public.is_admin() themselves).
revoke execute on function public.is_admin()                                   from public, anon;
revoke execute on function public.block_user(uuid)                             from public, anon;
revoke execute on function public.report_user(jsonb)                           from public, anon;
revoke execute on function public.request_video_id()                           from public, anon;
revoke execute on function public.answer_meetup(uuid, boolean)                 from public, anon;
revoke execute on function public.get_reviews(uuid)                            from public, anon;
revoke execute on function public.admin_queue()                                from public, anon;
revoke execute on function public.admin_resolve_report(uuid, text, text)       from public, anon;
revoke execute on function public.admin_set_suspended(uuid, boolean, text)     from public, anon;
revoke execute on function public.admin_review_message(uuid)                   from public, anon;
revoke execute on function public.admin_review_certification(uuid, boolean)    from public, anon;
revoke execute on function public.admin_review_photo(uuid, boolean)            from public, anon;
revoke execute on function public.admin_set_video_id(uuid, boolean)            from public, anon;
revoke execute on function public.admin_review_review(uuid, boolean)           from public, anon;
grant execute on function public.is_admin()                                    to authenticated;
grant execute on function public.block_user(uuid)                              to authenticated;
grant execute on function public.report_user(jsonb)                            to authenticated;
grant execute on function public.request_video_id()                            to authenticated;
grant execute on function public.answer_meetup(uuid, boolean)                  to authenticated;
grant execute on function public.get_reviews(uuid)                             to authenticated;
grant execute on function public.admin_queue()                                 to authenticated;
grant execute on function public.admin_resolve_report(uuid, text, text)        to authenticated;
grant execute on function public.admin_set_suspended(uuid, boolean, text)      to authenticated;
grant execute on function public.admin_review_message(uuid)                    to authenticated;
grant execute on function public.admin_review_certification(uuid, boolean)     to authenticated;
grant execute on function public.admin_review_photo(uuid, boolean)             to authenticated;
grant execute on function public.admin_set_video_id(uuid, boolean)             to authenticated;
grant execute on function public.admin_review_review(uuid, boolean)            to authenticated;
