-- Test data: 15 sitters and 15 families across Boston-area neighborhoods.
--
-- Run in the Supabase SQL Editor AFTER all migrations. Every seed account:
--   * uses an @example.com email and has NO password, so nobody can sign in as it;
--   * is tagged raw_app_meta_data.seed = true, so supabase/seed_cleanup.sql removes them all;
--   * families have no photo; sitters have a placeholder photo path with no real file, so the app shows
--     initials. Sitters 1-14 have an approved photo. Nadia's (sitter 15) is waiting for review: she stays
--     out of Discover until you approve her photo in the Admin tab.
-- A few seed profiles automatically like you back (see the end of this file).
-- Certification badges on seed sitters point at no real file; they exist only
-- so you can see how approved badges look.

do $$
begin
  if exists (select 1 from auth.users where raw_app_meta_data ->> 'seed' = 'true') then
    raise exception 'Seed data is already loaded. Run supabase/seed_cleanup.sql first if you want to reload it.';
  end if;
end $$;

-- Builds availability slots, e.g. slots('mon,wed', 'after_school,evening').
create or replace function pg_temp.slots(days text, blocks text)
returns text[]
language sql
immutable
as $$
  select array_agg(d || ':' || b)
    from unnest(string_to_array(days, ',')) as d,
         unnest(string_to_array(blocks, ',')) as b;
$$;

drop table if exists pg_temp.seed_sitters;
create temp table seed_sitters (
  n int, full_name text, hood text, rate int, years int, age_groups text[], avail text[],
  languages text[], faith text, diet text, bio text, edu boolean, phone boolean, cpr boolean, first_aid boolean
);

