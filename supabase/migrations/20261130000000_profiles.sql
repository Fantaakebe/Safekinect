-- Step 2: sitter and family profiles, verification badges, photo/certification storage.
--
-- Privacy model
--   * Clients can read only their OWN rows in every table below.
--   * Other people's profiles are only ever read through build_card(), which
--     returns public card fields. Street addresses, emails, phone numbers and
--     reference emails are never included.
--   * All writes go through save_my_profile() / add_certification(), which
--     validate input and raise user-friendly messages with SQLSTATE 'SK400'.

-- ─── Neighborhoods ──────────────────────────────────────────────────────────
-- Public location is a neighborhood only. Coordinates are rough centroids,
-- used for distance filtering in step 3.

create table public.neighborhoods (
  id    text primary key,
  name  text not null,
  city  text not null,
  lat   double precision not null,
  lng   double precision not null
);

alter table public.neighborhoods enable row level security;
create policy "Signed-in users can read neighborhoods"
  on public.neighborhoods for select to authenticated using (true);
revoke all on public.neighborhoods from anon, authenticated;
grant select on public.neighborhoods to authenticated;

insert into public.neighborhoods (id, name, city, lat, lng) values
  ('allston',        'Allston',        'Boston',     42.3539, -71.1337),
  ('back_bay',       'Back Bay',       'Boston',     42.3503, -71.0810),
  ('beacon_hill',    'Beacon Hill',    'Boston',     42.3588, -71.0707),
  ('brighton',       'Brighton',       'Boston',     42.3480, -71.1530),
  ('charlestown',    'Charlestown',    'Boston',     42.3782, -71.0602),
  ('dorchester',     'Dorchester',     'Boston',     42.3016, -71.0676),
  ('downtown',       'Downtown',       'Boston',     42.3555, -71.0605),
  ('east_boston',    'East Boston',    'Boston',     42.3751, -71.0395),
  ('fenway',         'Fenway',         'Boston',     42.3429, -71.1003),
  ('hyde_park',      'Hyde Park',      'Boston',     42.2565, -71.1241),
  ('jamaica_plain',  'Jamaica Plain',  'Boston',     42.3097, -71.1151),
  ('mattapan',       'Mattapan',       'Boston',     42.2722, -71.0943),
  ('mission_hill',   'Mission Hill',   'Boston',     42.3326, -71.1032),
  ('north_end',      'North End',      'Boston',     42.3647, -71.0542),
  ('roslindale',     'Roslindale',     'Boston',     42.2832, -71.1270),
  ('roxbury',        'Roxbury',        'Boston',     42.3152, -71.0914),
  ('seaport',        'Seaport',        'Boston',     42.3519, -71.0446),
  ('south_boston',   'South Boston',   'Boston',     42.3381, -71.0476),
  ('south_end',      'South End',      'Boston',     42.3388, -71.0765),
  ('west_roxbury',   'West Roxbury',   'Boston',     42.2793, -71.1594),
  ('arlington',      'Arlington',      'Arlington',  42.4154, -71.1565),
  ('belmont',        'Belmont',        'Belmont',    42.3959, -71.1787),
  ('brookline',      'Brookline',      'Brookline',  42.3318, -71.1212),
  ('cambridge',      'Cambridge',      'Cambridge',  42.3736, -71.1097),
  ('medford',        'Medford',        'Medford',    42.4184, -71.1062),
  ('newton',         'Newton',         'Newton',     42.3370, -71.2092),
  ('quincy',         'Quincy',         'Quincy',     42.2529, -71.0023),
  ('somerville',     'Somerville',     'Somerville', 42.3876, -71.0995),
  ('watertown',      'Watertown',      'Watertown',  42.3709, -71.1828);

-- ─── Shared validation helpers ──────────────────────────────────────────────

-- Availability slots look like 'mon:after_school'.
--   morning 7am–12pm · midday 12–3pm · after_school 3–6pm · evening 6–10pm
create function public.valid_slots(slots text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(s ~ '^(mon|tue|wed|thu|fri|sat|sun):(morning|midday|after_school|evening)$'), true)
    from unnest(slots) as s;
$$;

-- ─── Fields shared by both roles ────────────────────────────────────────────

