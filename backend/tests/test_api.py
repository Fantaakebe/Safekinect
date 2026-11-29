import time

import jwt
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app.email_checks as email_checks
import app.main as main
from app.config import Settings, get_settings
from app.email_sender import get_email_sender
from app.supabase_api import SupabaseUnavailable

SUPABASE_URL = "https://test-project.supabase.co"
SECRET = "test-secret-that-is-long-enough-for-hs256"
USER_ID = "11111111-1111-1111-1111-111111111111"


def make_token(**overrides) -> str:
    claims = {
        "sub": USER_ID,
        "aud": "authenticated",
        "iss": f"{SUPABASE_URL}/auth/v1",
        "exp": int(time.time()) + 3600,
        **overrides,
    }
    return jwt.encode(claims, SECRET, algorithm="HS256")


def auth(token: str | None = None) -> dict[str, str]:
    return {"Authorization": f"Bearer {token or make_token()}"}


class FakeSupabase:
    """Stands in for the Postgres functions the API calls."""

    def __init__(self, role="sitter", fail=False):
        self.account = {"id": USER_ID, "role": role, "badges": ["email"], "profile_complete": True, "can_message": True}
        self.fail = fail
        self.checks: dict[tuple[str, str], str] = {}
        self.calls: list[tuple[str, dict, bool]] = []

    async def __call__(self, settings, function, args, *, access_token=None, use_service_key=False):
        self.calls.append((function, args, use_service_key))
        if self.fail:
            raise SupabaseUnavailable("down")
        if function == "get_my_account":
            return self.account
        if function == "create_email_check":
            if args["p_kind"] == "edu" and self.account["role"] != "sitter":
                raise HTTPException(400, "Student email verification is for sitters.")
            self.checks[(args["p_user"], args["p_kind"])] = args["p_code_hash"]
            return None
        if function == "confirm_email_check":
            return self.checks.get((args["p_user"], args["p_kind"])) == args["p_code_hash"]
        raise AssertionError(f"unexpected rpc {function}")


class CapturingSender:
    def __init__(self):
        self.sent: list[dict] = []

    async def send(self, to, subject, body):
        self.sent.append({"to": to, "subject": subject, "body": body})


@pytest.fixture
def fake(monkeypatch):
    db = FakeSupabase()
    monkeypatch.setattr(main, "call_rpc", db)
    monkeypatch.setattr(email_checks, "call_rpc", db)
    return db


@pytest.fixture
def sender():
    return CapturingSender()


@pytest.fixture
def client(fake, sender):
    settings = Settings(supabase_url=SUPABASE_URL, supabase_anon_key="anon", supabase_jwt_secret=SECRET)
    main.app.dependency_overrides[get_settings] = lambda: settings
    main.app.dependency_overrides[get_email_sender] = lambda: sender
    yield TestClient(main.app, raise_server_exceptions=False)
    main.app.dependency_overrides.clear()


# ─── Auth ────────────────────────────────────────────────────────────────────

def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_me_requires_sign_in(client):
    response = client.get("/me")
    assert response.status_code == 401
    assert response.json()["detail"] == "Please sign in to continue."


@pytest.mark.parametrize(
    "token",
    [
        make_token(exp=int(time.time()) - 10),  # expired
        make_token(aud="anon"),  # not a signed-in user
        make_token(iss="https://evil.example/auth/v1"),  # another project
        jwt.encode({"sub": USER_ID, "aud": "authenticated", "exp": int(time.time()) + 60},
                   "wrong-secret-xxxxxxxxxxxxxxxxxxxxx", algorithm="HS256"),
        "not-a-jwt",
    ],
)
def test_me_rejects_bad_tokens(client, token):
    response = client.get("/me", headers=auth(token))
    assert response.status_code == 401
    assert response.json()["detail"] == "Your session has expired. Please sign in again."


# ─── /me ─────────────────────────────────────────────────────────────────────