insert into seed_sitters values
  (1,  'Maya Rodriguez',   'jamaica_plain', 24,  4, '{toddler,preschool,school_age}', pg_temp.slots('mon,tue,wed,thu,fri', 'after_school'),
       '{English,Spanish}', null, null,
       'Northeastern nursing student who loves crafts, park trips, and getting homework done before dinner.', true, true, true, false),
  (2,  'Priya Shah',       'cambridge',     26,  3, '{preschool,school_age}', pg_temp.slots('mon,tue,wed,thu,fri', 'after_school') || pg_temp.slots('sat', 'morning'),
       '{English,Hindi,Gujarati}', null, 'Vegetarian',
       'Harvard grad student in education. Big on reading together and screen-free afternoons.', true, false, true, true),
  (3,  'Emily Chen',       'brookline',     22,  2, '{toddler,preschool}', pg_temp.slots('tue,thu', 'midday,after_school'),
       '{English,Mandarin}', null, null,
       'BU student and former camp counselor. Patient, playful, and great with little ones.', true, false, false, false),
  (4,  'Grace O''Brien',   'south_boston',  30, 12, '{infant,toddler,preschool}', pg_temp.slots('mon,tue,wed,thu,fri', 'morning,midday'),
       '{English}', null, null,
       'Full-time nanny for 12 years. Experienced with newborn routines, nap schedules, and potty training.', false, true, true, true),
  (5,  'Fatima Diallo',    'dorchester',    25,  6, '{infant,toddler,preschool,school_age}', pg_temp.slots('mon,tue,wed,thu,fri', 'after_school,evening'),
       '{English,French,Wolof}', 'Muslim', 'Halal',
       'Mom of one and longtime sitter. Calm, organized, and happy to help with dinner and bedtime.', false, false, false, true),
  (6,  'Hannah Goldberg',  'newton',        23,  3, '{school_age}', pg_temp.slots('mon,wed,fri', 'after_school'),
       '{English,Hebrew}', 'Jewish', 'Kosher',
       'BC student and former Hebrew school aide. Great at homework help and getting kids to activities.', true, false, false, false),
  (7,  'Sofia Alves',      'somerville',    27,  8, '{infant,toddler}', pg_temp.slots('mon,tue,wed,thu,fri', 'morning'),
       '{English,Portuguese}', null, null,
       'Infant and toddler specialist. I follow your routines and send updates throughout the day.', false, false, true, false),
  (8,  'Jasmine Williams', 'roxbury',       21,  1, '{preschool,school_age}', pg_temp.slots('mon,tue,wed,thu,fri', 'after_school') || pg_temp.slots('sat,sun', 'evening'),
       '{English}', null, null,
       'Roxbury Community College student studying early childhood education. Energetic and creative.', true, false, false, false),
  (9,  'Olivia Murphy',    'back_bay',      32, 10, '{toddler,preschool,school_age}', pg_temp.slots('mon,tue,wed,thu,fri', 'after_school,evening'),
       '{English,French}', null, null,
       'Professional nanny and former preschool teacher. Reliable for regular after-school care.', false, true, true, true),
  (10, 'Aisha Rahman',     'allston',       23,  2, '{toddler,preschool}', pg_temp.slots('sat,sun', 'morning,midday,after_school'),
       '{English,Bengali}', 'Muslim', 'Halal',
       'BU pre-med student available weekends. I love science experiments and story time.', true, false, false, false),
  (11, 'Lucía Martínez',   'east_boston',   22,  5, '{infant,toddler,preschool}', pg_temp.slots('mon,tue,wed,thu,fri', 'midday,after_school'),
       '{Spanish,English}', null, null,
       'Bilingual sitter who helped raise four younger siblings. Happy to speak Spanish with your kids.', false, true, false, false),
  (12, 'Rachel Kim',       'south_end',     28,  6, '{preschool,school_age}', pg_temp.slots('mon,tue,wed,thu,fri', 'after_school'),
       '{English,Korean}', null, null,
       'Elementary school aide by day, after-school sitter by afternoon. Homework and snacks covered.', false, false, true, false),
  (13, 'Thandiwe Mokoena', 'mission_hill',  24,  3, '{toddler,preschool,school_age}', pg_temp.slots('mon,tue,wed,thu', 'after_school'),
       '{English,Zulu}', null, null,
       'Northeastern co-op student. Outdoor play, music, and lots of patience.', true, false, false, true),
  (14, 'Megan Sullivan',   'west_roxbury',  35, 15, '{infant,toddler,preschool,school_age}', pg_temp.slots('mon,tue,wed,thu,fri', 'morning,midday,after_school'),
       '{English}', null, null,
       'Career nanny with 15 years of experience and glowing references. Car available for pickups.', false, true, true, true),
  (15, 'Nadia Haddad',     'medford',       21,  1, '{school_age}', pg_temp.slots('tue,thu', 'after_school') || pg_temp.slots('sat', 'morning,midday'),
       '{English,Arabic}', null, null,
       'Tufts sophomore who tutors math. Great for school-age kids who need homework help.', true, false, false, false);

drop table if exists pg_temp.seed_families;
create temp table seed_families (
  n int, parent_name text, family_name text, hood text, rate int, kids_ages int[], avail text[],
  pets text, house_rules text, special_needs text, bio text, work boolean, phone boolean
);

