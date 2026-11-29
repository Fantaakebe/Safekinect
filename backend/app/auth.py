"""Verifies the Supabase access token sent by the mobile app."""

from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings, get_settings

_bearer = HTTPBearer(auto_error=False)

SIGN_IN_AGAIN = "Your session has expired. Please sign in again."


@dataclass(frozen=True)
class CurrentUser:
    id: str
    access_token: str


@lru_cache
def _jwks_client(supabase_url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json", cache_keys=True)


def decode_access_token(token: str, settings: Settings) -> dict:
    """Returns the token's claims, or raises jwt.PyJWTError if it isn't valid."""
    algorithm = jwt.get_unverified_header(token).get("alg")
    options = {"require": ["exp", "sub"]}
    issuer = f"{settings.supabase_url.rstrip('/')}/auth/v1"

    if algorithm == "HS256":
        if not settings.supabase_jwt_secret:
            raise jwt.InvalidAlgorithmError("HS256 tokens need SUPABASE_JWT_SECRET to be set")
        key = settings.supabase_jwt_secret
        algorithms = ["HS256"]
    else:
        key = _jwks_client(settings.supabase_url).get_signing_key_from_jwt(token).key
        algorithms = ["ES256", "RS256"]

    return jwt.decode(token, key, algorithms=algorithms, audience="authenticated", issuer=issuer, options=options)


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CurrentUser:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Please sign in to continue.")
    try:
        claims = decode_access_token(credentials.credentials, settings)
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, SIGN_IN_AGAIN) from None
    return CurrentUser(id=claims["sub"], access_token=credentials.credentials)
