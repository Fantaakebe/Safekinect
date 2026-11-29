-- Removes every seed account and everything attached to it (profiles,
-- references, certifications, addresses) via ON DELETE CASCADE.
delete from auth.users where raw_app_meta_data ->> 'seed' = 'true';