insert into seed_families values
  (101, 'Anika Patel',      'The Patel family',      'cambridge',     25, '{3,6}',   pg_temp.slots('mon,tue,wed,thu,fri', 'after_school'),
        null, 'Shoes off inside. Limited screen time on weekdays.', null,
        'Two doctors at MGH with a busy schedule. Looking for a regular after-school sitter.', true, true),
  (102, 'Linh Nguyen',      'The Nguyen family',     'dorchester',    22, '{4}',     pg_temp.slots('mon,wed,fri', 'after_school'),
        null, 'Snacks from the pantry are fine. Outside play when the weather is nice.', null,
        'Single mom working in healthcare. My son loves dinosaurs and Lego.', false, false),
  (103, 'Mark Thompson',    'The Thompson family',   'back_bay',      30, '{2,5}',   pg_temp.slots('mon,tue,wed,thu,fri', 'midday,after_school'),
        'Friendly golden retriever', 'No sweets before dinner. Nap at 1pm for the little one.', null,
        'Both parents are attorneys. We need reliable midday and after-school help.', true, true),
  (104, 'Sarah Cohen',      'The Cohen family',      'brookline',     28, '{6,7}',   pg_temp.slots('mon,tue,wed,thu,fri', 'after_school'),
        null, 'Kosher kitchen, please bring only kosher snacks. Homework before play.', null,
        'Two school-age kids who need pickups, homework help, and someone fun.', false, true),
  (105, 'Chidi Okafor',     'The Okafor family',     'roxbury',       24, '{3}',     pg_temp.slots('tue,thu', 'after_school') || pg_temp.slots('sat', 'evening'),
        null, 'Bedtime is 7:30pm on Saturdays.', null,
        'Dad working in tech. Our daughter is chatty and loves to paint.', false, false),
  (106, 'Elena Garcia',     'The Garcia family',     'jamaica_plain', 23, '{2,4,7}', pg_temp.slots('mon,tue,wed,thu,fri', 'after_school'),
        'One cat', 'Spanish-speaking sitter is a plus. No phones during play time.', null,
        'Three kids, lots of energy. Looking for someone patient and organized.', false, true),
  (107, 'Kevin Walsh',      'The Walsh family',      'south_boston',  26, '{5}',     pg_temp.slots('mon,tue,wed,thu,fri', 'after_school') || pg_temp.slots('fri', 'evening'),
        null, 'Helmet on for scooter rides.', null,
        'Our son just started kindergarten. We need after-school care and the occasional Friday night.', true, false),
  (108, 'Jenny Lee',        'The Lee family',        'newton',        27, '{1,4}',   pg_temp.slots('mon,tue,wed,thu,fri', 'morning,midday'),
        null, 'Follow the baby''s nap schedule on the fridge.', null,
        'A baby and a preschooler. Infant experience is a must.', false, true),
  (109, 'Ana Silva',        'The Silva family',      'somerville',    22, '{3,6}',   pg_temp.slots('mon,tue,wed,thu', 'after_school'),
        'Small dog', 'Portuguese-speaking sitter welcome.', null,
        'Working parents looking for a consistent sitter four days a week.', false, false),
  (110, 'Tasha Johnson',    'The Johnson family',    'mattapan',      21, '{2}',     pg_temp.slots('mon,tue,wed,thu,fri', 'morning'),
        null, 'Healthy snacks only.', null,
        'Nurse working day shifts. My toddler loves music and dancing.', false, false),
  (111, 'Dan Murphy-Shah',  'The Murphy-Shah family','south_end',     30, '{4,7}',   pg_temp.slots('mon,tue,wed,thu,fri', 'after_school'),
        null, 'Absolutely no peanuts in the house.', 'Our 7-year-old has a peanut allergy and carries an EpiPen. We''ll show you how to use it.',
        'Two-lawyer household. Looking for a long-term after-school sitter.', true, true),
  (112, 'Yusuf Ahmed',      'The Ahmed family',      'allston',       24, '{5,7}',   pg_temp.slots('mon,tue,wed,thu,fri', 'after_school'),
        null, 'Halal food only, please.', null,
        'Grad student family. Our kids love soccer and board games.', false, false),
  (113, 'Marco Rossi',      'The Rossi family',      'north_end',     26, '{3}',     pg_temp.slots('mon,tue,wed,thu,fri', 'after_school') || pg_temp.slots('sat', 'evening'),
        null, 'Playground trips welcome. Back by 6 for dinner.', null,
        'Restaurant owners. We need after-school help and Saturday nights.', false, true),
  (114, 'Lauren Brown',     'The Brown family',      'west_roxbury',  25, '{2,6}',   pg_temp.slots('mon,tue,wed,thu,fri', 'midday,after_school'),
        'Large but gentle dog', 'Dog stays in the yard during meals.', null,
        'Physician mom. Need midday care for our 2-year-old and pickup for our 6-year-old.', false, true),
  (115, 'Josh Kaplan',      'The Kaplan family',     'charlestown',   28, '{4,6}',   pg_temp.slots('mon,wed,fri', 'after_school,evening'),
        null, 'Consistent routines help a lot. Visual schedule is on the fridge.', 'Our 6-year-old has ADHD and does best with clear structure and transitions.',
        'Two working parents in finance. Looking for someone patient and consistent.', true, false);

