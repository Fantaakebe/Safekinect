"""Small client for Supabase's REST API (PostgREST)."""

from typing import Any

import httpx
from fastapi import HTTPException, status

from app.config import Settings

# Our SQL functions raise this SQLSTATE with a message that's safe to show users.
USER_FACING_SQLSTATE = "SK400"


class SupabaseUnavailable(Exception):
    """Supabase couldn't be reached or returned an unexpected response."""


async def call_rpc(settings: Settings, function: str, args: dict[str, Any], *, access_token: str | None = None,
                   use_service_key: bool = False) -> Any:
    """Calls a Postgres function. Pass the user's access_token, or use_service_key for server-only functions."""
    base = settings.supabase_url.rstrip("/")
    if use_service_key:
        key = settings.supabase_service_role_key
        if not key:
            raise SupabaseUnavailable("SUPABASE_SERVICE_ROLE_KEY is not set")
        headers = {"apikey": key}
        # New-style secret keys (sb_secret_...) aren't JWTs and go only in the apikey header.
        if not key.startswith("sb_secret_"):
            headers["Authorization"] = f"Bearer {key}"
    else:
        headers = {"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {access_token}"}

    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(f"{base}/rest/v1/rpc/{function}", json=args, headers=headers)
    except httpx.HTTPError as e:
        raise SupabaseUnavailable(str(e)) from e

    if response.status_code >= 400:
        try:
            body = response.json()
        except ValueError:
            body = {}
        if body.get("code") == USER_FACING_SQLSTATE:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, body.get("message") or "Please check your details.")
        raise SupabaseUnavailable(f"{function} failed with HTTP {response.status_code}: {body}")

    try:
        return response.json() if response.content else None
    except ValueError as e:
        raise SupabaseUnavailable(f"{function} returned invalid JSON") from e
