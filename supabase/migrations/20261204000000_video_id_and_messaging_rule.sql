-- Video ID check for everyone, and one messaging rule for both sides.
--
-- Messaging rule: confirmed email PLUS at least one stronger check.
--   Families: phone, OR work email, OR video ID check.
--   Sitters:  phone, OR .edu email, OR video ID check.
--   CPR and first aid stay as badges but do NOT unlock messaging.
--   Everyone also needs a verified phone once app_settings.phone_verification_enabled is on.
--
-- Video ID check: an admin compares the person's face, on a short live video call, with their
-- government photo ID and their profile photo. Only the date it was done is stored here, never
-- a copy of the ID or the call. Only an admin can set it (SQL Editor, see README):
--   update public.profiles set video_id_verified_at = now()
--    where id = (select id from auth.users where email = 'person@example.com');

alter table public.profiles add column video_id_verified_at timestamptz;
-- Users can only update full_name (granted in the first migration), so nobody can set this themselves.

-- ─── Badges: add "video_id" (display order: email, phone, edu, work email, video ID, CPR, first aid) ──

create or replace function public.badges_for(p_user uuid)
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
    case when p.video_id_verified_at is not null then 'video_id' end,
    case when exists (select 1 from public.certifications c
                       where c.user_id = p.id and c.kind = 'cpr' and c.status = 'approved') then 'cpr' end,
    case when exists (select 1 from public.certifications c
                       where c.user_id = p.id and c.kind = 'first_aid' and c.status = 'approved') then 'first_aid' end
  ], null)
  from public.profiles p
  where p.id = p_user;
$$;

-- ─── Messaging rule ─────────────────────────────────────────────────────────

create or replace function public.can_message(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.email_verified_at is not null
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

-- ─── Own account: include the video ID check ───────────────────────────────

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

-- ─── Sending: explain exactly what's missing ───────────────────────────────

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
  phone_on  boolean := (select phone_verification_enabled from public.app_settings);
begin
  select * into match_row from public.matches where id = p_match and p_sender in (family_id, sitter_id);
  if match_row.id is null then
    raise exception 'This match no longer exists.' using errcode = 'SK400';
  end if;

  select * into sender from public.profiles where id = p_sender;
  if not public.can_message(p_sender) then
    if sender.email_verified_at is null then
      raise exception 'Confirm your email address to send messages.' using errcode = 'SK400';
    end if;
    if phone_on and sender.phone_verified_at is null then
      raise exception 'Verify your phone number to send messages. You’ll find it under My profile → Safety checks.'
        using errcode = 'SK400';
    end if;
    -- Phone checks are off here (a verified phone would already pass), so offer the other options.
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

  return jsonb_build_object(
    'recipient_id', case when match_row.family_id = p_sender then match_row.sitter_id else match_row.family_id end
  );
end;
$$;
