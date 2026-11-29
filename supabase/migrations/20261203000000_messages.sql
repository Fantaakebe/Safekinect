-- Step 4: chat between matched families and sitters, with scam-message checks.
--
-- How a message flows
--   app → backend POST /matches/{id}/messages → message_send_check() → scam check → post_message()
--   The backend runs the scam check BEFORE anything is stored or delivered, so clients
--   can never write messages directly.
--
-- Privacy model
--   * Only the two people in a match can read its messages (row-level security).
--   * Blocked messages are never shown to anyone; they're kept for safety review (step 5).
--   * Why a message was flagged (message_flags) is never readable by clients.
--   * Messages outlive an unmatch (match_id becomes null) so reports can still be reviewed,
--     but nobody can read them in the app anymore.

create type public.message_status as enum ('delivered', 'flagged', 'blocked');

create table public.messages (
  id            uuid primary key default gen_random_uuid(),
  match_id      uuid references public.matches (id) on delete set null,
  sender_id     uuid not null references public.profiles (id) on delete cascade,
  recipient_id  uuid not null references public.profiles (id) on delete cascade,
  body          text not null check (char_length(body) between 1 and 2000),
  -- delivered: normal · flagged: delivered with a safety notice for the recipient · blocked: never delivered
  status        public.message_status not null default 'delivered',
  -- Safety tip shown to the recipient of a flagged message. Generic on purpose.
  notice        text check (notice is null or char_length(notice) <= 500),
  created_at    timestamptz not null default now()
);
create index messages_by_match on public.messages (match_id, created_at);
create index messages_by_sender on public.messages (sender_id, created_at desc);

-- Internal: why a message was flagged or blocked. For admin review only (step 5).
create table public.message_flags (
  message_id  uuid primary key references public.messages (id) on delete cascade,
  reasons     text[] not null,
  source      text not null check (source in ('rules', 'ai', 'rules+ai')),
  created_at  timestamptz not null default now()
);

alter table public.messages      enable row level security;
alter table public.message_flags enable row level security;
revoke all on public.messages, public.message_flags from anon, authenticated;
grant select on public.messages to authenticated;
-- message_flags: no grants and no policies, so clients can't touch it.

create policy "Match members read their conversation"
  on public.messages for select to authenticated
  using (
    status <> 'blocked'
    and (select auth.uid()) in (sender_id, recipient_id)
    and exists (select 1 from public.matches m
                 where m.id = match_id and (select auth.uid()) in (m.family_id, m.sitter_id))
  );

-- Live updates in the app (Supabase Realtime respects the policy above).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- ─── Sending (backend only) ─────────────────────────────────────────────────

-- Checks that p_sender may send into p_match right now. Returns {"recipient_id": ...}.
-- Raises a friendly SK400 error otherwise.
create function public.message_send_check(p_sender uuid, p_match uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  match_row public.matches;
  sender    public.profiles;
begin
  select * into match_row from public.matches where id = p_match and p_sender in (family_id, sitter_id);
  if match_row.id is null then
    raise exception 'This match no longer exists.' using errcode = 'SK400';
  end if;

  select * into sender from public.profiles where id = p_sender;
  if not public.can_message(p_sender) then
    raise exception '%', case
      when (select phone_verification_enabled from public.app_settings) and sender.phone_verified_at is null
        then 'Verify your phone number to send messages. You’ll find it under My profile → Safety checks.'
      when sender.role = 'family'
        then 'To message sitters, verify your work email or phone number under My profile → Safety checks.'
      else 'Pass at least one safety check to send messages. You’ll find them under My profile → Safety checks.'
    end using errcode = 'SK400';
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

-- Stores a message after the backend's scam check. Re-checks everything, so it's safe on its own.
-- Returns the stored message (without internal flag details).
create function public.post_message(
  p_sender  uuid,
  p_match   uuid,
  p_body    text,
  p_status  text,
  p_notice  text,
  p_reasons text[],
  p_source  text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  recipient uuid;
  body      text := trim(coalesce(p_body, ''));
  msg       public.messages;
begin
  recipient := (public.message_send_check(p_sender, p_match) ->> 'recipient_id')::uuid;
  if char_length(body) = 0 then
    raise exception 'Please type a message.' using errcode = 'SK400';
  end if;
  if char_length(body) > 2000 then
    raise exception 'Please keep messages under 2,000 characters.' using errcode = 'SK400';
  end if;
  if p_status not in ('delivered', 'flagged', 'blocked') then
    raise exception 'invalid status %', p_status;
  end if;

  insert into public.messages (match_id, sender_id, recipient_id, body, status, notice)
  values (p_match, p_sender, recipient, body, p_status::public.message_status,
          case when p_status = 'flagged' then p_notice end)
  returning * into msg;

  if p_status <> 'delivered' then
    insert into public.message_flags (message_id, reasons, source)
    values (msg.id, coalesce(p_reasons, '{}'), coalesce(p_source, 'rules'));
  end if;

  return jsonb_build_object(
    'id', msg.id, 'match_id', msg.match_id, 'sender_id', msg.sender_id, 'recipient_id', msg.recipient_id,
    'body', msg.body, 'status', msg.status, 'notice', msg.notice, 'created_at', msg.created_at
  );
end;
$$;

-- ─── Matches list: add the latest message ───────────────────────────────────

create or replace function public.get_my_matches()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'match_id',   m.id,
           'matched_at', m.created_at,
           'card',       public.build_card(case when m.family_id = (select auth.uid()) then m.sitter_id else m.family_id end),
           'last_message', (
             select jsonb_build_object('body', msg.body, 'from_me', msg.sender_id = (select auth.uid()),
                                       'created_at', msg.created_at)
               from public.messages msg
              where msg.match_id = m.id and msg.status <> 'blocked'
              order by msg.created_at desc
              limit 1))
    from public.matches m
   where (select auth.uid()) in (m.family_id, m.sitter_id)
   -- Conversations with recent messages first, then new matches.
   order by greatest(m.created_at,
                     coalesce((select max(msg.created_at) from public.messages msg
                                where msg.match_id = m.id and msg.status <> 'blocked'), m.created_at)) desc;
$$;

-- ─── Function permissions ───────────────────────────────────────────────────

revoke execute on function public.message_send_check(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.post_message(uuid, uuid, text, text, text, text[], text) from public, anon, authenticated;
grant execute on function public.message_send_check(uuid, uuid) to service_role;
grant execute on function public.post_message(uuid, uuid, text, text, text, text[], text) to service_role;
