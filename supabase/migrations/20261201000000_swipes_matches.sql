-- Step 3: swipe deck with filters, ranking, and matching.
--
-- Privacy model (same as step 2)
--   * Swipes are never readable by clients: nobody can see who passed on them,
--     or who liked them before they've matched.
--   * Deck and match cards come from build_card(), so they never include
--     addresses, emails, phone numbers or reference contacts.
--   * All writes go through record_swipe() / unmatch() / reset_passes().

-- ─── Tables ─────────────────────────────────────────────────────────────────

create table public.swipes (
  swiper_id   uuid not null references public.profiles (id) on delete cascade,
  target_id   uuid not null references public.profiles (id) on delete cascade,
  liked       boolean not null,
  -- Set when this person ended a match. Keeps the pair apart for good.
  ended_match boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (swiper_id, target_id),
  check (swiper_id <> target_id)
);
-- Looks up "did they already like me?" when someone swipes right.
create index swipes_by_target on public.swipes (target_id, swiper_id) where liked;

create table public.matches (
  id          uuid primary key default gen_random_uuid(),
  family_id   uuid not null references public.profiles (id) on delete cascade,
  sitter_id   uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (family_id, sitter_id)
);
create index matches_by_sitter on public.matches (sitter_id);

alter table public.swipes  enable row level security;
alter table public.matches enable row level security;
revoke all on public.swipes, public.matches from anon, authenticated;
grant select on public.matches to authenticated;
-- swipes: no policies, so clients can't read or write it directly.
create policy "Own matches" on public.matches for select to authenticated
  using ((select auth.uid()) in (family_id, sitter_id));

-- ─── Helpers ────────────────────────────────────────────────────────────────

