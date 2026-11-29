-- Before step 4 (chat): stricter fit scoring and a stronger messaging rule.

-- ─── 1. Schedule coverage now multiplies the whole fit score ────────────────
-- Before, schedule was 40 of 100 points, so a sitter free for 2 of 7 needed
-- times could still score ~65% by living nearby. Now:
--
--   score = 100 × coverage × (0.4 + 0.6 × everything_else)
--
--   coverage        = share of the family's needed times the sitter is free for (0–1)
--   everything_else = distance 25 · rate 15 · kids' ages 10 · checks passed 10, out of 60
--
-- Full coverage with nothing else going for it scores 40; 2 of 7 times can never
-- score above 29, however close or well-verified the person is.
create or replace function public.fit_score(p_viewer uuid, p_other uuid)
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
  ),
  scored as (
    select parts.*,
           shared_slots::numeric / greatest(needed_slots, 1) as coverage,
           ( 25.0 * greatest(0, 1 - coalesce(miles, 15) / 15)
           + 15.0 * greatest(0, 1 - over_budget / 10.0)
           + 10.0 * kids_fit / greatest(kids_total, 1)
           +  2.0 * least(other_badges, 5)
           ) / 60.0 as everything_else
      from parts
  )
  select jsonb_build_object(
    'score',         round(100 * coverage * (0.4 + 0.6 * everything_else))::int,
    'miles',         round(miles::numeric, 1),
    'shared_slots',  shared_slots,
    'needed_slots',  needed_slots,
    'within_budget', over_budget = 0,
    'kids_fit',      kids_fit = kids_total
  )
  from scored;
$$;

revoke execute on function public.fit_score(uuid, uuid) from public, anon, authenticated;

-- ─── 2. Stronger messaging rule ─────────────────────────────────────────────
-- A confirmed email alone is too easy to fake (a free Gmail takes seconds).
--   Families: confirmed email + at least one stronger check: phone or work email.
--   Sitters:  unchanged for now: at least one passed check.
--   Everyone: a verified phone as well, once app_settings.phone_verification_enabled is on.
-- Chat (step 4) enforces this; the app shows people what they still need.
create or replace function public.can_message(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case p.role
             when 'family' then p.email_verified_at is not null
                            and (p.phone_verified_at is not null or p.work_email_verified_at is not null)
             else cardinality(public.badges_for(p.id)) > 0
           end
       and (not s.phone_verification_enabled or p.phone_verified_at is not null)
      from public.profiles p
     cross join public.app_settings s
     where p.id = user_id
  ), false);
$$;
