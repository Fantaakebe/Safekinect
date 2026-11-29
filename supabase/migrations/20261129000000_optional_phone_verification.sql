-- Phone verification is optional until an SMS provider (e.g. Twilio) is set up.
--
-- To require phone verification later, run in the SQL Editor:
--   update public.app_settings set phone_verification_enabled = true;
-- The app hides or shows the phone step and the messaging gate follows automatically.

create table public.app_settings (
  -- Single-row table: the primary key can only ever be true.
  id                          boolean primary key default true check (id),
  phone_verification_enabled  boolean not null default false
);

insert into public.app_settings default values;

alter table public.app_settings enable row level security;

create policy "Signed-in users can read app settings"
  on public.app_settings for select
  to authenticated
  using (true);

revoke insert, update, delete on public.app_settings from anon, authenticated;
grant select on public.app_settings to authenticated;

-- Messaging gate: a confirmed email, plus a verified phone once phone
-- verification is turned on. Later steps add more checks.
create or replace function public.can_message(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.profiles p
     cross join public.app_settings s
     where p.id = user_id
       and p.email_verified_at is not null
       and (not s.phone_verification_enabled or p.phone_verified_at is not null)
  );
$$;
