from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    supabase_url: str
    # Public anon/publishable key. Requests are made with the *user's* token,
    # so row-level security still decides what they can see.
    supabase_anon_key: str
    # Only for older Supabase projects that sign tokens with a shared secret
    # (HS256). Newer projects use asymmetric keys fetched from JWKS instead.
    supabase_jwt_secret: str | None = None
    # Server-only key used for .edu / work email checks. NEVER put this in the app.
    supabase_service_role_key: str | None = None

    # Outgoing email for .edu / work email codes. With no SMTP host set, codes
    # are printed in this server's terminal (development only).
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    email_from: str = "SafeKinect <no-reply@safekinect.app>"

    # Optional AI layer of the scam-message check. Without a key, only the built-in rules run.
    # Only the message text is sent to Anthropic, never names, emails or ids.
    anthropic_api_key: str | None = None
    scam_check_model: str = "claude-haiku-5-5"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
