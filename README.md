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
- [x] **Step 5: Report, block, admin review** (report/block, account holds, in-app Admin tab)
- [x] **Step 6: "Did you meet up?" prompt and reviews** (both confirm, then 1–5 stars + checked comments)

## One-time Supabase setup

1. Create a free project at [supabase.com](https://supabase.com).
2. **Database:** open *SQL Editor* and run each file in `supabase/migrations/` in order (oldest first).
3. **Test data (optional):** run `supabase/seed.sql` to add 15 sitters and 15 families.
   Remove them any time with `supabase/seed_cleanup.sql`. Seed sitters have approved placeholder photos (the app
   shows initials), except **Nadia**, whose photo is waiting for review so you can try approving it in the Admin tab.
   If you loaded the seed before photo approval was added (seed sitters missing from Discover, or Nadia not in
   *Admin → Profile photos*), run `supabase/seed_photos.sql` once. It's safe to rerun, and it resets Nadia's photo
   to waiting for review. A few seed profiles automatically like anyone who likes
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

## Admin

### Make yourself an admin (once)

Sign up in the app with the account you'll use as admin, then run in the SQL Editor:

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'you@example.com';
```

Reload the app: it opens on the **Admin** tab (only for admins; the database checks again on every action).

Admin accounts are staff, not families or sitters. They have only the **Admin** and **My profile** tabs, and they
never appear in anyone's Discover, Matches or profile views. They also can't swipe, message or leave reviews,
and the database enforces this too. Use a separate account for admin work, not one you also use as a family or
sitter. Any existing matches with that account disappear from the other person's Matches list.

The Admin tab lists everything waiting for review, oldest first:

- **Reports**: who was reported, by whom, why, and the reported message or review. Mark resolved or dismiss, or put
  the account on hold.
- **Flagged and blocked messages**: mark reviewed, or put the sender on hold.
- **Certificates**: open the file, then approve (adds the CPR / First aid badge) or reject.
- **Profile photos**: sitters need a clear, recent photo of their face; families must not show children's faces.
  Rejecting removes the photo and asks them for a new one. **Sitters don't appear in Discover until you approve
  their photo** (they're told this on My profile). Families appear without one, but any family photo is hidden from
  others until approved. A new photo always needs a new approval.
- **Video ID requests**: email them to schedule a short call, compare their face with their government photo ID
  and profile photo, then mark verified or decline. Don't keep a copy of the ID or record the call.
- **Reviews waiting for approval** (comments the scam check flagged): approve or hide.
- **Accounts on hold**: lift the hold.

An account **on hold** can't swipe, message or leave reviews, and disappears from Discover, Matches and profiles
until the hold is lifted. The admin screen shows emails and who reported whom: never screenshot or share it.

### SQL equivalents

```sql
-- Video ID check without the app
update profiles set video_id_verified_at = now(), video_id_requested_at = null
 where id = (select id from auth.users where email = 'person@example.com');

-- Approve or reject a certificate
update certifications set status = 'approved', reviewed_at = now() where id = '<certification id>';

-- Put an account on hold / lift it
update profiles set suspended_at = now(), suspended_reason = 'why' where id = '<user id>';
update profiles set suspended_at = null, suspended_reason = null where id = '<user id>';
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
- **Blocking** ends any match and keeps both people apart everywhere (Discover, Matches, profiles, chat). The
  blocked person isn't told. Blocks and reports are never readable in the app; only admins see reports, and the
  reported person never learns who reported them.
- **Reviews** need both people to confirm they met up. If they unmatch afterwards, each can still leave or edit a
  review for 14 days, seeing only the other's name and approved photo. After a block, neither can review the other;
  reviews written before the block stay. Comments are public, so the backend refuses any comment
  with phone numbers, emails, links, street addresses or social media handles, and comments the scam check flags
  wait for admin approval. Reviews show the reviewer's public name only (first name or family name).
- **Video ID checks** store only the date they were done, never a copy of the ID.
- `public.can_message(user_id)` is the messaging gate: a confirmed email **plus** at least one stronger check.
  A confirmed free email alone is too easy to fake.
  - **Families:** verified phone, **or** work email, **or** video ID check.
  - **Sitters:** verified phone, **or** .edu email, **or** video ID check.
  - **Everyone:** a verified phone as well, once `app_settings.phone_verification_enabled` is turned on.
  - CPR and first aid are badges on the profile but do **not** unlock messaging.

  Until phone verification is on, families need a work email or video ID, and sitters need a .edu email or video
  ID, to message. Everyone can still browse and match.