def test_me_returns_badges_and_messaging_status(client, fake):
    fake.account.update(badges=["email", "edu"], can_message=True)
    body = client.get("/me", headers=auth()).json()
    assert body == {"id": USER_ID, "role": "sitter", "badges": ["email", "edu"], "profile_complete": True,
                    "can_message": True}


def test_me_uses_the_users_own_token(client, fake):
    client.get("/me", headers=auth())
    function, _, used_service_key = fake.calls[0]
    assert function == "get_my_account" and used_service_key is False


def test_missing_profile_is_404(client, fake):
    fake.account = None
    assert client.get("/me", headers=auth()).status_code == 404


def test_supabase_outage_is_friendly_503(client, fake):
    fake.fail = True
    response = client.get("/me", headers=auth())
    assert response.status_code == 503
    assert "try again" in response.json()["detail"]


# ─── .edu / work email checks ───────────────────────────────────────────────

@pytest.mark.parametrize(
    ("kind", "email", "ok"),
    [
        ("edu", "maya@northeastern.edu", True),
        ("edu", "maya@cs.bu.edu", True),
        ("edu", "maya@gmail.com", False),
        ("work", "sarah@mgh.harvard.org", True),
        ("work", "sarah@gmail.com", False),
        ("work", "sarah@Yahoo.com", False),
        ("work", "sarah@bu.edu", False),
        ("work", "not-an-email", False),
    ],
)
def test_email_rules(kind, email, ok):
    assert (email_checks.email_problem(kind, email) is None) is ok


def test_edu_code_round_trip(client, sender):
    start = client.post("/verifications/email/start", json={"kind": "edu", "email": "Maya@Northeastern.edu"},
                        headers=auth())
    assert start.status_code == 200
    assert "m***@northeastern.edu" in start.json()["message"]
    assert sender.sent[0]["to"] == "maya@northeastern.edu"

    code = next(word.rstrip(".") for word in sender.sent[0]["body"].split() if word.rstrip(".").isdigit())
    wrong = "000000" if code != "000000" else "111111"
    assert client.post("/verifications/email/confirm", json={"kind": "edu", "code": wrong}, headers=auth()).status_code == 400

    confirm = client.post("/verifications/email/confirm", json={"kind": "edu", "code": code}, headers=auth())
    assert confirm.status_code == 200 and confirm.json() == {"verified": True}


def test_codes_are_stored_hashed_and_checks_use_service_key(client, fake, sender):
    client.post("/verifications/email/start", json={"kind": "edu", "email": "a@b.edu"}, headers=auth())
    function, args, used_service_key = fake.calls[0]
    code = next(w.rstrip(".") for w in sender.sent[0]["body"].split() if w.rstrip(".").isdigit())
    assert function == "create_email_check" and used_service_key is True
    assert code not in args["p_code_hash"] and len(args["p_code_hash"]) == 64


def test_personal_email_rejected_for_work_check(client, sender):
    response = client.post("/verifications/email/start", json={"kind": "work", "email": "me@gmail.com"},
                           headers=auth())
    assert response.status_code == 400
    assert "work email" in response.json()["detail"]
    assert sender.sent == []


def test_database_rule_messages_reach_the_user(client, fake):
    fake.account["role"] = "family"
    response = client.post("/verifications/email/start", json={"kind": "edu", "email": "a@b.edu"}, headers=auth())
    assert response.status_code == 400
    assert response.json()["detail"] == "Student email verification is for sitters."


def test_malformed_code_gets_friendly_message(client):
    response = client.post("/verifications/email/confirm", json={"kind": "edu", "code": "12ab"}, headers=auth())
    assert response.status_code == 422
    assert "check them" in response.json()["detail"]


def test_email_checks_require_sign_in(client):
    assert client.post("/verifications/email/start", json={"kind": "edu", "email": "a@b.edu"}).status_code == 401
