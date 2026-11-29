# SafeKinect

A swipe-based app that matches families with verified babysitters. See [CLAUDE.md](CLAUDE.md) for the product overview.

```
mobile/     React Native + Expo app (Expo Router, TypeScript)
backend/    Python FastAPI service (.edu / work email checks, sending chat messages + scam check)
supabase/   Database migrations, seed data, and SQL checks (Postgres + row-level security)
```

## Status

- [x] **Step 1: Sign-up, login, email + phone verification**
- [x] **Step 2: Sitter and family profiles** (setup flow, edit, badges, seed data)
- [x] **Step 3: Swipe deck with filters and matching** (ranked deck, filters, matches tab, unmatch)
- [x] **Step 4: Chat with scam-message flagging** (live chat, rules + optional AI check, rate limits)
- [ ] Step 5: Report, block, admin review
- [ ] Step 6: "Did you meet up?" prompt and reviews

## One-time Supabase setup

1. Create a free project at [supabase.com](https://supabase.com).
2. **Database:** open *SQL Editor* and run each file in `supabase/migrations/` in order (oldest first).
3. **Test data (optional):** run `supabase/seed.sql` to add 15 sitters and 15 families.
   Remove them any time with `supabase/seed_cleanup.sql`. A few seed profiles automatically like anyone who likes
   them, so you can see a match right away: sitters **Maya, Priya, Fatima, Rachel** and the **Patel, Nguyen, Cohen,
   Garcia** families.
4. **Email confirmation:** *Authentication → Sign In / Providers → Email*: keep it enabled with **Confirm email** on.
   The default "Confirm your signup" email works as-is; no template changes needed.
5. **Redirect URLs:** *Authentication → URL Configuration*:
   - **Site URL:** `safekinect://auth/callback`
   - **Redirect URLs:** add both `exp://**` (Expo Go during development) and `safekinect://**` (development and
     store builds).
6. **Phone verification is off** during development. When an SMS provider is ready: enable
   *Authentication → Sign In / Providers → Phone*, connect Twilio, then run
   `update public.app_settings set phone_verification_enabled = true;` in the SQL Editor.
7. Before real users: Supabase's built-in email sender only sends a few emails an hour. Set up custom SMTP under
   *Authentication → Emails → SMTP settings* (Resend and Postmark both have free tiers).

### Confirmation links during development

Open the confirmation email **on the phone running the app** so the link reopens SafeKinect and signs you in.
If you open it on your computer instead, the browser shows an error page, but your email is still confirmed:
go back to the app and sign in with your password.

## Run the mobile app

```bash
cd mobile
cp .env.example .env          # fill in your project URL and anon/publishable key
npm install
npx expo start                # scan the QR code with Expo Go
npm run typecheck && npm run lint
```

In development the app finds the backend automatically at port 8000 on the computer running Expo. To point it
somewhere else, set `EXPO_PUBLIC_API_URL` in `mobile/.env`.

## Run the backend

Needed for **sending chat messages** (every message is scam-checked here first) and for the .edu and work email
checks. Everything else in the app talks to Supabase directly.

```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cp .env.example .env          # URL, anon key, and the service_role / secret key
.venv/bin/uvicorn app.main:app --reload --host 0.0.0.0   # 0.0.0.0 so your phone can reach it
.venv/bin/pytest                                          # API tests
.venv/bin/python ../supabase/tests/check_sql.py           # database tests on a throwaway local Postgres
```

Until `SMTP_HOST` is set in `backend/.env`, .edu and work email codes are **printed in the backend terminal**
instead of being emailed.

### Scam check on chat messages

Every message is checked before it's stored or delivered:

- **Blocked** (never delivered): asks for or includes a Social Security number, bank login or card number.
- **Flagged** (delivered, the recipient sees a safety tip): fake checks and "send back the difference", upfront
  fees, gift cards or crypto, "I'm overseas and can't meet", moving to WhatsApp/Telegram, asking for a texted code,
  shortened links.
- **Delivered**: everything else, including normal talk about rates, Venmo after a job, addresses and phone numbers.

Built-in rules always run. For an extra AI layer, set `ANTHROPIC_API_KEY` in `backend/.env`; Claude
(`claude-haiku-5-5` by default to keep costs low; set `SCAM_CHECK_MODEL=claude-opus-5-5` for a stronger check) then also reviews each message. **Only the message
text is sent to Anthropic**, never names, emails or ids. If the AI layer is slow or unavailable, the rules result
stands and chat keeps working.

### Live chat updates

New messages appear without reopening the chat through Supabase Realtime, which needs the `messages` table in the
`supabase_realtime` publication (the step 4 migration adds it). To check, run in the SQL Editor:

```sql
select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'messages';
```

One row means it's set up. No rows: run `alter publication supabase_realtime add table public.messages;`.
If live updates can't connect, the chat screen checks for new messages every 10 seconds instead, and again whenever
the app comes back to the foreground.

## Admin tasks (until the admin screen in step 5)

Run these in the Supabase SQL Editor.

```sql
-- See certificates waiting for review (open the file under Storage → certifications → <user id>/)
select c.id, p.full_name, c.kind, c.file_path, c.uploaded_at
  from certifications c join profiles p on p.id = c.user_id
 where c.status = 'pending' order by c.uploaded_at;

-- Approve (adds the CPR / First aid badge) or reject one
update certifications set status = 'approved', reviewed_at = now() where id = '<certification id>';
update certifications set status = 'rejected', reviewed_at = now() where id = '<certification id>';
```

```sql
-- Video ID check (families and sitters): after a short live video call where you compared the person's face with
-- their government photo ID and profile photo. Store nothing else: no copy of the ID, no recording.
update profiles set video_id_verified_at = now()
 where id = (select id from auth.users where email = 'person@example.com');

-- Undo it (e.g. if it was set by mistake)
update profiles set video_id_verified_at = null
 where id = (select id from auth.users where email = 'person@example.com');
```

```sql
-- Flagged and blocked chat messages, newest first (why they were flagged is in message_flags)
select m.created_at, m.status, f.reasons, f.source, m.body, m.sender_id
  from messages m join message_flags f on f.message_id = m.id
 order by m.created_at desc limit 50;
```

## How privacy is enforced

- Email addresses and phone numbers stay in Supabase Auth's private `auth.users` table. `public.profiles` stores
  only *whether* each check passed.
- Every table is readable only by its owner. Other people's profiles are only ever read through the database
  function `build_card()`, which returns public card fields. It never includes street addresses, emails, phone
  numbers, or reference contact details.
- Family street addresses live in their own owner-only table, `family_addresses`.
- All profile writes go through `save_my_profile()`, which validates input. Badges (email, phone, .edu, work email,
  video ID, CPR, first aid) are set only by the database, the backend, or an admin, so nobody can mark themselves verified.
- Photos and certificates are in private storage buckets. Photos are shown through signed links that expire after
  an hour, and certificate files are visible only to their owner.
- Swipes are never readable by any client, so nobody can see who passed on them or who liked them before matching.
  Likes and matches are written only by `record_swipe()`, which checks both profiles.
- Matches are visible only to the two people in them. Unmatching is permanent: neither side sees the other again.
- The deck ranks by fit (`fit_score()`): the share of needed times the sitter is free for **multiplies** a score
  built from distance, rate, kids' ages, and checks passed. Someone free for 2 of 7 needed times can never score
  above 29%. Distances use neighborhood centers only, never addresses.
- Chat messages are readable only by the two people in the match. Clients can't write messages directly: the backend
  checks the messaging rule, the rate limit (20 a minute, 300 a day) and the scam check first. Blocked messages are
  never shown to anyone, and why a message was flagged is never readable in the app. After an unmatch, nobody can
  read the conversation, but it's kept for safety review.
- `public.can_message(user_id)` is the messaging gate: a confirmed email **plus** at least one stronger check.
  A confirmed free email alone is too easy to fake.
  - **Families:** verified phone, **or** work email, **or** video ID check.
  - **Sitters:** verified phone, **or** .edu email, **or** video ID check.
  - **Everyone:** a verified phone as well, once `app_settings.phone_verification_enabled` is turned on.
  - CPR and first aid are badges on the profile but do **not** unlock messaging.

  Until phone verification is on, families need a work email or video ID, and sitters need a .edu email or video
  ID, to message. Everyone can still browse and match.
