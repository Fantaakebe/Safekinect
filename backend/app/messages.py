"""Sending chat messages. Every message passes the scam check before it's stored or delivered."""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.scam_check import BLOCKED_DETAIL, check_message
from app.supabase_api import call_rpc

router = APIRouter()


class SendMessageRequest(BaseModel):
    # The database enforces the same limits; these give a fast, friendly error.
    body: str = Field(min_length=1, max_length=2000)


class SendMessageResponse(BaseModel):
    status: Literal["delivered", "flagged", "blocked"]
    # The stored message (delivered or flagged). Missing when blocked.
    message: dict[str, Any] | None = None
    # Shown to the sender when their message was blocked.
    detail: str | None = None


@router.post("/matches/{match_id}/messages", response_model=SendMessageResponse)
async def send_message(
    match_id: str,
    request: SendMessageRequest,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SendMessageResponse:
    body = request.body.strip()
    # Cheap checks first (membership, messaging rule, rate limit), so nothing is sent to the AI layer
    # for someone who isn't allowed to message anyway. Raises a friendly 400 otherwise.
    await call_rpc(settings, "message_send_check", {"p_sender": user.id, "p_match": match_id}, use_service_key=True)

    result = await check_message(body, settings)
    stored = await call_rpc(
        settings,
        "post_message",
        {
            "p_sender": user.id,
            "p_match": match_id,
            "p_body": body,
            "p_status": result.status,
            "p_notice": result.notice,
            "p_reasons": result.categories,
            "p_source": result.source,
        },
        use_service_key=True,
    )
    if result.status == "blocked":
        # Stored for safety review, but never delivered and never returned.
        return SendMessageResponse(status="blocked", detail=BLOCKED_DETAIL)
    return SendMessageResponse(status=result.status, message=stored)