-- Accounts. The sign-up trigger creates each public.profiles row from the metadata.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, phone_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select '00000000-0000-0000-0000-000000000000'::uuid,
       ('5eed0000-0000-4000-8000-' || lpad(s.n::text, 12, '0'))::uuid,
       'authenticated', 'authenticated',
       'seed-sitter-' || lpad(s.n::text, 2, '0') || '@example.com', '',
       now(), case when s.phone then now() end,
       '{"provider": "email", "providers": ["email"], "seed": true}'::jsonb,
       jsonb_build_object('role', 'sitter', 'full_name', s.full_name),
       now() - make_interval(hours => s.n), now(), '', '', '', ''
  from seed_sitters s
union all
select '00000000-0000-0000-0000-000000000000'::uuid,
       ('5eed0000-0000-4000-8000-' || lpad(f.n::text, 12, '0'))::uuid,
       'authenticated', 'authenticated',
       'seed-family-' || lpad((f.n - 100)::text, 2, '0') || '@example.com', '',
       now(), case when f.phone then now() end,
       '{"provider": "email", "providers": ["email"], "seed": true}'::jsonb,
       jsonb_build_object('role', 'family', 'full_name', f.parent_name),
       now() - make_interval(hours => f.n - 100), now(), '', '', '', ''
  from seed_families f;

-- Sitter profiles
update public.profiles p
   set neighborhood_id = s.hood, hourly_rate = s.rate, availability = s.avail, bio = s.bio,
       edu_verified_at = case when s.edu then now() end
  from seed_sitters s
 where p.id = ('5eed0000-0000-4000-8000-' || lpad(s.n::text, 12, '0'))::uuid;

insert into public.sitter_profiles (user_id, experience_years, age_groups, languages, faith, dietary_practices)
select ('5eed0000-0000-4000-8000-' || lpad(s.n::text, 12, '0'))::uuid, s.years, s.age_groups, s.languages, s.faith, s.diet
  from seed_sitters s;

-- Two unconfirmed references for sitters with 3+ years of experience.
insert into public.sitter_references (sitter_id, name, email)
select ('5eed0000-0000-4000-8000-' || lpad(s.n::text, 12, '0'))::uuid,
       r.name, 'seed-ref-' || s.n || '-' || r.i || '@example.com'
  from seed_sitters s
 cross join (values (1, 'Former employer'), (2, 'Family friend')) as r(i, name)
 where s.years >= 3;

insert into public.certifications (user_id, kind, file_path, status, reviewed_at)
select ('5eed0000-0000-4000-8000-' || lpad(s.n::text, 12, '0'))::uuid, c.kind::public.certification_kind,
       'seed/no-file', 'approved', now()
  from seed_sitters s
 cross join (values ('cpr'), ('first_aid')) as c(kind)
 where (c.kind = 'cpr' and s.cpr) or (c.kind = 'first_aid' and s.first_aid);

-- Family profiles
update public.profiles p
   set neighborhood_id = f.hood, hourly_rate = f.rate, availability = f.avail, bio = f.bio,
       work_email_verified_at = case when f.work then now() end
  from seed_families f
 where p.id = ('5eed0000-0000-4000-8000-' || lpad(f.n::text, 12, '0'))::uuid;

