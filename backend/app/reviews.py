"""Leaving a review after a meet-up. Comments are public, so they're checked before they're stored:

* Contact details (phone numbers, emails, links, street addresses, @handles) are refused: profiles never
  show contact info, and a public review must not become a way around that.
* The chat scam check runs too: anything it would block is refused, and anything it would flag waits
  for an admin to approve it before it appears on the profile.
"""

import re
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.scam_check import check_message
from app.supabase_api import call_rpc

router = APIRouter()

CONTACT_DETAIL = (
    "Reviews are public, so please leave out phone numbers, emails, links, addresses and social media handles."
)
BLOCKED_DETAIL = "Please remove personal or financial details from your review and try again."
PENDING_DETAIL = "Thanks! Your review will appear on their profile once our team has checked it."

_STREET_WORDS = (
    r"st|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|way|ct|court|pl|place|ter|terrace|"
    r"sq|square|pkwy|parkway|hwy|highway"
)
_CONTACT_PATTERNS = [
    re.compile(r"[\w.+-]+@[\w-]+\.[a-z]{2,}", re.I),  # email
    re.compile(r"(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)"),  # US phone number
    re.compile(r"https?://|www\.|\b[\w-]+\.(?:com|net|org|io|co|me|ly|app|us|gl|link)\b", re.I),  # link
    re.compile(rf"\b\d{{1,5}}\s+(?:[a-z]+\s+){{1,3}}(?:{_STREET_WORDS})\b\.?", re.I),  # street address
    re.compile(r"(?<![\w.])@[a-z0-9_.]{3,}", re.I),  # social media handle
]


def has_contact_info(text: str) -> bool:
    return any(p.search(text) for p in _CONTACT_PATTERNS)


class ReviewRequest(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=500)


class ReviewResponse(BaseModel):
    status: Literal["visible", "pending"]
    review: dict[str, Any]
    # Shown to the reviewer when the review waits for admin approval.
    detail: str | None = None


@router.post("/matches/{match_id}/review", response_model=ReviewResponse)
async def submit_review(
    match_id: str,
    request: ReviewRequest,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ReviewResponse:
    comment = (request.comment or "").strip() or None
    # Cheap checks first: membership, both confirmed they met, account not on hold. Friendly 400 otherwise.
    await call_rpc(settings, "review_check", {"p_reviewer": user.id, "p_match": match_id}, use_service_key=True)

    status: Literal["visible", "pending"] = "visible"
    reasons: list[str] = []
    if comment:
        if has_contact_info(comment):
            raise HTTPException(status_code=400, detail=CONTACT_DETAIL)
        result = await check_message(comment, settings)
        if result.status == "blocked":
            raise HTTPException(status_code=400, detail=BLOCKED_DETAIL)
        if result.status == "flagged":
            status, reasons = "pending", result.categories

    stored = await call_rpc(
        settings,
        "post_review",
        {
            "p_reviewer": user.id,
            "p_match": match_id,
            "p_rating": request.rating,
            "p_comment": comment,
            "p_status": status,
            "p_reasons": reasons,
        },
        use_service_key=True,
    )
    return ReviewResponse(status=status, review=stored, detail=PENDING_DETAIL if status == "pending" else None)
