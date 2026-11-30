"""Leaving reviews: contact-info and scam checks on public comments. Supabase is faked."""

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app.main as main
import app.reviews as reviews
from app.config import Settings, get_settings
from app.reviews import BLOCKED_DETAIL, CONTACT_DETAIL, PENDING_DETAIL, has_contact_info
from tests.test_api import SECRET, SUPABASE_URL, USER_ID, auth

MATCH_ID = "22222222-2222-2222-2222-222222222222"


@pytest.mark.parametrize(
    "text",
    [
        "Text me at 617-555-0123",
        "Call (617) 555 0123 anytime",
        "Email maya.r@gmail.com for availability",
        "Book through www.mysitting.com",
        "See bit.ly/abc123",
        "We live at 12 Elm Street, come by",
        "Follow her on IG @maya_sits",
    ],
)
def test_contact_details_are_detected(text):
    assert has_contact_info(text)


@pytest.mark.parametrize(
    "text",
    [
        "Maya was wonderful with our 2 kids, 5 stars!",
        "Watched our kids 3 times a week for 6 months. Always on time.",
        "Great with our 18-month-old and the dog.",
        "She charged $25/hr which was very fair.",
    ],
)
def test_everyday_reviews_are_fine(text):
    assert not has_contact_info(text)


class FakeReviewDb:
    def __init__(self, check_error: str | None = None):
        self.check_error = check_error
        self.posted: list[dict] = []
        self.calls: list[tuple[str, bool]] = []

    async def __call__(self, settings, function, args, *, access_token=None, use_service_key=False):
        self.calls.append((function, use_service_key))
        if function == "review_check":
            if self.check_error:
                raise HTTPException(400, self.check_error)
            return {"reviewee_id": "33333333-3333-3333-3333-333333333333"}
        if function == "post_review":
            self.posted.append(args)
            return {"id": "r1", "rating": args["p_rating"], "comment": args["p_comment"], "status": args["p_status"]}
        raise AssertionError(f"unexpected rpc {function}")


@pytest.fixture
def review_db(monkeypatch):
    db = FakeReviewDb()
    monkeypatch.setattr(reviews, "call_rpc", db)
    return db


@pytest.fixture
def client(review_db):
    settings = Settings(supabase_url=SUPABASE_URL, supabase_anon_key="anon", supabase_jwt_secret=SECRET,
                        supabase_service_role_key="service")
    main.app.dependency_overrides[get_settings] = lambda: settings
    yield TestClient(main.app, raise_server_exceptions=False)
    main.app.dependency_overrides.clear()


def review(client, rating=5, comment=None):
    payload = {"rating": rating} if comment is None else {"rating": rating, "comment": comment}
    return client.post(f"/matches/{MATCH_ID}/review", json=payload, headers=auth())


def test_stars_only_review_is_visible(client, review_db):
    response = review(client, 4)
    assert response.status_code == 200
    assert response.json()["status"] == "visible"
    posted = review_db.posted[0]
    assert posted["p_reviewer"] == USER_ID and posted["p_rating"] == 4 and posted["p_comment"] is None
    assert review_db.calls == [("review_check", True), ("post_review", True)]


def test_normal_comment_is_visible_and_trimmed(client, review_db):
    response = review(client, 5, "  Wonderful with our kids!  ")
    assert response.json()["status"] == "visible" and response.json()["detail"] is None
    assert review_db.posted[0]["p_comment"] == "Wonderful with our kids!"


def test_comment_with_contact_details_is_refused(client, review_db):
    response = review(client, 5, "Great sitter, text her at 617-555-0123")
    assert response.status_code == 400
    assert response.json()["detail"] == CONTACT_DETAIL
    assert review_db.posted == []


def test_possible_scam_waits_for_admin_approval(client, review_db):
    response = review(client, 5, "Best family! They paid upfront by Zelle, just refund the extra they said")
    assert response.json()["status"] == "pending"
    assert response.json()["detail"] == PENDING_DETAIL
    assert review_db.posted[0]["p_status"] == "pending" and review_db.posted[0]["p_reasons"] == ["payment"]


def test_sensitive_data_is_refused(client, review_db):
    response = review(client, 1, "They asked for my social security number")
    assert response.status_code == 400 and response.json()["detail"] == BLOCKED_DETAIL
    assert review_db.posted == []


def test_must_have_both_met_first(client, review_db):
    review_db.check_error = "You can leave a review once you’ve both confirmed that you met up."
    response = review(client, 5)
    assert response.status_code == 400 and "both confirmed" in response.json()["detail"]
    assert review_db.posted == []


@pytest.mark.parametrize("payload", [{"rating": 0}, {"rating": 6}, {"rating": 5, "comment": "x" * 501}, {}])
def test_invalid_reviews_are_rejected(client, payload):
    response = client.post(f"/matches/{MATCH_ID}/review", json=payload, headers=auth())
    assert response.status_code == 422


def test_reviewing_requires_sign_in(client):
    assert client.post(f"/matches/{MATCH_ID}/review", json={"rating": 5}).status_code == 401
