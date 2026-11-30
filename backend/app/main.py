import logging
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.email_checks import router as email_checks_router
from app.messages import router as messages_router
from app.reviews import router as reviews_router
from app.supabase_api import SupabaseUnavailable, call_rpc

logger = logging.getLogger("safekinect")

app = FastAPI(title="SafeKinect API")
app.include_router(email_checks_router)
app.include_router(messages_router)
app.include_router(reviews_router)


@app.exception_handler(SupabaseUnavailable)
async def _supabase_unavailable(_: Request, exc: SupabaseUnavailable) -> JSONResponse:
    logger.warning("Supabase call failed: %s", exc)
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": "We couldn’t reach SafeKinect’s servers. Please try again in a moment."},
    )


@app.exception_handler(RequestValidationError)
async def _invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={"detail": "Some details look invalid. Please check them and try again."},
    )


@app.exception_handler(Exception)
async def _unexpected(_: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error", exc_info=exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "Something went wrong on our end. Please try again."},
    )


class MeResponse(BaseModel):
    id: str
    role: Literal["family", "sitter"]
    badges: list[str]
    profile_complete: bool
    # Straight from public.can_message() in the database.
    can_message: bool


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/me", response_model=MeResponse)
async def me(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> MeResponse:
    account = await call_rpc(settings, "get_my_account", {}, access_token=user.access_token)
    if not account:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "We couldn’t find your profile. Please contact support.")
    return MeResponse.model_validate(account)
