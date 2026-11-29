""".edu (sitters) and work email (families) verification by 6-digit code."""

import hashlib
import logging
import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.email_sender import EmailSender, EmailSendFailed, get_email_sender
from app.supabase_api import call_rpc

logger = logging.getLogger("safekinect")
router = APIRouter(prefix="/verifications/email", tags=["verification"])

Kind = Literal["edu", "work"]

# Personal email providers don't prove where someone works.
FREE_EMAIL_DOMAINS = frozenset({
    "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
    "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.us", "mail.com",
    "yandex.com", "zoho.com", "comcast.net", "verizon.net", "att.net", "fastmail.com", "hey.com",
})


def email_problem(kind: Kind, email: str) -> str | None:
    """Returns a user-facing reason the email can't be used for this check, or None if it's fine."""
    email = email.strip().lower()
    local, _, domain = email.partition("@")
    if not local or "." not in domain or " " in email or len(email) > 254:
        return "Please enter a valid email address."
    if kind == "edu":
        if not domain.endswith(".edu"):
            return "Please use your school email address ending in .edu."
    else:
        if domain.endswith(".edu"):
            return "Please use your work email. School emails can’t be used for this check."
        if domain in FREE_EMAIL_DOMAINS:
            return "Please use your work email, not a personal address like Gmail or Yahoo."
    return None


def hash_code(user_id: str, kind: Kind, code: str) -> str:
    return hashlib.sha256(f"{user_id}:{kind}:{code}".encode()).hexdigest()


def mask(email: str) -> str:
    local, _, domain = email.partition("@")
    return f"{local[:1]}***@{domain}"


class StartRequest(BaseModel):
    kind: Kind
    email: str = Field(max_length=254)


class ConfirmRequest(BaseModel):
    kind: Kind
    code: str = Field(pattern=r"^\d{6}$")


LABELS = {"edu": "student", "work": "work"}


@router.post("/start")
async def start(
    body: StartRequest,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
    sender: Annotated[EmailSender, Depends(get_email_sender)],
) -> dict[str, str]:
    email = body.email.strip().lower()
    if problem := email_problem(body.kind, email):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, problem)

    code = f"{secrets.randbelow(1_000_000):06d}"
    await call_rpc(
        settings, "create_email_check",
        {"p_user": user.id, "p_kind": body.kind, "p_email": email, "p_code_hash": hash_code(user.id, body.kind, code)},
        use_service_key=True,
    )
    try:
        await sender.send(
            to=email,
            subject=f"Your SafeKinect {LABELS[body.kind]} email code",
            body=f"Your SafeKinect verification code is {code}.\n\nIt expires in 15 minutes. "
                 "If you didn’t request this, you can ignore this email.",
        )
    except EmailSendFailed:
        logger.exception("Sending verification email failed")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            "We couldn’t send the email right now. Please try again in a few minutes.") from None
    return {"message": f"We sent a 6-digit code to {mask(email)}. It expires in 15 minutes."}


@router.post("/confirm")
async def confirm(
    body: ConfirmRequest,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, bool]:
    verified = await call_rpc(
        settings, "confirm_email_check",
        {"p_user": user.id, "p_kind": body.kind, "p_code_hash": hash_code(user.id, body.kind, body.code)},
        use_service_key=True,
    )
    if verified is not True:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That code isn’t right. Please check it and try again.")
    return {"verified": True}
