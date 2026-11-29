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

    print("\nFamily account: setup + browse")
    fam = new_user("family", "Test Parent")
    as_user(fam)
    cur.execute("select public.get_my_account()")
    acct = cur.fetchone()[0]
    check("new account starts incomplete", acct["profile_complete"] is False)
    check("new account has email badge", acct["badges"] == ["email"])
    check("email badge alone allows messaging (phone switch off)", acct["can_message"] is True)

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
    check("family browses exactly the 15 sitters", len(cards) == 15 and all(c["role"] == "sitter" for c in cards))
    blob = json.dumps(cards)
    check("sitter cards contain no emails", "@" not in blob, blob[:200])
    maya = next(c for c in cards if c["display_name"] == "Maya")
    check("sitter card shows first name only", maya["display_name"] == "Maya")
    check("Maya's badges are exact", maya["badges"] == ["email", "phone", "edu", "cpr"], maya["badges"])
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

    as_owner()
    cur.execute("update public.app_settings set phone_verification_enabled = true")
    as_user(fam)
    cur.execute("select public.get_my_account() -> 'can_message'")
    check("with phone switch on, family without phone can't message", cur.fetchone()[0] is False)

    conn.close()

print(f"\n{'ALL CHECKS PASSED' if not failures else f'{len(failures)} FAILED: {failures}'}")
sys.exit(1 if failures else 0)
