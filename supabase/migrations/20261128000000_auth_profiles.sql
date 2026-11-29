-- Step 1: accounts, roles, and verification status.
--
-- Privacy rule: email and phone numbers live only in auth.users, which no
-- client can read for another user. public.profiles stores *whether* each
-- check passed (timestamps), never the contact details themselves.

create type public.user_role as enum ('family', 'sitter');

create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  role              public.user_role not null,
  full_name         text not null check (char_length(trim(full_name)) between 1 and 100),
  email_verified_at timestamptz,
  phone_verified_at timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- For now a user can only see their own profile. Step 2 adds a public view
-- with the swipe-card fields that other users may see.
create policy "Users can read their own profile"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Clients may only edit their name. Role and verification columns are set
-- by the triggers below and cannot be self-granted.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;

create function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Create the profile when someone signs up. The app passes role and
-- full_name as sign-up metadata; a missing or invalid role rejects sign-up.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_role text := new.raw_user_meta_data ->> 'role';
  requested_name text := trim(coalesce(new.raw_user_meta_data ->> 'full_name', ''));
begin
  if requested_role is null or requested_role not in ('family', 'sitter') then
    raise exception 'Sign-up must choose a role: family or sitter';
  end if;
  if requested_name = '' then
    raise exception 'Sign-up must include a name';
  end if;

  insert into public.profiles (id, role, full_name, email_verified_at, phone_verified_at)
  values (
    new.id,
    requested_role::public.user_role,
    left(requested_name, 100),
    new.email_confirmed_at,
    new.phone_confirmed_at
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Mirror Supabase Auth's confirmation timestamps onto the profile whenever
-- a user confirms their email or phone.
create function public.sync_verification_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
     set email_verified_at = new.email_confirmed_at,
         phone_verified_at = new.phone_confirmed_at
   where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_verification_changed
  after update of email_confirmed_at, phone_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is distinct from new.email_confirmed_at
     or old.phone_confirmed_at is distinct from new.phone_confirmed_at)
  execute function public.sync_verification_status();

-- Messaging gate (used by the chat tables in step 4). Email is required just
-- to have an account, so it doesn't count; a user needs at least one trust
-- check beyond it. Today that's phone; later steps add .edu email,
-- references, certifications, work email, and address.
create function public.can_message(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = user_id
       and p.phone_verified_at is not null
  );
$$;

revoke execute on function public.can_message(uuid) from public, anon;
grant execute on function public.can_message(uuid) to authenticated;
