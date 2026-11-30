-- Brings already-loaded seed data up to date with photo approval
-- (migration 20261207000000_photo_approval_and_past_reviews.sql). Run it in the SQL Editor if seed sitters
-- are missing from Discover or Nadia's photo isn't in Admin → Profile photos. Safe to run more than once,
-- and it only touches seed accounts.
--
-- Afterwards: sitters 1-14 have an approved placeholder photo (the app shows initials), and Nadia (sitter 15)
-- has a photo waiting for review again, even if you approved or rejected it before.

-- Seed sitters without a photo get a placeholder path. A new photo clears any earlier approval or rejection.
update public.profiles p
   set photo_path = p.id::text || '/seed-placeholder.jpg'
  from auth.users u
 where u.id = p.id and u.raw_app_meta_data ->> 'seed' = 'true'
   and p.role = 'sitter' and p.photo_path is null;

-- Sitters 1-14: approved.
update public.profiles p
   set photo_reviewed_at = coalesce(p.photo_reviewed_at, now()), photo_rejected_at = null
  from auth.users u
 where u.id = p.id and u.raw_app_meta_data ->> 'seed' = 'true'
   and p.role = 'sitter' and p.id <> '5eed0000-0000-4000-8000-000000000015'::uuid;

-- Nadia: waiting for review.
update public.profiles
   set photo_reviewed_at = null, photo_rejected_at = null
 where id = '5eed0000-0000-4000-8000-000000000015'::uuid;

-- Check: 14 approved, 1 waiting for review.
select case when p.photo_reviewed_at is not null then 'approved' else 'waiting for review' end as photo,
       count(*) as seed_sitters,
       string_agg(split_part(p.full_name, ' ', 1), ', ') filter (where p.photo_reviewed_at is null) as waiting
  from public.profiles p
  join auth.users u on u.id = p.id
 where u.raw_app_meta_data ->> 'seed' = 'true' and p.role = 'sitter' and p.photo_path is not null
 group by 1
 order by 1;
