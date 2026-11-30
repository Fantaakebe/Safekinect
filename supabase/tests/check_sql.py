"""Runs every migration + the seed on a throwaway local Postgres, then checks behavior and privacy rules.

Supabase's auth and storage schemas are stubbed with just what our SQL uses, and the API
roles get Supabase's default "everything in public is granted" privileges, so this also
proves our explicit permission lock-downs work.

    cd backend && .venv/bin/python ../supabase/tests/check_sql.py
"""
import json
import pathlib
import sys
import tempfile
import uuid

import pgserver
import psycopg

REPO = pathlib.Path(__file__).resolve().parents[2]

STUBS = """
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
-- Supabase's default: everything in public is granted to the API roles.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  instance_id uuid, id uuid primary key, aud text, role text, email text, encrypted_password text,
  email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
  confirmation_token text, recovery_token text, email_change_token_new text, email_change text
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated, service_role;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant execute on function storage.foldername(text) to anon, authenticated, service_role;
"""

failures = []


def check(label, cond, detail=""):
    print(("  PASS  " if cond else "  FAIL  ") + label + (f"  -> {detail}" if not cond and detail else ""))
    if not cond:
        failures.append(label)


with tempfile.TemporaryDirectory() as d:
    srv = pgserver.get_server(d, cleanup_mode="stop")
    conn = psycopg.connect(srv.get_uri(), autocommit=True)
    cur = conn.cursor()
    cur.execute(STUBS)

    for f in sorted((REPO / "supabase/migrations").glob("*.sql")) + [REPO / "supabase/seed.sql"]:
        try:
            cur.execute(f.read_text())
            print(f"applied {f.name}")
        except Exception as e:
            print(f"FAILED applying {f.name}: {e}")
            sys.exit(1)

    def as_user(uid):
        cur.execute("reset role")
        cur.execute("select set_config('request.jwt.claim.sub', %s, false)", (str(uid),))
        cur.execute("set role authenticated")

    def as_owner():
        cur.execute("reset role")

    def new_user(role, name, phone=False):
        as_owner()
        uid = uuid.uuid4()
        cur.execute(
            "insert into auth.users (id, email, email_confirmed_at, phone_confirmed_at, raw_user_meta_data) "
            "values (%s, %s, now(), case when %s then now() end, %s)",
            (uid, f"{uid}@test.dev", phone, json.dumps({"role": role, "full_name": name})),
        )
        return uid

    print("\nSeed")
    cur.execute("select role, count(*) from public.profiles group by role order by role")
    check("15 families and 15 sitters seeded", cur.fetchall() == [("family", 15), ("sitter", 15)])
    cur.execute("select count(*) from public.profiles where public.is_profile_complete(id)")
    check("all 30 seed profiles complete", cur.fetchone()[0] == 30)

    def seed_can_msg(n):
        cur.execute("select public.can_message(%s)", (uuid.UUID(f"5eed0000-0000-4000-8000-{n:012d}"),))
        return cur.fetchone()[0]
    check("seed: Fatima (first aid + video ID) can message", seed_can_msg(5) is True)
    check("seed: Rachel (CPR only) can't message", seed_can_msg(12) is False)
    check("seed: Nguyen family (video ID) can message", seed_can_msg(102) is True)
    check("seed: Okafor family (email only) can't message", seed_can_msg(105) is False)

    print("\nFamily account: setup + browse")
    fam = new_user("family", "Test Parent")
    as_user(fam)
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("new account starts incomplete", acct["profile_complete"] is False)
    check("new account has email badge", acct["badges"] == ["email"])
    check("family with only a confirmed email can't message", acct["can_message"] is False)

    family_payload = {
        "photo_path": f"{fam}/photo.jpg", "neighborhood_id": "back_bay", "hourly_rate": 25,
        "availability": ["mon:after_school", "wed:after_school"], "bio": "Hi",
        "family_name": "The Test family", "kids_ages": [3, 6], "pets": "Cat",
        "house_rules": "Shoes off", "special_needs": None, "street_address": "1 Secret Lane, Boston",
    }
    cur.execute("select public.save_my_profile(%s)", (json.dumps(family_payload),))
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("save_my_profile completes family profile", acct["profile_complete"] is True)
    check("owner can see own address", acct["street_address"] == "1 Secret Lane, Boston")

    cur.execute("select public.browse_profiles(100, 0)")
    cards = [r[0] for r in cur.fetchall()]
    check("family browses the 14 seed sitters with an approved photo", len(cards) == 14 and all(c["role"] == "sitter" for c in cards), len(cards))
    check("seed: Nadia (photo waiting for review) isn't listed", all(c["display_name"] != "Nadia" for c in cards))
    blob = json.dumps(cards)
    check("sitter cards contain no emails", "@" not in blob, blob[:200])
    maya = next(c for c in cards if c["display_name"] == "Maya")
    check("sitter card shows first name only", maya["display_name"] == "Maya")
    check("Maya's badges are exact", maya["badges"] == ["email", "phone", "edu", "cpr"], maya["badges"])
    sofia = next(c for c in cards if c["display_name"] == "Sofia")
    check("video ID badge shows on cards", "video_id" in sofia["badges"], sofia["badges"])
    check("references shown as counts only", maya["sitter"]["reference_count"] == 2 and "references" not in maya["sitter"])

    print("\nPrivacy")
    seed_fam = uuid.UUID("5eed0000-0000-4000-8000-000000000101")
    cur.execute("select count(*) from public.family_addresses")
    check("family can read only its own address row", cur.fetchone()[0] == 1)
    cur.execute("select public.profile_card(%s)", (seed_fam,))
    check("family cannot view another family's card", cur.fetchone()[0] is None)
    cur.execute("select count(*) from public.profiles")
    check("profiles table readable only for self", cur.fetchone()[0] == 1)
    for stmt, label in [
        ("update public.profiles set phone_verified_at = now() where id = auth.uid()", "cannot self-verify phone"),
        ("update public.profiles set edu_verified_at = now() where id = auth.uid()", "cannot self-verify .edu"),
        ("update public.profiles set video_id_verified_at = now() where id = auth.uid()", "cannot self-verify video ID"),
        ("insert into public.certifications (user_id, kind, file_path, status) values (auth.uid(), 'cpr', 'x', 'approved')",
         "cannot self-approve a certification"),
        ("select public.build_card(auth.uid())", "cannot call internal build_card"),
        ("select public.create_email_check(auth.uid(), 'work', 'a@b.com', 'h')", "cannot call create_email_check"),
        ("select * from public.email_checks", "cannot read email_checks"),
    ]:
        try:
            cur.execute(stmt)
            check(label, False, "statement succeeded")
        except psycopg.errors.InsufficientPrivilege:
            check(label, True)

    print("\nSitter account: setup, validation, certifications")
    sit = new_user("sitter", "Jordan Test Lee")
    as_user(sit)
    bad = {"neighborhood_id": "cambridge", "hourly_rate": 5, "availability": ["mon:morning"],
           "experience_years": 2, "age_groups": ["toddler"]}
    try:
        cur.execute("select public.save_my_profile(%s)", (json.dumps(bad),))
        check("rate of $5 rejected", False)
    except psycopg.Error as e:
        check("rate of $5 rejected with friendly SK400", e.sqlstate == "SK400" and "$10" in e.diag.message_primary,
              f"{e.sqlstate} {e.diag.message_primary}")

    sitter_payload = {
        "photo_path": f"{sit}/p.jpg", "neighborhood_id": "cambridge", "hourly_rate": 22,
        "availability": ["mon:after_school"], "bio": "Hello", "experience_years": 2,
        "age_groups": ["toddler", "preschool"], "languages": ["English", "Spanish"],
        "faith": "", "dietary_practices": "Vegetarian",
        "references": [{"name": "Pat Ref", "email": "Pat@Example.com"}],
    }
    cur.execute("select public.save_my_profile(%s)", (json.dumps(sitter_payload),))
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("sitter profile complete", acct["profile_complete"] is True)
    check("reference saved with lowercased email", acct["references"] == [{"name": "Pat Ref", "email": "pat@example.com", "confirmed": False}])
    check("empty faith stored as null", acct["sitter"]["faith"] is None)

    try:
        cur.execute("select public.save_my_profile(%s)", (json.dumps({**sitter_payload, "photo_path": f"{fam}/x.jpg"}),))
        check("cannot use someone else's photo path", False)
    except psycopg.Error as e:
        check("cannot use someone else's photo path", e.sqlstate == "SK400")

    cur.execute("select public.add_certification('cpr', %s)", (f"{sit}/cpr.pdf",))
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("uploaded cert is pending and not a badge", acct["certifications"][0]["status"] == "pending" and "cpr" not in acct["badges"])
    as_owner()
    cur.execute("update public.certifications set status = 'approved' where user_id = %s", (sit,))
    as_user(sit)
    cur.execute("select public.get_my_account() -> 'badges'")
    check("approved cert becomes a badge", "cpr" in cur.fetchone()[0])

    cur.execute("select public.browse_profiles(100, 0)")
    cards = [r[0] for r in cur.fetchall()]
    check("sitter browses 16 families (15 seed + test family)", len(cards) == 16 and all(c["role"] == "family" for c in cards))
    blob = json.dumps(cards)
    check("family cards never include street addresses", "Secret Lane" not in blob and "Seed Test Street" not in blob)
    check("family card shows family name", any(c["display_name"] == "The Test family" for c in cards))

    print("\nEmail checks (service role) and phone switch")
    as_owner()
    cur.execute("set role service_role")
    try:
        cur.execute("select public.create_email_check(%s, 'edu', 'x@school.edu', 'h')", (fam,))
        check("families can't start a .edu check", False)
    except psycopg.Error as e:
        check("families can't start a .edu check", e.sqlstate == "SK400")
    cur.execute("select public.create_email_check(%s, 'edu', 'j@school.edu', 'right')", (sit,))
    cur.execute("select public.confirm_email_check(%s, 'edu', 'wrong')", (sit,))
    check("wrong code returns false", cur.fetchone()[0] is False)
    cur.execute("select public.confirm_email_check(%s, 'edu', 'right')", (sit,))
    check("right code returns true", cur.fetchone()[0] is True)
    cur.execute("select edu_verified_at is not null from public.profiles where id = %s", (sit,))
    check("edu badge stored on profile", cur.fetchone()[0] is True)
    other = new_user("sitter", "Other Sitter")
    cur.execute("set role service_role")
    try:
        cur.execute("select public.create_email_check(%s, 'edu', 'J@school.edu', 'h')", (other,))
        check("same .edu can't verify a second account", False)
    except psycopg.Error as e:
        check("same .edu can't verify a second account", e.sqlstate == "SK400")

    def can_msg(uid):
        as_owner()
        cur.execute("select public.can_message(%s)", (uid,))
        return cur.fetchone()[0]

    # Messaging rule: confirmed email PLUS phone, OR .edu (sitters) / work email (families), OR video ID.
    check("sitter with only a confirmed email can't message", can_msg(other) is False)
    as_owner()
    cur.execute("insert into public.certifications (user_id, kind, file_path, status, reviewed_at) "
                "values (%s, 'cpr', 'x', 'approved', now()), (%s, 'first_aid', 'x', 'approved', now())", (other, other))
    check("CPR + first aid badges don't unlock messaging", can_msg(other) is False)
    cur.execute("update public.profiles set work_email_verified_at = now() where id = %s", (other,))
    check("work email doesn't unlock messaging for sitters", can_msg(other) is False)
    cur.execute("update public.profiles set work_email_verified_at = null, video_id_verified_at = now() where id = %s", (other,))
    check("sitter with email + video ID can message", can_msg(other) is True)
    as_user(other)
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("own account shows the video ID check and badge",
          acct["video_id_verified_at"] is not None and acct["badges"] == ["email", "video_id", "cpr", "first_aid"], acct["badges"])
    as_owner()
    cur.execute("update public.profiles set video_id_verified_at = null, phone_verified_at = now() where id = %s", (other,))
    check("sitter with email + phone can message", can_msg(other) is True)
    cur.execute("update public.profiles set phone_verified_at = null where id = %s", (other,))
    check("sitter with email + .edu can message", can_msg(sit) is True)
    cur.execute("update public.profiles set email_verified_at = null where id = %s", (sit,))
    check("sitter with .edu but no confirmed email can't message", can_msg(sit) is False)
    cur.execute("update public.profiles set email_verified_at = now() where id = %s", (sit,))

    as_owner()
    check("family with only a confirmed email can't message (rule check)", can_msg(fam) is False)
    cur.execute("update public.profiles set edu_verified_at = now() where id = %s", (fam,))
    check(".edu doesn't unlock messaging for families", can_msg(fam) is False)
    cur.execute("update public.profiles set edu_verified_at = null, video_id_verified_at = now() where id = %s", (fam,))
    check("family with email + video ID can message", can_msg(fam) is True)
    cur.execute("update public.profiles set video_id_verified_at = null where id = %s", (fam,))
    as_owner()
    cur.execute("update public.profiles set work_email_verified_at = now() where id = %s", (fam,))
    check("family with email + work email can message", can_msg(fam) is True)
    cur.execute("update public.profiles set work_email_verified_at = null, phone_verified_at = now() where id = %s", (fam,))
    check("family with email + phone can message", can_msg(fam) is True)
    cur.execute("update public.profiles set email_verified_at = null where id = %s", (fam,))
    check("family with phone but no confirmed email can't message", can_msg(fam) is False)
    cur.execute("update public.profiles set email_verified_at = now(), phone_verified_at = null, work_email_verified_at = now() where id = %s", (fam,))

    as_owner()
    cur.execute("update public.app_settings set phone_verification_enabled = true")
    as_user(fam)
    cur.execute("select public.get_my_account() -> 'can_message'")
    check("with phone switch on, family without phone can't message (even with work email)", cur.fetchone()[0] is False)

    print("\nStep 3: deck, filters, swipes, matches")
    seed = lambda n: uuid.UUID(f"5eed0000-0000-4000-8000-{n:012d}")

    def deck(uid, filters=None):
        as_user(uid)
        cur.execute("select public.get_deck(%s, 50)", (json.dumps(filters or {}),))
        return [r[0] for r in cur.fetchall()]

    def expect_sk400(label, stmt, args=()):
        try:
            cur.execute(stmt, args)
            check(label, False, "statement succeeded")
        except psycopg.Error as e:
            check(label, e.sqlstate == "SK400", f"{e.sqlstate} {e.diag.message_primary}")

    as_owner()
    cur.execute("update public.app_settings set phone_verification_enabled = false")

    print("\nPhoto approval")
    def card_of(viewer, target):
        as_user(viewer)
        cur.execute("select public.profile_card(%s)", (target,))
        return cur.fetchone()[0]
    def photo_status(uid):
        as_user(uid)
        cur.execute("select public.get_my_account() ->> 'photo_status'")
        return cur.fetchone()[0]

    check("new sitter photo is waiting for review", photo_status(sit) == "pending")
    check("sitter waiting for photo approval isn't in the deck", all(c["id"] != str(sit) for c in deck(fam)))
    check("seed: Nadia isn't in the deck", all(c["id"] != str(seed(15)) for c in deck(fam)))
    check("sitter waiting for photo approval can't be opened", card_of(fam, sit) is None)
    as_user(fam)
    expect_sk400("can't swipe on a sitter waiting for photo approval", "select public.record_swipe(%s, true)", (sit,))
    check("sitter still sees their own card and photo", (card_of(sit, sit) or {}).get("photo_path") == f"{sit}/p.jpg")
    check("family waiting for photo approval is still in the sitter's deck", any(c["id"] == str(fam) for c in deck(sit)))
    check("unapproved family photo is hidden from others", card_of(sit, fam)["photo_path"] is None)
    check("family sees their own photo", card_of(fam, fam)["photo_path"] == f"{fam}/photo.jpg")
    as_owner()
    cur.execute("update public.profiles set photo_reviewed_at = now() where id in (%s, %s)", (sit, fam))
    check("approved sitter photo: in the deck", any(c["id"] == str(sit) for c in deck(fam)))
    check("approved photos are shown to others", card_of(fam, sit)["photo_path"] == f"{sit}/p.jpg"
          and card_of(sit, fam)["photo_path"] == f"{fam}/photo.jpg")
    as_owner()
    cur.execute("update public.profiles set photo_path = %s where id = %s", (f"{sit}/new.jpg", sit))
    check("a new photo needs a new review", photo_status(sit) == "pending" and all(c["id"] != str(sit) for c in deck(fam)))
    as_owner()
    cur.execute("update public.profiles set photo_path = %s, photo_reviewed_at = null where id = %s", (f"{sit}/p.jpg", sit))
    cur.execute("update public.profiles set photo_reviewed_at = now() where id = %s", (sit,))
    as_owner()
    cur.execute("select count(*) from public.profiles where photo_path is not null and photo_reviewed_at is null"
                " and id::text like '5eed%%'")
    check("seed: exactly one photo waiting for review (Nadia)", cur.fetchone()[0] == 1)

    d = deck(fam)
    check("family deck has the 15 complete sitters with approved photos", len(d) == 15 and all(c["role"] == "sitter" for c in d), len(d))
    blob = json.dumps(d)
    check("deck cards contain no emails or addresses", "@" not in blob and "Seed Test Street" not in blob)
    scores = [c["fit"]["score"] for c in d]
    check("deck sorted best fit first", scores == sorted(scores, reverse=True) and 0 <= min(scores) and max(scores) <= 100, scores)
    check("deck cards include distance", all(c["fit"]["miles"] is not None for c in d))
    # Schedule coverage multiplies the score: low coverage can't score high, whatever else fits.
    bad = [c for c in d if c["fit"]["shared_slots"] * 7 <= 2 * c["fit"]["needed_slots"]]
    check("free for <= 2/7 of needed times never scores above 29%", all(c["fit"]["score"] <= 29 for c in bad),
          [(c["display_name"], c["fit"]) for c in bad if c["fit"]["score"] > 29])
    full = [c for c in d if c["fit"]["shared_slots"] == c["fit"]["needed_slots"]]
    partial = [c for c in d if 0 < c["fit"]["shared_slots"] < c["fit"]["needed_slots"]]
    check("full schedule coverage scores at least 40%", all(c["fit"]["score"] >= 40 for c in full))
    # A family needing 7 times: Emily (free for 2 of them, same neighborhood) vs Fatima (free for all 7).
    busy = new_user("family", "Busy Parent")
    as_user(busy)
    cur.execute("select public.save_my_profile(%s)", (json.dumps({
        "photo_path": f"{busy}/p.jpg", "neighborhood_id": "brookline", "hourly_rate": 25,
        "availability": [f"{d}:after_school" for d in ("mon", "tue", "wed", "thu", "fri")] + ["tue:evening", "thu:evening"],
        "family_name": "Busy", "kids_ages": [2, 4], "street_address": "2 Test Road"}),))
    by_name = {c["display_name"]: c["fit"] for c in deck(busy)}
    check("nearby sitter free 2 of 7 times scores low (Emily <= 29%)",
          by_name["Emily"]["shared_slots"] == 2 and by_name["Emily"]["score"] <= 29, by_name["Emily"])
    check("sitter free all 7 times ranks far higher (Fatima >= 80%)",
          by_name["Fatima"]["shared_slots"] == 7 and by_name["Fatima"]["score"] >= 80, by_name["Fatima"])
    check("no shared times scores 0%", all(c["fit"]["score"] == 0 for c in d if c["fit"]["shared_slots"] == 0))

    d = deck(fam, {"max_rate": 25, "min_rate": 22})
    check("rate filter", d and all(22 <= c["hourly_rate"] <= 25 for c in d), [c["hourly_rate"] for c in d])
    d = deck(fam, {"badges": ["cpr", "phone"]})
    check("badge filter requires all badges", d and all({"cpr", "phone"} <= set(c["badges"]) for c in d), [c["badges"] for c in d])
    d = deck(fam, {"fits_my_kids": True})
    check("fits-my-kids filter (ages 3 and 6)",
          d and all({"preschool", "school_age"} <= set(c["sitter"]["age_groups"]) for c in d), len(d))
    d = deck(fam, {"days": ["sat"]})
    check("day filter", d and all(any(s.startswith("sat:") for s in c["availability"]) for c in d), len(d))
    d = deck(fam, {"days": ["sat"], "blocks": ["evening"]})
    check("day + time filter", all("sat:evening" in c["availability"] for c in d), [c["availability"] for c in d])
    d = deck(fam, {"max_miles": 1.5})
    check("distance filter", all(c["fit"]["miles"] <= 1.5 for c in d) and len(d) < 16, len(d))
    as_user(fam)
    expect_sk400("bad filter values give a friendly error", "select public.get_deck(%s, 10)", (json.dumps({"max_rate": "lots"}),))

    d = deck(sit, {"no_pets": True, "age_groups": ["infant", "toddler"]})
    check("sitter filters: no pets + toddler/infant kids",
          d and all(not c["family"]["pets"] and any(a <= 2 for a in c["family"]["kids_ages"]) for c in d), len(d))

    # Passing hides a profile until you reset passes.
    as_user(fam)
    cur.execute("select public.record_swipe(%s, false)", (seed(3),))
    check("pass returns no match", cur.fetchone()[0] == {"matched": False})
    check("passed profile leaves the deck", str(seed(3)) not in [c["id"] for c in deck(fam)])
    as_user(fam)
    cur.execute("select public.reset_passes()")
    check("reset_passes brings it back", cur.fetchone()[0] == 1 and str(seed(3)) in [c["id"] for c in deck(fam)])

    # Seed "like back" profiles match instantly.
    as_user(fam)
    cur.execute("select public.record_swipe(%s, true)", (seed(1),))
    res = cur.fetchone()[0]
    check("liking a like-back seed sitter (Maya) is a match", res["matched"] is True and res["match_id"], res)
    cur.execute("select public.get_my_matches()")
    matches = [r[0] for r in cur.fetchall()]
    check("match appears in get_my_matches", len(matches) == 1 and matches[0]["card"]["display_name"] == "Maya")
    check("matched profile leaves the deck", str(seed(1)) not in [c["id"] for c in deck(fam)])

    # Two real users: one-sided like is not a match until the other likes back.
    as_user(fam)
    cur.execute("select public.record_swipe(%s, true)", (sit,))
    check("one-sided like is not a match", cur.fetchone()[0] == {"matched": False})
    check("sitter still sees the family in their deck", str(fam) in [c["id"] for c in deck(sit)])
    as_user(sit)
    cur.execute("select public.record_swipe(%s, true)", (fam,))
    res = cur.fetchone()[0]
    check("liking back creates the match", res["matched"] is True)
    cur.execute("select public.get_my_matches()")
    m = [r[0] for r in cur.fetchall()]
    check("sitter's match card has no address or email",
          len(m) == 1 and "Secret Lane" not in json.dumps(m) and "@" not in json.dumps(m))
    sit_match_id = m[0]["match_id"]

    # Rules and privacy.
    as_user(fam)
    expect_sk400("can't swipe on your own side", "select public.record_swipe(%s, true)", (seed_fam,))
    expect_sk400("can't swipe on yourself", "select public.record_swipe(%s, true)", (fam,))
    for stmt, label in [
        ("select * from public.swipes", "cannot read swipes (who liked or passed on you)"),
        (f"insert into public.swipes (swiper_id, target_id, liked) values ('{seed(2)}', auth.uid(), true)",
         "cannot forge a like from someone else"),
        (f"insert into public.matches (family_id, sitter_id) values (auth.uid(), '{seed(4)}')", "cannot create a match directly"),
        (f"select public.fit_score(auth.uid(), '{seed(4)}')", "cannot call internal fit_score"),
    ]:
        try:
            cur.execute(stmt)
            check(label, False, "statement succeeded")
        except psycopg.errors.InsufficientPrivilege:
            check(label, True)
    cur.execute("select count(*) from public.matches")
    check("family sees only its own matches", cur.fetchone()[0] == 2)
    as_user(other)
    expect_sk400("incomplete profile can't use the deck", "select public.get_deck('{}', 10)")
    cur.execute("select count(*) from public.matches")
    check("non-member sees no matches", cur.fetchone()[0] == 0)
    expect_sk400("can't unmatch someone else's match", "select public.unmatch(%s)", (sit_match_id,))

    # Unmatching keeps the pair apart for good.
    as_user(sit)
    cur.execute("select public.unmatch(%s)", (sit_match_id,))
    cur.execute("select count(*) from public.get_my_matches()")
    check("unmatch removes the match", cur.fetchone()[0] == 0)
    as_user(fam)
    cur.execute("select count(*) from public.get_my_matches()")
    check("unmatch removes it for the other side too", cur.fetchone()[0] == 1)
    expect_sk400("other side can't re-like after unmatch", "select public.record_swipe(%s, true)", (sit,))
    as_user(sit)
    cur.execute("select public.reset_passes()")
    check("reset_passes doesn't bring back an ended match", str(fam) not in [c["id"] for c in deck(sit)])

    print("\nStep 4: messages")
    as_user(fam)
    cur.execute("select public.get_my_matches()")
    maya_match = next(r[0]["match_id"] for r in cur.fetchall() if r[0]["card"]["display_name"] == "Maya")

    def svc(sql, args=()):
        as_owner()
        cur.execute("set role service_role")
        cur.execute(sql, args)
        return cur.fetchone()[0] if cur.description else None

    POST = "select public.post_message(%s, %s, %s, %s, %s, %s, %s)"
    check("send check returns the other member", svc("select public.message_send_check(%s, %s)", (fam, maya_match))
          == {"recipient_id": str(seed(1))})
    m1 = svc(POST, (fam, maya_match, "  Hi Maya! Free Tuesday?  ", "delivered", None, [], "rules"))
    check("delivered message stored trimmed", m1["body"] == "Hi Maya! Free Tuesday?" and m1["notice"] is None)
    m2 = svc(POST, (seed(1), maya_match, "Deposit my check and send back the rest", "flagged", "Be careful", ["payment"], "rules"))
    check("flagged message keeps the recipient notice", m2["status"] == "flagged" and m2["notice"] == "Be careful")
    svc(POST, (fam, maya_match, "what is your SSN", "blocked", "ignored", ["sensitive_data"], "rules"))

    as_user(fam)
    cur.execute("select body, status::text, notice from public.messages where match_id = %s order by created_at", (maya_match,))
    rows = cur.fetchall()
    check("match member reads delivered + flagged, never blocked",
          [r[1] for r in rows] == ["delivered", "flagged"], rows)
    as_user(sit)
    cur.execute("select count(*) from public.messages")
    check("non-member reads no messages", cur.fetchone()[0] == 0)
    as_user(fam)
    for stmt, label in [
        ("select * from public.message_flags", "cannot read why messages were flagged"),
        (f"insert into public.messages (match_id, sender_id, recipient_id, body) values ('{maya_match}', auth.uid(), '{seed(1)}', 'hi')",
         "cannot write messages directly (skipping the scam check)"),
        (f"select public.post_message(auth.uid(), '{maya_match}', 'hi', 'delivered', null, '{{}}', 'rules')",
         "cannot call post_message"),
        (f"select public.message_send_check(auth.uid(), '{maya_match}')", "cannot call message_send_check"),
    ]:
        try:
            cur.execute(stmt)
            check(label, False, "statement succeeded")
        except psycopg.errors.InsufficientPrivilege:
            check(label, True)

    as_user(fam)
    cur.execute("select public.get_my_matches()")
    last = next(r[0] for r in cur.fetchall() if r[0]["match_id"] == maya_match)["last_message"]
    check("matches list shows the latest visible message", last["body"].startswith("Deposit my check") and last["from_me"] is False)

    def expect_svc_sk400(label, sql, args, contains):
        try:
            svc(sql, args)
            check(label, False, "statement succeeded")
        except psycopg.Error as e:
            check(label, e.sqlstate == "SK400" and contains in e.diag.message_primary, f"{e.sqlstate} {e.diag.message_primary}")

    # A family with only a confirmed email can match but not message.
    as_user(busy)
    cur.execute("select public.record_swipe(%s, true)", (seed(2),))  # Priya likes back
    busy_match = cur.fetchone()[0]["match_id"]
    expect_svc_sk400("family without phone/work email can't send (friendly reason)",
                     "select public.message_send_check(%s, %s)", (busy, busy_match), "To message sitters")
    # A sitter with only a confirmed email can match but not message.
    as_owner()
    cur.execute("update public.profiles set edu_verified_at = null where id = %s", (sit,))
    cur.execute("insert into public.matches (family_id, sitter_id) values (%s, %s) returning id", (seed(105), sit))
    sit_match = cur.fetchone()[0]
    expect_svc_sk400("sitter without phone/.edu/video ID can't send (friendly reason)",
                     "select public.message_send_check(%s, %s)", (sit, sit_match), "To message families, verify your .edu email")
    as_owner()
    cur.execute("update public.profiles set edu_verified_at = now() where id = %s", (sit,))
    expect_svc_sk400("can't send into someone else's match", "select public.message_send_check(%s, %s)",
                     (sit, maya_match), "no longer exists")
    expect_svc_sk400("empty message rejected", POST, (fam, maya_match, "   ", "delivered", None, [], "rules"), "type a message")

    for i in range(18):  # the family already sent 2 (one delivered, one blocked) in the last minute -> 20
        svc(POST, (fam, maya_match, f"msg {i}", "delivered", None, [], "rules"))
    expect_svc_sk400("rate limit: 20 messages a minute", POST, (fam, maya_match, "one more", "delivered", None, [], "rules"),
                     "very quickly")

    # Unmatching hides the conversation but keeps it for safety review.
    as_user(fam)
    cur.execute("select public.unmatch(%s)", (maya_match,))
    cur.execute("select count(*) from public.messages")
    visible = cur.fetchone()[0]
    as_owner()
    cur.execute("select count(*) from public.messages where match_id is null and sender_id in (%s, %s)", (fam, seed(1)))
    kept = cur.fetchone()[0]
    check("after unmatch: nobody can read it, but it's kept for review", visible == 0 and kept == 21, (visible, kept))

    print("\nStep 5: block, report, account holds, admin")
    f5 = new_user("family", "Block Tester")
    as_user(f5)
    cur.execute("select public.save_my_profile(%s)", (json.dumps({
        "photo_path": f"{f5}/p.jpg", "neighborhood_id": "brookline", "hourly_rate": 25,
        "availability": ["mon:after_school", "tue:after_school"], "family_name": "The Block family",
        "kids_ages": [4], "street_address": "5 Test Way"}),))
    as_owner()
    cur.execute("update public.profiles set work_email_verified_at = now() where id = %s", (f5,))

    def swipe(uid, target):
        as_user(uid)
        cur.execute("select public.record_swipe(%s, true)", (target,))
        return cur.fetchone()[0]

    def card_for(viewer, target):
        as_user(viewer)
        cur.execute("select public.profile_card(%s)", (target,))
        return cur.fetchone()[0]

    priya_match = swipe(f5, seed(2))["match_id"]
    maya_match5 = swipe(f5, seed(1))["match_id"]
    check("block test setup: two matches", bool(priya_match and maya_match5))

    # Clients can't read or write any of the new internal tables.
    as_user(f5)
    for table in ("admins", "blocks", "reports", "meetups", "reviews"):
        try:
            cur.execute(f"select * from public.{table}")
            check(f"clients can't read {table}", False, "statement succeeded")
        except psycopg.errors.InsufficientPrivilege:
            check(f"clients can't read {table}", True)
    for fn, label in [("public.block_pair(auth.uid(), auth.uid())", "block_pair"),
                      ("public.admin_person(auth.uid())", "admin_person"),
                      ("public.is_blocked_pair(auth.uid(), auth.uid())", "is_blocked_pair"),
                      (f"public.review_check(auth.uid(), '{maya_match5}')", "review_check")]:
        try:
            cur.execute(f"select {fn}")
            check(f"clients can't call {label}", False, "statement succeeded")
        except psycopg.errors.InsufficientPrivilege:
            check(f"clients can't call {label}", True)

    # Blocking
    as_user(f5)
    cur.execute("select public.block_user(%s)", (seed(2),))
    cur.execute("select count(*) from public.matches where id = %s", (priya_match,))
    check("block ends the match", cur.fetchone()[0] == 0)
    check("blocked person can't see the blocker's profile", card_for(seed(2), f5) is None)
    check("blocker can't see the blocked person's profile", card_for(f5, seed(2)) is None)
    as_user(f5)
    expect_sk400("can't swipe on someone you blocked", "select public.record_swipe(%s, true)", (seed(2),))
    check("blocked people never appear in Discover", str(seed(2)) not in [c["id"] for c in deck(f5)])
    as_user(f5)
    expect_sk400("can't block yourself", "select public.block_user(auth.uid())")

    # Reporting
    m_scam = svc(POST, (seed(1), maya_match5, "Pay the $40 background fee first", "flagged", "Be careful", ["payment"], "rules"))
    m_mine = svc(POST, (f5, maya_match5, "Hi Maya, are you free Monday?", "delivered", None, [], "rules"))
    as_user(f5)
    cur.execute("select public.report_user(%s)", (json.dumps({"target_id": str(seed(1)), "reason": "scam",
                                                                "details": "Asked for a fee", "message_id": m_scam["id"]}),))
    check("report a message sent to you (without blocking)", card_for(f5, seed(1)) is not None)
    expect_sk400("report needs a valid reason", "select public.report_user(%s)",
                 (json.dumps({"target_id": str(seed(1)), "reason": "meh"}),))
    expect_sk400("can't report your own message", "select public.report_user(%s)",
                 (json.dumps({"target_id": str(seed(1)), "reason": "scam", "message_id": m_mine["id"]}),))
    cur.execute("select public.report_user(%s)", (json.dumps({"target_id": str(seed(12)), "reason": "fake_profile",
                                                                "block": True}),))
    check("report + block hides them", card_for(f5, seed(12)) is None)

    # Video ID request
    as_user(f5)
    cur.execute("select public.request_video_id()")
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("video ID request recorded", acct["video_id_requested_at"] is not None and acct["is_admin"] is False
          and acct["suspended"] is False and acct["photo_status"] == "pending", acct.get("photo_status"))

    # Admin access
    as_user(f5)
    expect_sk400("non-admins can't open the admin queue", "select public.admin_queue()")
    expect_sk400("non-admins can't put accounts on hold", "select public.admin_set_suspended(%s, true)", (seed(1),))
    admin = new_user("family", "Site Admin")
    as_owner()
    cur.execute("insert into public.admins (user_id) values (%s)", (admin,))
    as_user(admin)
    cur.execute("select public.get_my_account() -> 'is_admin'")
    check("admin account is flagged as admin", cur.fetchone()[0] is True)
    cur.execute("select public.admin_queue()")
    q = cur.fetchone()[0]
    scam_report = next((r for r in q["reports"] if r["reason"] == "scam"), None)
    check("admin sees the report with the message and who's involved",
          scam_report is not None and scam_report["message"]["body"].startswith("Pay the $40")
          and scam_report["reported"]["email"].startswith("seed-sitter-01") and scam_report["reporter"]["id"] == str(f5),
          scam_report)
    check("admin sees flagged messages", any(m["body"].startswith("Pay the $40") for m in q["messages"]))
    check("admin sees the video ID request with an email to contact",
          any(v["id"] == str(f5) and v["email"].endswith("@test.dev") for v in q["video_requests"]))
    check("admin sees photos waiting for review", any(p["id"] == str(f5) for p in q["photos"]))
    check("seed: admin sees Nadia's photo waiting for review", any(p["id"] == str(seed(15)) for p in q["photos"]),
          [p["display_name"] for p in q["photos"]])

    # Seed loaded before photo approval existed (no sitter photos): seed_photos.sql brings it up to date.
    as_owner()
    cur.execute("update public.profiles set photo_path = null, photo_reviewed_at = null, photo_rejected_at = null"
                " where role = 'sitter' and id::text like '5eed%%'")
    as_user(admin)
    cur.execute("select public.admin_queue() -> 'photos'")
    check("old seed (no photos): Nadia missing from the queue", all(p["id"] != str(seed(15)) for p in cur.fetchone()[0]))
    for run in (1, 2):
        as_owner()
        cur.execute((REPO / "supabase/seed_photos.sql").read_text())
        while cur.description is None and cur.nextset():
            pass  # skip the UPDATE results to reach the final check query
        summary = dict((r[0], r[1]) for r in cur.fetchall())
        check(f"seed_photos.sql run {run}: 14 approved, 1 waiting",
              summary == {"approved": 14, "waiting for review": 1}, summary)
    as_user(admin)
    cur.execute("select public.admin_queue() -> 'photos'")
    check("after seed_photos.sql: Nadia's photo is in the queue", any(p["id"] == str(seed(15)) for p in cur.fetchone()[0]))
    check("after seed_photos.sql: seed sitters back in the deck", len([c for c in deck(busy) if c["id"].startswith("5eed")]) >= 1)
    as_user(admin)
    expect_sk400("admins can't put themselves on hold", "select public.admin_set_suspended(auth.uid(), true)")

    cur.execute("select public.admin_set_video_id(%s, true)", (f5,))
    cur.execute("select public.admin_review_message(%s)", (m_scam["id"],))
    cur.execute("select public.admin_resolve_report(%s, 'resolved', 'Warned the sitter')", (scam_report["id"],))
    cur.execute("select public.admin_queue()")
    q = cur.fetchone()[0]
    check("handled items leave the queue",
          all(r["id"] != scam_report["id"] for r in q["reports"])
          and all(m["id"] != m_scam["id"] for m in q["messages"])
          and all(v["id"] != str(f5) for v in q["video_requests"]))
    as_user(f5)
    cur.execute("select public.get_my_account() -> 'badges'")
    check("admin-set video ID becomes a badge", "video_id" in cur.fetchone()[0])

    # Photo review
    as_user(admin)
    cur.execute("select public.admin_review_photo(%s, false)", (f5,))
    as_user(f5)
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("rejected photo is removed and the person is told", acct["photo_status"] == "rejected" and acct["photo_path"] is None)
    as_owner()
    cur.execute("update public.profiles set photo_path = %s where id = %s", (f"{f5}/new.jpg", f5))
    as_user(f5)
    cur.execute("select public.get_my_account() ->> 'photo_status'")
    check("a new photo goes back to review", cur.fetchone()[0] == "pending")
    as_user(admin)
    cur.execute("select public.admin_review_photo(%s, true)", (f5,))
    as_user(f5)
    cur.execute("select public.get_my_account() ->> 'photo_status'")
    check("approved photo", cur.fetchone()[0] == "approved")

    # Account hold
    check("Maya is in Discover before her account is on hold", str(seed(1)) in [c["id"] for c in deck(busy)])
    as_user(admin)
    cur.execute("select public.admin_set_suspended(%s, true, 'Fee scam report')", (seed(1),))
    check("account on hold disappears from Discover", str(seed(1)) not in [c["id"] for c in deck(busy)])
    check("account on hold disappears from profiles", card_for(busy, seed(1)) is None)
    as_user(f5)
    cur.execute("select public.get_my_matches()")
    check("account on hold disappears from Matches", all(r[0]["match_id"] != maya_match5 for r in cur.fetchall()))
    expect_svc_sk400("can't message an account on hold", "select public.message_send_check(%s, %s)",
                     (f5, maya_match5), "isn’t available")
    expect_svc_sk400("an account on hold can't message", "select public.message_send_check(%s, %s)",
                     (seed(1), maya_match5), "on hold")
    as_user(seed(1))
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("they see that their account is on hold", acct["suspended"] is True and acct["can_message"] is False)
    expect_sk400("an account on hold can't swipe", "select public.get_deck('{}', 5)")
    as_user(admin)
    cur.execute("select public.admin_queue() -> 'suspended'")
    check("admin sees accounts on hold", any(x["id"] == str(seed(1)) for x in cur.fetchone()[0]))
    cur.execute("select public.admin_set_suspended(%s, false)", (seed(1),))
    check("lifting the hold brings them back", card_for(busy, seed(1)) is not None)

    print("\nStep 6: meet-ups and reviews")
    as_user(f5)
    cur.execute("select public.get_my_matches()")
    row = next(r[0] for r in cur.fetchall() if r[0]["match_id"] == maya_match5)
    check("meet-up question shows once both have messaged", row["meetup"]["ask"] is True
          and row["meetup"]["my_answer"] is None and row["meetup"]["both_met"] is False, row["meetup"])
    cur.execute("select public.answer_meetup(%s, true)", (maya_match5,))
    check("one 'yes' isn't enough", cur.fetchone()[0] == {"both_met": False})
    expect_svc_sk400("no review until both confirm", "select public.review_check(%s, %s)", (f5, maya_match5), "both confirmed")
    as_user(seed(1))
    cur.execute("select public.answer_meetup(%s, true)", (maya_match5,))
    check("both said yes", cur.fetchone()[0] == {"both_met": True})
    as_user(sit)
    expect_sk400("can't answer for someone else's match", "select public.answer_meetup(%s, true)", (maya_match5,))

    REVIEW = "select public.post_review(%s, %s, %s, %s, %s, %s)"
    r1 = svc(REVIEW, (f5, maya_match5, 5, "  Great with our son!  ", "visible", []))
    check("review stored, comment trimmed", r1["rating"] == 5 and r1["comment"] == "Great with our son!" and r1["status"] == "visible")
    r1b = svc(REVIEW, (f5, maya_match5, 4, "Great with our son!", "visible", []))
    check("editing replaces your review", r1b["id"] == r1["id"] and r1b["rating"] == 4)
    expect_svc_sk400("rating must be 1–5", REVIEW, (f5, maya_match5, 6, None, "visible", []), "1 to 5")

    as_user(busy)
    cur.execute("select public.get_reviews(%s)", (seed(1),))
    revs = [r[0] for r in cur.fetchall()]
    check("reviews show on the profile with the reviewer's public name",
          any(r["comment"] == "Great with our son!" and r["reviewer_name"] == "The Block family" for r in revs), revs)
    check("reviews never include emails", "@" not in json.dumps(revs))
    rating = card_for(busy, seed(1))["rating"]
    check("card shows average rating and count (2 seed + 1)", rating["count"] == 3 and float(rating["average"]) == 4.7, rating)

    r2 = svc(REVIEW, (seed(1), maya_match5, 2, "They wanted me to pay upfront", "pending", ["payment"]))
    as_user(sit)
    cur.execute("select public.get_reviews(%s)", (f5,))
    check("pending review isn't shown yet", cur.fetchall() == [])
    as_user(admin)
    cur.execute("select public.admin_queue() -> 'reviews'")
    check("admin sees reviews waiting for approval", any(r["id"] == r2["id"] for r in cur.fetchone()[0]))
    cur.execute("select public.admin_review_review(%s, true)", (r2["id"],))
    as_user(sit)
    cur.execute("select public.get_reviews(%s)", (f5,))
    check("approved review is shown", [r[0]["id"] for r in cur.fetchall()] == [r2["id"]])

    as_user(f5)
    cur.execute("select public.report_user(%s)", (json.dumps({"target_id": str(seed(1)), "reason": "harassment",
                                                                "review_id": r2["id"]}),))
    expect_sk400("can only report reviews about you", "select public.report_user(%s)",
                 (json.dumps({"target_id": str(f5), "reason": "other", "review_id": r1["id"]}),))
    cur.execute("select public.get_my_matches()")
    row = next(r[0] for r in cur.fetchall() if r[0]["match_id"] == maya_match5)
    check("matches list shows the meet-up and your review",
          row["meetup"]["both_met"] is True and row["meetup"]["ask"] is False
          and row["meetup"]["my_review"]["rating"] == 4, row["meetup"])
    as_user(admin)
    cur.execute("select public.admin_queue() -> 'reports'")
    check("admin sees the reported review", any(r["review"] and r["review"]["rating"] == 2 for r in cur.fetchone()[0]))

    as_user(busy)
    cur.execute("select public.get_reviews(%s)", (seed(12),))
    check("seed: Rachel has no reviews", cur.fetchall() == [])
    grace = card_for(busy, seed(4))["rating"]
    check("seed: Grace's card shows her rating (5.0 from 1 review)", grace["count"] == 1 and float(grace["average"]) == 5.0, grace)
    check("no reviews: rating count 0", card_for(busy, seed(12))["rating"]["count"] == 0)

    print("\nReviews after an unmatch or block")
    def windows(uid):
        as_user(uid)
        cur.execute("select public.get_review_windows()")
        return [r[0] for r in cur.fetchall()]
    as_user(f5)
    cur.execute("select public.unmatch(%s)", (maya_match5,))
    w = windows(f5)
    check("unmatch after both met: review window for 14 days",
          len(w) == 1 and w[0]["match_id"] == maya_match5 and w[0]["person"]["display_name"] == "Maya"
          and w[0]["my_review"]["rating"] == 4, w)
    check("review window shows the other side too", [x["match_id"] for x in windows(seed(1))] == [maya_match5])
    check("review window has no emails or contact details", "@" not in json.dumps(w))
    r1c = svc(REVIEW, (f5, maya_match5, 3, "Still great with our son", "visible", []))
    check("can edit your review after the unmatch", r1c["id"] == r1["id"] and r1c["rating"] == 3)
    r2b = svc(REVIEW, (seed(1), maya_match5, 3, "Kind family", "visible", []))
    check("the other person can review after the unmatch", r2b["id"] == r2["id"] and r2b["status"] == "visible")
    as_owner()
    cur.execute("update public.review_windows set ended_at = now() - interval '15 days' where match_id = %s", (maya_match5,))
    expect_svc_sk400("no reviews more than 14 days after the unmatch", REVIEW,
                     (f5, maya_match5, 5, None, "visible", []), "14 days")
    check("expired review window isn't listed", windows(f5) == [])
    as_owner()
    cur.execute("update public.review_windows set ended_at = now() where match_id = %s", (maya_match5,))
    as_user(seed(1))
    cur.execute("select public.block_user(%s)", (f5,))
    expect_svc_sk400("no reviews after a block (blocked person)", "select public.review_check(%s, %s)",
                     (f5, maya_match5), "isn’t available")
    expect_svc_sk400("no reviews after a block (blocker)", "select public.review_check(%s, %s)",
                     (seed(1), maya_match5), "isn’t available")
    check("blocked pair has no review window", windows(f5) == [] and windows(seed(1)) == [])
    as_user(busy)
    cur.execute("select public.get_reviews(%s)", (seed(1),))
    check("reviews written before a block stay on the profile",
          any(r["comment"] == "Still great with our son" for r in [x[0] for x in cur.fetchall()]))

    fatima_match = swipe(f5, seed(5))["match_id"]
    as_user(f5)
    cur.execute("select public.unmatch(%s)", (fatima_match,))
    expect_svc_sk400("unmatch without both meeting: no review", "select public.review_check(%s, %s)",
                     (f5, fatima_match), "no longer exists")

    print("\nAdmin accounts are hidden from families and sitters")
    f6 = new_user("family", "Admin Hide Tester")
    as_user(f6)
    cur.execute("select public.save_my_profile(%s)", (json.dumps({
        "photo_path": f"{f6}/p.jpg", "neighborhood_id": "south_end", "hourly_rate": 30,
        "availability": ["mon:after_school", "tue:after_school"], "family_name": "The Hide family",
        "kids_ages": [5], "street_address": "6 Test Way"}),))
    as_owner()
    cur.execute("update public.profiles set work_email_verified_at = now() where id = %s", (f6,))
    rachel = seed(12)  # likes back automatically
    rachel_match = swipe(f6, rachel)["match_id"]
    check("admin test setup: matched with Rachel", bool(rachel_match))

    def browse(uid):
        as_user(uid)
        cur.execute("select public.browse_profiles(100)")
        return [r[0]["id"] for r in cur.fetchall()]

    def match_ids(uid):
        as_user(uid)
        cur.execute("select public.get_my_matches()")
        return [r[0]["match_id"] for r in cur.fetchall()]

    as_owner()
    cur.execute("insert into public.admins (user_id) values (%s)", (rachel,))
    check("admin isn't in anyone's deck", all(c["id"] != str(rachel) for c in deck(busy)))
    check("admin isn't in browse", str(rachel) not in browse(busy))
    check("admin's profile can't be opened", card_for(busy, rachel) is None)
    as_user(busy)
    cur.execute("select public.get_reviews(%s)", (rachel,))
    check("admin's reviews aren't shown", cur.fetchall() == [])
    check("admin's own card still works on My profile", card_for(rachel, rachel) is not None)
    as_user(busy)
    expect_sk400("can't swipe on an admin", "select public.record_swipe(%s, true)", (rachel,))
    check("match with an admin is hidden from the other person", rachel_match not in match_ids(f6))
    check("admin has no Matches list", match_ids(rachel) == [])
    expect_svc_sk400("can't message an admin", "select public.message_send_check(%s, %s)", (f6, rachel_match),
                     "isn’t available")
    expect_svc_sk400("admin can't message", "select public.message_send_check(%s, %s)", (rachel, rachel_match),
                     "Admin accounts")
    as_user(rachel)
    expect_sk400("admin has no Discover deck", "select public.get_deck('{}', 20)")
    expect_sk400("admin can't swipe", "select public.record_swipe(%s, true)", (f6,))
    as_user(f6)
    cur.execute("select public.answer_meetup(%s, true)", (rachel_match,))
    as_user(rachel)
    cur.execute("select public.answer_meetup(%s, true)", (rachel_match,))
    expect_svc_sk400("can't review an admin", "select public.review_check(%s, %s)", (f6, rachel_match), "Admin accounts")
    as_user(f6)
    try:
        cur.execute("select public.is_admin_account(auth.uid())")
        check("clients can't call is_admin_account", False, "statement succeeded")
    except psycopg.errors.InsufficientPrivilege:
        check("clients can't call is_admin_account", True)

    as_owner()
    cur.execute("delete from public.admins where user_id = %s", (rachel,))
    check("no longer an admin: shown again", card_for(busy, rachel) is not None and rachel_match in match_ids(f6))

    as_user(f6)
    cur.execute("select public.block_user(%s)", (rachel,))
    expect_svc_sk400("block ends a match where both met: no review", "select public.review_check(%s, %s)",
                     (f6, rachel_match), "no longer exists")
    check("block leaves no review window", windows(f6) == [] and windows(rachel) == [])


    conn.close()

print(f"\n{'ALL CHECKS PASSED' if not failures else f'{len(failures)} FAILED: {failures}'}")
sys.exit(1 if failures else 0)