-- Kid's age → the sitter age group that covers it.
create function public.age_group_for(age integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when age < 1 then 'infant' when age <= 2 then 'toddler' when age <= 5 then 'preschool' else 'school_age' end;
$$;

-- Straight-line miles between two neighborhood centers (haversine).
create function public.miles_between(a text, b text)
returns double precision
language sql
stable
security definer
set search_path = ''
as $$
  select 3958.8 * 2 * asin(sqrt(
           power(sin(radians(nb.lat - na.lat) / 2), 2)
           + cos(radians(na.lat)) * cos(radians(nb.lat)) * power(sin(radians(nb.lng - na.lng) / 2), 2)))
    from public.neighborhoods na, public.neighborhoods nb
   where na.id = a and nb.id = b;
$$;

-- How well two complete profiles fit, 0–100, plus short reasons for the card.
--   schedule overlap 40 · distance 25 · rate 15 · kids' ages 10 · checks passed 10
create function public.fit_score(p_viewer uuid, p_other uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with pair as (
    select case when v.role = 'family' then v else o end as fam,
           case when v.role = 'sitter' then v else o end as sit,
           v, o
      from public.profiles v, public.profiles o
     where v.id = p_viewer and o.id = p_other and v.role <> o.role
  ),
  parts as (
    select
      (select count(*) from unnest((pair.fam).availability) s where s = any ((pair.sit).availability))::int as shared_slots,
      cardinality((pair.fam).availability) as needed_slots,
      public.miles_between((pair.v).neighborhood_id, (pair.o).neighborhood_id) as miles,
      greatest((pair.sit).hourly_rate - (pair.fam).hourly_rate, 0) as over_budget,
      (select count(*) from unnest(f.kids_ages) k where public.age_group_for(k) = any (s.age_groups))::int as kids_fit,
      cardinality(f.kids_ages) as kids_total,
      cardinality(public.badges_for((pair.o).id)) as other_badges
      from pair
      join public.family_profiles f on f.user_id = (pair.fam).id
      join public.sitter_profiles s on s.user_id = (pair.sit).id
  )
  select jsonb_build_object(
    'score', round(
        40.0 * shared_slots / greatest(needed_slots, 1)
      + 25.0 * greatest(0, 1 - coalesce(miles, 15) / 15)
      + 15.0 * greatest(0, 1 - over_budget / 10.0)
      + 10.0 * kids_fit / greatest(kids_total, 1)
      + 2.0 * least(other_badges, 5)
    )::int,
    'miles', round(miles::numeric, 1),
    'shared_slots', shared_slots,
    'needed_slots', needed_slots,
    'within_budget', over_budget = 0,
    'kids_fit', kids_fit = kids_total
  )
  from parts;
$$;

-- ─── The deck ───────────────────────────────────────────────────────────────

-- Profiles on the other side you haven't swiped on yet, best fit first.
-- Filters (all optional):
--   max_miles     number   within this many miles (neighborhood centers)
--   min_rate      integer  hourly rate at least
--   max_rate      integer  hourly rate at most
--   days          text[]   available on / needs any of these days ('mon'…'sun')
--   blocks        text[]   …during any of these time blocks
--   badges        text[]   has passed ALL of these checks
--   fits_my_kids  boolean  families: sitter is comfortable with all my kids' ages
--   age_groups    text[]   sitters: family has a kid in any of these age groups
--   no_pets       boolean  sitters: family has no pets listed
create function public.get_deck(p_filters jsonb default '{}', p_limit integer default 20)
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

-- ─── Swiping and matching ───────────────────────────────────────────────────

-- Records a like or pass. Returns {"matched": true, "match_id": ...} when both
-- sides have liked each other.
create function public.record_swipe(p_target uuid, p_liked boolean)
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
  if not public.is_profile_complete(me.id) then
    raise exception 'Please finish your profile to start swiping.' using errcode = 'SK400';
  end if;
  select * into other from public.profiles where id = p_target;
  if other.id is null or other.role = me.role or not public.is_profile_complete(other.id) then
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

-- Your matches, newest first, with the other person's public card.
create function public.get_my_matches()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'match_id',   m.id,
           'matched_at', m.created_at,
           'card',       public.build_card(case when m.family_id = (select auth.uid()) then m.sitter_id else m.family_id end))
    from public.matches m
   where (select auth.uid()) in (m.family_id, m.sitter_id)
   order by m.created_at desc;
$$;

-- Ends a match. You won't see each other in the deck again.
create function public.unmatch(p_match uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me        uuid := (select auth.uid());
  match_row public.matches;
  other     uuid;
begin
  select * into match_row from public.matches where id = p_match and me in (family_id, sitter_id);
  if match_row.id is null then
    raise exception 'This match no longer exists.' using errcode = 'SK400';
  end if;
  other := case when match_row.family_id = me then match_row.sitter_id else match_row.family_id end;
  delete from public.matches where id = match_row.id;
  insert into public.swipes (swiper_id, target_id, liked, ended_match) values (me, other, false, true)
  on conflict (swiper_id, target_id) do update set liked = false, ended_match = true, created_at = now();
end;
$$;

-- Brings back everyone you passed on. Likes, matches and ended matches stay.
create function public.reset_passes()
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.swipes
     where swiper_id = (select auth.uid()) and not liked and not ended_match
    returning 1
  )
  select count(*)::int from gone;
$$;

-- ─── Function permissions ───────────────────────────────────────────────────

revoke execute on function public.age_group_for(integer)         from public, anon;
revoke execute on function public.miles_between(text, text)      from public, anon, authenticated;
revoke execute on function public.fit_score(uuid, uuid)          from public, anon, authenticated;
revoke execute on function public.get_deck(jsonb, integer)       from public, anon;
revoke execute on function public.record_swipe(uuid, boolean)    from public, anon;
revoke execute on function public.get_my_matches()               from public, anon;
revoke execute on function public.unmatch(uuid)                  from public, anon;
revoke execute on function public.reset_passes()                 from public, anon;

grant execute on function public.get_deck(jsonb, integer)    to authenticated;
grant execute on function public.record_swipe(uuid, boolean) to authenticated;
grant execute on function public.get_my_matches()            to authenticated;
grant execute on function public.unmatch(uuid)               to authenticated;
grant execute on function public.reset_passes()              to authenticated;