-- Sitter photos: a placeholder path (no real file). Two steps, because a new photo clears its approval.
update public.profiles
   set photo_path = id::text || '/seed-placeholder.jpg'
 where role = 'sitter' and id::text like '5eed%';
-- Approved by an admin, except Nadia (sitter 15), whose photo is waiting for review.
update public.profiles
   set photo_reviewed_at = now()
 where role = 'sitter' and id::text like '5eed%'
   and id <> '5eed0000-0000-4000-8000-000000000015'::uuid;

-- Video ID checks (normally set by an admin after a video call).
-- Sitters: Fatima and Sofia (not students, no phone check), Megan. Families: Nguyen, Johnson.
-- Rachel keeps only a CPR badge, which does not unlock messaging.
update public.profiles
   set video_id_verified_at = now()
 where id in (select ('5eed0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
                from unnest(array[5, 7, 14, 102, 110]) as n);

insert into public.family_profiles (user_id, family_name, kids_ages, pets, house_rules, special_needs)
select ('5eed0000-0000-4000-8000-' || lpad(f.n::text, 12, '0'))::uuid, f.family_name, f.kids_ages, f.pets, f.house_rules, f.special_needs
  from seed_families f;

-- Fictional addresses. These must never appear anywhere in the app.
insert into public.family_addresses (user_id, street_address)
select ('5eed0000-0000-4000-8000-' || lpad(f.n::text, 12, '0'))::uuid, f.n || ' Seed Test Street (fictional)'
  from seed_families f;

-- Sample reviews (normally only possible after both sides confirm they met up).
insert into public.reviews (reviewer_id, reviewee_id, rating, comment)
select ('5eed0000-0000-4000-8000-' || lpad(r.reviewer::text, 12, '0'))::uuid,
       ('5eed0000-0000-4000-8000-' || lpad(r.reviewee::text, 12, '0'))::uuid, r.rating, r.comment
  from (values
    (101, 1,  5, 'Maya was wonderful with our two. Homework done and happy kids every time.'),
    (104, 1,  5, 'Reliable and kind. Our kids ask for her every week.'),
    (108, 4,  5, 'Fantastic with our baby and followed the nap schedule perfectly.'),
    (106, 5,  5, 'Calm and organized, even with three kids at once.'),
    (102, 5,  4, 'Great with bedtime routines. Would book again.'),
    (103, 9,  4, 'Very professional and always on time.'),
    (114, 14, 5, 'Experienced and caring. Highly recommend.'),
    (1,   101, 5, 'Warm, organized family with clear instructions.'),
    (5,   106, 4, 'Lovely kids with lots of energy!')
  ) as r(reviewer, reviewee, rating, comment);

-- Matching test helper: a few seed profiles "like back" anyone who likes them,
-- so you can see a match right away. Sitters: Maya, Priya, Fatima, Rachel.
-- Families: Patel, Nguyen, Cohen, Garcia. seed_cleanup.sql removes this trigger.
update auth.users
   set raw_app_meta_data = raw_app_meta_data || '{"likes_back": true}'::jsonb
 where id in (select ('5eed0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
                from unnest(array[1, 2, 5, 12, 101, 102, 104, 106]) as n);

create or replace function public.seed_like_back()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.liked and exists (select 1 from auth.users u
                            where u.id = new.target_id and u.raw_app_meta_data ->> 'likes_back' = 'true') then
    insert into public.swipes (swiper_id, target_id, liked)
    values (new.target_id, new.swiper_id, true)
    on conflict (swiper_id, target_id) do nothing;
  end if;
  return null;
end;
$$;
revoke execute on function public.seed_like_back() from public, anon, authenticated;

drop trigger if exists seed_like_back on public.swipes;
create trigger seed_like_back after insert or update of liked on public.swipes
  for each row execute function public.seed_like_back();

select
  (select count(*) from public.profiles where role = 'sitter' and id::text like '5eed%') as seeded_sitters,
  (select count(*) from public.profiles where role = 'family' and id::text like '5eed%') as seeded_families;
