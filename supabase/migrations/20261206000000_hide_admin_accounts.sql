-- Admin accounts are staff, not families or sitters.
-- They never appear in Discover, on profiles, in matching or in anyone's Matches list, and they can't
-- swipe, message or review. Admins use only the Admin tab and My profile.
-- Safe to run more than once: every function is create or replace, which keeps existing grants.

-- Internal helper: is this person on the admin list?
create or replace function public.is_admin_account(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = p_user);
$$;

revoke execute on function public.is_admin_account(uuid) from public, anon, authenticated;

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
  if public.is_admin_account(p_sender) then
    raise exception 'Admin accounts can’t message families or sitters.' using errcode = 'SK400';
  end if;
  if (select suspended_at from public.profiles where id = recipient) is not null
     or public.is_admin_account(recipient)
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
     and not public.is_blocked_pair((select auth.uid()), p.id)
   order by p.created_at desc
   limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
$$;

-- One card: your own, or a complete, available, non-admin profile on the other side that you haven't blocked.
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

-- Backend only: may p_reviewer review the other person in p_match right now?
create or replace function public.review_check(p_reviewer uuid, p_match uuid)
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
  if public.is_admin_account(p_reviewer)
     or public.is_admin_account(case when match_row.family_id = p_reviewer
                                     then match_row.sitter_id else match_row.family_id end) then
    raise exception 'Admin accounts can’t leave or receive reviews.' using errcode = 'SK400';
  end if;
  return jsonb_build_object('reviewee_id',
    case when match_row.family_id = p_reviewer then match_row.sitter_id else match_row.family_id end);
end;
$$;

-- Matches list: hides people on hold and admin accounts (admins have no Matches list at all).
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
     and not public.is_admin_account(x.me)
     and not public.is_admin_account(x.other)
   order by greatest(m.created_at,
                     coalesce((select max(msg.created_at) from public.messages msg
                                where msg.match_id = m.id and msg.status <> 'blocked'), m.created_at)) desc;
$$;