alter table public.profiles
  add column photo_path             text,
  add column neighborhood_id        text references public.neighborhoods (id),
  add column bio                    text check (bio is null or char_length(bio) <= 1000),
  -- Sitters: their hourly rate. Families: the hourly rate they offer. Whole US dollars.
  add column hourly_rate            integer check (hourly_rate between 10 and 150),
  -- Sitters: when they're available. Families: when they need care.
  add column availability           text[] not null default '{}'
                                    check (cardinality(availability) <= 28 and public.valid_slots(availability)),
  add column edu_verified_at        timestamptz,
  add column work_email_verified_at timestamptz;

-- ─── Sitter details ─────────────────────────────────────────────────────────

create table public.sitter_profiles (
  user_id           uuid primary key references public.profiles (id) on delete cascade,
  experience_years  integer not null check (experience_years between 0 and 60),
  -- infant (under 1) · toddler (1–2) · preschool (3–5) · school_age (6+)
  age_groups        text[] not null check (
                      cardinality(age_groups) between 1 and 4
                      and age_groups <@ array['infant', 'toddler', 'preschool', 'school_age']
                    ),
  languages         text[] not null default '{}' check (cardinality(languages) <= 10),
  faith             text check (faith is null or char_length(faith) <= 100),
  dietary_practices text check (dietary_practices is null or char_length(dietary_practices) <= 200),
  updated_at        timestamptz not null default now()
);

-- Reference emails are private (only the sitter sees them). Other users only
-- see how many references a sitter has and whether they're confirmed.
create table public.sitter_references (
  id            uuid primary key default gen_random_uuid(),
  sitter_id     uuid not null references public.profiles (id) on delete cascade,
  name          text not null check (char_length(trim(name)) between 1 and 100),
  email         text not null check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  confirmed_at  timestamptz,
  created_at    timestamptz not null default now(),
  unique (sitter_id, email)
);

-- ─── Family details ─────────────────────────────────────────────────────────

create table public.family_profiles (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  family_name    text not null check (char_length(trim(family_name)) between 1 and 60),
  kids_ages      integer[] not null check (
                   cardinality(kids_ages) between 1 and 10
                   and array_position(kids_ages, null) is null
                   and 0 <= all (kids_ages) and 17 >= all (kids_ages)
                 ),
  pets           text check (pets is null or char_length(pets) <= 200),
  house_rules    text check (house_rules is null or char_length(house_rules) <= 1000),
  special_needs  text check (special_needs is null or char_length(special_needs) <= 1000),
  updated_at     timestamptz not null default now()
);

-- PRIVATE. Never returned to anyone but the family itself.
create table public.family_addresses (
  user_id         uuid primary key references public.profiles (id) on delete cascade,
  street_address  text not null check (char_length(trim(street_address)) between 5 and 200),
  confirmed_at    timestamptz,
  updated_at      timestamptz not null default now()
);

-- ─── Verification records ───────────────────────────────────────────────────

create type public.certification_kind as enum ('cpr', 'first_aid');
create type public.review_status as enum ('pending', 'approved', 'rejected');

-- An upload is only a claim. It becomes a badge once an admin approves it:
--   update public.certifications set status = 'approved', reviewed_at = now() where id = '...';
create table public.certifications (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  kind         public.certification_kind not null,
  file_path    text not null,
  status       public.review_status not null default 'pending',
  uploaded_at  timestamptz not null default now(),
  reviewed_at  timestamptz
);

-- .edu (sitters) and work email (families) checks. Only the backend touches
-- this table, through the service-role functions further down.
create type public.email_check_kind as enum ('edu', 'work');

create table public.email_checks (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  kind         public.email_check_kind not null,
  email        text not null,
  code_hash    text not null,
  attempts     integer not null default 0,
  expires_at   timestamptz not null,
  verified_at  timestamptz,
  created_at   timestamptz not null default now()
);

-- One school/work email can only ever verify one account.
create unique index email_checks_verified_once
  on public.email_checks (kind, lower(email)) where verified_at is not null;
create index email_checks_by_user on public.email_checks (user_id, kind, created_at desc);

-- ─── Row-level security: own rows only, no direct writes ────────────────────

