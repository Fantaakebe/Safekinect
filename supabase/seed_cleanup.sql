-- Removes every seed account and everything attached to it (profiles,
-- references, certifications, addresses, swipes, matches) via ON DELETE CASCADE,
-- plus the seed-only "like back" trigger.
drop trigger if exists seed_like_back on public.swipes;
drop function if exists public.seed_like_back();
delete from auth.users where raw_app_meta_data ->> 'seed' = 'true';
