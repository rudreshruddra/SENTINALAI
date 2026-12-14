from functools import lru_cache
from pathlib import Path
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(str(PROJECT_DIR / ".env"), ".env"), extra="ignore")

    app_name: str = "ZolGuard"
    app_env: str = "development"
    postgres_url: str = Field(default=f"sqlite:///{BACKEND_DIR / 'sentinelai.db'}", validation_alias=AliasChoices("POSTGRES_URL", "DATABASE_URL"))
    jwt_secret: str = "development-only-change-me"
    access_token_days: int = 7

    ollama_base_url: str = ""
    ollama_model: str = "llama3.2:3b"
    openrouter_api_key: str | None = None
    openrouter_model: str = "openai/gpt-4.1-mini"

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174,http://localhost:8001,https://localhost,http://localhost,capacitor://localhost"
    frontend_url: str = "http://localhost:8001"
    frontend_dist: str = str(PROJECT_DIR / "frontend" / "dist")
    evidence_dir: str = str(BACKEND_DIR / "evidence")
    outbox_dir: str = str(BACKEND_DIR / "outbox")

    # Email delivery (Brevo / Resend HTTPS API or SMTP). When unset, emails write to outbox
    # and one-time codes are returned to the client in development.
    brevo_api_key: str = ""
    resend_api_key: str = ""
    mail_from: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_use_ssl: bool = False

    # Optional Firebase Phone Auth (Option 2: real SMS OTP when configured; Option 3 Email-Linked OTP always active)
    firebase_api_key: str = ""
    firebase_auth_domain: str = ""
    firebase_project_id: str = ""
    firebase_app_id: str = ""

    # Account policy
    admin_emails: str = ""                 # comma-separated; these accounts are platform admins
    allowed_email_domains: str = ""        # comma-separated allowlist, e.g. "company.com,gmail.com"; empty = any real domain
    check_email_deliverability: bool = True
    require_email_verification: bool | None = None  # default: required only when email provider is configured
    max_failed_logins: int = 5
    lockout_minutes: int = 15

    @property
    def effective_from(self) -> str:
        return (self.mail_from or self.smtp_from or self.smtp_user or "").strip()

    @property
    def smtp_configured(self) -> bool:
        return bool(
            (self.brevo_api_key and self.effective_from)
            or self.resend_api_key
            or (self.smtp_host and self.effective_from)
        )

    @property
    def verification_required(self) -> bool:
        return self.smtp_configured if self.require_email_verification is None else self.require_email_verification

    @property
    def admin_email_list(self) -> set[str]:
        return {item.strip().lower() for item in self.admin_emails.split(",") if item.strip()}

    @property
    def allowed_domain_list(self) -> set[str]:
        return {item.strip().lower().lstrip("@") for item in self.allowed_email_domains.split(",") if item.strip()}


@lru_cache
def get_settings() -> Settings:
    return Settings()