alter table public.sitter_profiles   enable row level security;
alter table public.sitter_references enable row level security;
alter table public.family_profiles   enable row level security;
alter table public.family_addresses  enable row level security;
alter table public.certifications    enable row level security;
alter table public.email_checks      enable row level security;

revoke all on public.sitter_profiles, public.sitter_references, public.family_profiles,
              public.family_addresses, public.certifications, public.email_checks
  from anon, authenticated;
grant select on public.sitter_profiles, public.sitter_references, public.family_profiles,
                public.family_addresses, public.certifications
  to authenticated;

create policy "Own sitter profile"   on public.sitter_profiles   for select to authenticated using ((select auth.uid()) = user_id);
create policy "Own references"       on public.sitter_references for select to authenticated using ((select auth.uid()) = sitter_id);
create policy "Own family profile"   on public.family_profiles   for select to authenticated using ((select auth.uid()) = user_id);
create policy "Own address"          on public.family_addresses  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Own certifications"   on public.certifications    for select to authenticated using ((select auth.uid()) = user_id);
-- email_checks: no policies at all, so clients can't read or write it.

-- ─── Storage ────────────────────────────────────────────────────────────────
-- Files live under '<user id>/<file name>'. Both buckets are private: the app
-- shows photos through short-lived signed URLs, and only signed-in users can
-- create those.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('profile-photos', 'profile-photos', false, 5242880,
     array['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
  ('certifications', 'certifications', false, 10485760,
     array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;

create policy "Signed-in users can view profile photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'profile-photos');

create policy "Users upload their own profile photos"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users delete their own profile photos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users view their own certification files"
  on storage.objects for select to authenticated
  using (bucket_id = 'certifications' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users upload their own certification files"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'certifications' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ─── Badges, completeness, messaging gate ───────────────────────────────────

-- Exactly which checks a user has passed, in display order.
create function public.badges_for(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when p.email_verified_at is not null then 'email' end,
    case when p.phone_verified_at is not null then 'phone' end,
    case when p.edu_verified_at is not null then 'edu' end,
    case when p.work_email_verified_at is not null then 'work_email' end,
    case when exists (select 1 from public.certifications c
                       where c.user_id = p.id and c.kind = 'cpr' and c.status = 'approved') then 'cpr' end,
    case when exists (select 1 from public.certifications c
                       where c.user_id = p.id and c.kind = 'first_aid' and c.status = 'approved') then 'first_aid' end
  ], null)
  from public.profiles p
  where p.id = p_user;
$$;

-- A profile is shown to others only once all required fields are filled in.
create function public.is_profile_complete(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = p_user
       and p.neighborhood_id is not null
       and p.hourly_rate is not null
       and cardinality(p.availability) > 0
       and case p.role
             when 'sitter' then exists (select 1 from public.sitter_profiles s where s.user_id = p.id)
             when 'family' then exists (select 1 from public.family_profiles f where f.user_id = p.id)
                            and exists (select 1 from public.family_addresses a where a.user_id = p.id)
           end
  );
$$;

-- Messaging gate (enforced by chat in step 4): at least one passed check,
-- plus a verified phone if phone verification has been switched on.
create or replace function public.can_message(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select cardinality(public.badges_for(p.id)) > 0
       and (not s.phone_verification_enabled or p.phone_verified_at is not null)
      from public.profiles p
     cross join public.app_settings s
     where p.id = user_id
  ), false);
$$;

-- ─── Public card (the ONLY way to read another user's profile) ─────────────

create function public.build_card(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id',           p.id,
    'role',         p.role,
    -- Sitters show first name only; families show the family name they chose.
    'display_name', case p.role when 'sitter' then split_part(trim(p.full_name), ' ', 1) else f.family_name end,
    'photo_path',   p.photo_path,
    'neighborhood', jsonb_build_object('id', n.id, 'name', n.name, 'city', n.city),
    'hourly_rate',  p.hourly_rate,
    'availability', to_jsonb(p.availability),
    'bio',          p.bio,
    'badges',       to_jsonb(public.badges_for(p.id)),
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

-- Browse the other side: families see sitters, sitters see families.
-- (Step 3 replaces this with the filtered swipe deck.)
create function public.browse_profiles(p_limit integer default 50, p_offset integer default 0)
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
   order by p.created_at desc
   limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
$$;

-- One card: your own, or a complete profile on the other side.
create function public.profile_card(p_target uuid)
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
       where t.id = p_target and me.id = (select auth.uid()) and t.role <> me.role
    ) and public.is_profile_complete(p_target) then public.build_card(p_target)
  end;
$$;

-- ─── Your own account (includes private fields, only ever for yourself) ─────

create function public.get_my_account()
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
    'photo_path',              p.photo_path,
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

-- ─── Writes ─────────────────────────────────────────────────────────────────

-- Saves the whole profile at once. Raises SQLSTATE 'SK400' with a message
-- that's safe to show to the user when something is invalid.
create function public.save_my_profile(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid          uuid := auth.uid();
  my_role      public.user_role;
  slots        text[];
  ages         integer[];
  groups       text[];
  langs        text[];
  refs         jsonb := coalesce(p -> 'references', '[]'::jsonb);
  ref          jsonb;
  rate         integer;
  experience   integer;
begin
  if uid is null then
    raise exception 'Please sign in again.' using errcode = 'SK400';
  end if;
  select role into my_role from public.profiles where id = uid;
  if my_role is null then
    raise exception 'Your account is missing its profile. Please contact support.' using errcode = 'SK400';
  end if;

  -- Shared fields
  if p ->> 'photo_path' is not null and split_part(p ->> 'photo_path', '/', 1) <> uid::text then
    raise exception 'That photo couldn’t be saved. Please choose it again.' using errcode = 'SK400';
  end if;
  if not exists (select 1 from public.neighborhoods n where n.id = p ->> 'neighborhood_id') then
    raise exception 'Please choose your neighborhood.' using errcode = 'SK400';
  end if;
  if jsonb_typeof(p -> 'hourly_rate') <> 'number' then
    raise exception 'Please enter an hourly rate.' using errcode = 'SK400';
  end if;
  rate := round((p ->> 'hourly_rate')::numeric);
  if rate not between 10 and 150 then
    raise exception 'Hourly rate must be between $10 and $150.' using errcode = 'SK400';
  end if;
  slots := array(select distinct jsonb_array_elements_text(coalesce(p -> 'availability', '[]'::jsonb)));
  if cardinality(slots) = 0 then
    raise exception 'Please pick at least one day and time.' using errcode = 'SK400';
  end if;
  if not public.valid_slots(slots) then
    raise exception 'Some of the days and times picked aren’t valid. Please pick them again.' using errcode = 'SK400';
  end if;
  if char_length(coalesce(p ->> 'bio', '')) > 1000 then
    raise exception 'Please keep your description under 1,000 characters.' using errcode = 'SK400';
  end if;

  update public.profiles
     set photo_path      = p ->> 'photo_path',
         neighborhood_id = p ->> 'neighborhood_id',
         bio             = nullif(trim(p ->> 'bio'), ''),
         hourly_rate     = rate,
         availability    = slots
   where id = uid;

  if my_role = 'sitter' then
    if jsonb_typeof(p -> 'experience_years') <> 'number' then
      raise exception 'Please enter your years of experience.' using errcode = 'SK400';
    end if;
    experience := round((p ->> 'experience_years')::numeric);
    if experience not between 0 and 60 then
      raise exception 'Years of experience must be between 0 and 60.' using errcode = 'SK400';
    end if;
    groups := array(select distinct jsonb_array_elements_text(coalesce(p -> 'age_groups', '[]'::jsonb)));
    if cardinality(groups) = 0 or not groups <@ array['infant', 'toddler', 'preschool', 'school_age'] then
      raise exception 'Please choose the kids’ ages you’re comfortable with.' using errcode = 'SK400';
    end if;
    langs := array(select distinct trim(l) from jsonb_array_elements_text(coalesce(p -> 'languages', '[]'::jsonb)) l
                    where trim(l) <> '');
    if cardinality(langs) > 10 or exists (select 1 from unnest(langs) l where char_length(l) > 40) then
      raise exception 'Please list up to 10 languages.' using errcode = 'SK400';
    end if;
    if char_length(coalesce(p ->> 'faith', '')) > 100 or char_length(coalesce(p ->> 'dietary_practices', '')) > 200 then
      raise exception 'Please shorten your optional details.' using errcode = 'SK400';
    end if;

    insert into public.sitter_profiles as s (user_id, experience_years, age_groups, languages, faith, dietary_practices)
    values (uid, experience, groups, langs, nullif(trim(p ->> 'faith'), ''), nullif(trim(p ->> 'dietary_practices'), ''))
    on conflict (user_id) do update
       set experience_years  = excluded.experience_years,
           age_groups        = excluded.age_groups,
           languages         = excluded.languages,
           faith             = excluded.faith,
           dietary_practices = excluded.dietary_practices,
           updated_at        = now();

    -- References: up to 5, each with a name and a valid email.
    if jsonb_typeof(refs) <> 'array' or jsonb_array_length(refs) > 5 then
      raise exception 'You can add up to 5 references.' using errcode = 'SK400';
    end if;
    for ref in select * from jsonb_array_elements(refs) loop
      if coalesce(trim(ref ->> 'name'), '') = '' or char_length(trim(ref ->> 'name')) > 100 then
        raise exception 'Each reference needs a name.' using errcode = 'SK400';
      end if;
      if coalesce(trim(ref ->> 'email'), '') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        raise exception 'Please check the email for reference “%”.', trim(ref ->> 'name') using errcode = 'SK400';
      end if;
    end loop;

    -- Keep references whose email is unchanged (so future confirmations stick).
    delete from public.sitter_references r
     where r.sitter_id = uid
       and lower(r.email) not in (select lower(trim(x ->> 'email')) from jsonb_array_elements(refs) x);
    insert into public.sitter_references as r (sitter_id, name, email)
    select distinct on (lower(trim(x ->> 'email'))) uid, trim(x ->> 'name'), lower(trim(x ->> 'email'))
      from jsonb_array_elements(refs) x
    on conflict (sitter_id, email) do update set name = excluded.name;

  else -- family
    if coalesce(trim(p ->> 'family_name'), '') = '' or char_length(trim(p ->> 'family_name')) > 60 then
      raise exception 'Please enter your family name.' using errcode = 'SK400';
    end if;
    begin
      ages := array(select (jsonb_array_elements_text(coalesce(p -> 'kids_ages', '[]'::jsonb)))::integer);
    exception when others then
      raise exception 'Please enter each child’s age as a number.' using errcode = 'SK400';
    end;
    if cardinality(ages) not between 1 and 10 or exists (select 1 from unnest(ages) a where a not between 0 and 17) then
      raise exception 'Please add each child’s age (0–17).' using errcode = 'SK400';
    end if;
    if char_length(coalesce(trim(p ->> 'street_address'), '')) not between 5 and 200 then
      raise exception 'Please enter your street address. Only you can see it.' using errcode = 'SK400';
    end if;
    if char_length(coalesce(p ->> 'pets', '')) > 200
       or char_length(coalesce(p ->> 'house_rules', '')) > 1000
       or char_length(coalesce(p ->> 'special_needs', '')) > 1000 then
      raise exception 'Please shorten your family details.' using errcode = 'SK400';
    end if;

    insert into public.family_profiles as f (user_id, family_name, kids_ages, pets, house_rules, special_needs)
    values (uid, trim(p ->> 'family_name'), ages, nullif(trim(p ->> 'pets'), ''),
            nullif(trim(p ->> 'house_rules'), ''), nullif(trim(p ->> 'special_needs'), ''))
    on conflict (user_id) do update
       set family_name   = excluded.family_name,
           kids_ages     = excluded.kids_ages,
           pets          = excluded.pets,
           house_rules   = excluded.house_rules,
           special_needs = excluded.special_needs,
           updated_at    = now();

    -- A changed address must be confirmed again.
    insert into public.family_addresses as a (user_id, street_address)
    values (uid, trim(p ->> 'street_address'))
    on conflict (user_id) do update
       set street_address = excluded.street_address,
           confirmed_at   = case when a.street_address = excluded.street_address then a.confirmed_at end,
           updated_at     = now();
  end if;
end;
$$;

-- Records an uploaded CPR / first-aid certificate for review.
create function public.add_certification(p_kind text, p_file_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if (select role from public.profiles where id = uid) is distinct from 'sitter' then
    raise exception 'Only sitters can upload certifications.' using errcode = 'SK400';
  end if;
  if p_kind not in ('cpr', 'first_aid') then
    raise exception 'Please choose CPR or first aid.' using errcode = 'SK400';
  end if;
  if split_part(p_file_path, '/', 1) <> uid::text then
    raise exception 'That file couldn’t be saved. Please upload it again.' using errcode = 'SK400';
  end if;
  if (select count(*) from public.certifications where user_id = uid) >= 10 then
    raise exception 'You’ve uploaded the maximum number of certificates. Contact support for help.' using errcode = 'SK400';
  end if;
  insert into public.certifications (user_id, kind, file_path)
  values (uid, p_kind::public.certification_kind, p_file_path);
end;
$$;

-- ─── .edu / work email checks (called only by the backend's service key) ────

create function public.create_email_check(p_user uuid, p_kind text, p_email text, p_code_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_role public.user_role;
begin
  select role into my_role from public.profiles where id = p_user;
  if p_kind = 'edu' and my_role is distinct from 'sitter' then
    raise exception 'Student email verification is for sitters.' using errcode = 'SK400';
  end if;
  if p_kind = 'work' and my_role is distinct from 'family' then
    raise exception 'Work email verification is for families.' using errcode = 'SK400';
  end if;
  if exists (select 1 from public.email_checks
              where kind = p_kind::public.email_check_kind and lower(email) = lower(p_email)
                and verified_at is not null and user_id <> p_user) then
    raise exception 'That email is already verified on another account.' using errcode = 'SK400';
  end if;
  if (select count(*) from public.email_checks
       where user_id = p_user and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many codes requested. Please wait an hour and try again.' using errcode = 'SK400';
  end if;

  insert into public.email_checks (user_id, kind, email, code_hash, expires_at)
  values (p_user, p_kind::public.email_check_kind, lower(p_email), p_code_hash, now() + interval '15 minutes');
end;
$$;

create function public.confirm_email_check(p_user uuid, p_kind text, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  chk public.email_checks;
begin
  select * into chk from public.email_checks
   where user_id = p_user and kind = p_kind::public.email_check_kind and verified_at is null
   order by created_at desc
   limit 1
   for update;

  if chk.id is null or chk.expires_at < now() then
    raise exception 'That code has expired. Please ask for a new one.' using errcode = 'SK400';
  end if;
  if chk.attempts >= 5 then
    raise exception 'Too many wrong codes. Please ask for a new one.' using errcode = 'SK400';
  end if;

  update public.email_checks set attempts = attempts + 1 where id = chk.id;
  if chk.code_hash <> p_code_hash then
    return false;
  end if;

  update public.email_checks set verified_at = now() where id = chk.id;
  if p_kind = 'edu' then
    update public.profiles set edu_verified_at = now() where id = p_user;
  else
    update public.profiles set work_email_verified_at = now() where id = p_user;
  end if;
  return true;
end;
$$;

-- ─── Function permissions ───────────────────────────────────────────────────
-- Supabase grants EXECUTE to everyone by default; lock it down explicitly.

revoke execute on function public.valid_slots(text[])                 from public, anon;
revoke execute on function public.badges_for(uuid)                    from public, anon, authenticated;
revoke execute on function public.is_profile_complete(uuid)           from public, anon, authenticated;
revoke execute on function public.build_card(uuid)                    from public, anon, authenticated;
revoke execute on function public.browse_profiles(integer, integer)   from public, anon;
revoke execute on function public.profile_card(uuid)                  from public, anon;
revoke execute on function public.get_my_account()                    from public, anon;
revoke execute on function public.save_my_profile(jsonb)              from public, anon;
revoke execute on function public.add_certification(text, text)       from public, anon;
revoke execute on function public.create_email_check(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.confirm_email_check(uuid, text, text)      from public, anon, authenticated;

grant execute on function public.browse_profiles(integer, integer) to authenticated;
grant execute on function public.profile_card(uuid)                to authenticated;
grant execute on function public.get_my_account()                  to authenticated;
grant execute on function public.save_my_profile(jsonb)            to authenticated;
grant execute on function public.add_certification(text, text)     to authenticated;
grant execute on function public.create_email_check(uuid, text, text, text) to service_role;
grant execute on function public.confirm_email_check(uuid, text, text)      to service_role;
