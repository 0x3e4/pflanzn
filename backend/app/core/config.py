import os
import tomllib
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


def _read_app_version() -> str:
    """pyproject.toml is the single source of truth — it's what gets bumped on release.
    The image installs with --no-root, so package metadata isn't available."""
    try:
        with open(Path(__file__).resolve().parents[2] / "pyproject.toml", "rb") as f:
            return tomllib.load(f)["tool"]["poetry"]["version"]
    except (OSError, KeyError, tomllib.TOMLDecodeError):
        return "unknown"


APP_VERSION = _read_app_version()


def _truthy(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def _env(*names: str, default: str = "") -> str:
    """First non-empty match among candidate env var names."""
    for name in names:
        value = os.getenv(name)
        if value is not None and value != "":
            return value
    return default


def _detect_llm_provider() -> str:
    """Pick the LLM provider based on which credentials are configured.

    Priority: openai > claude > mistralai > huggingface > ollama.
    Explicit LLM_PROVIDER env still wins when set (undocumented override).
    """
    explicit = _env("LLM_PROVIDER", "VITE_LLM_PROVIDER")
    if explicit:
        return explicit.lower()
    if os.getenv("OPENAI_API_KEY"):
        return "openai"
    if os.getenv("CLAUDE_API_KEY"):
        return "claude"
    if os.getenv("MISTRALAI_API_KEY"):
        return "mistralai"
    if os.getenv("HUGGINGFACE_API_KEY"):
        return "huggingface"
    if os.getenv("OLLAMA_URL"):
        return "ollama"
    return ""


# Every provider Pflanzn can talk to, in the order the default is picked, with what
# configures it and how the UI names it.
LLM_PROVIDERS: dict[str, tuple[str, str]] = {
    # id: (env var that enables it, label)
    "openai": ("OPENAI_API_KEY", "OpenAI"),
    "claude": ("CLAUDE_API_KEY", "Claude"),
    "mistralai": ("MISTRALAI_API_KEY", "Mistral AI"),
    "huggingface": ("HUGGINGFACE_API_KEY", "Hugging Face"),
    "ollama": ("OLLAMA_URL", "Ollama"),
}


def _configured_llm_providers() -> list[str]:
    return [pid for pid, (env, _) in LLM_PROVIDERS.items() if os.getenv(env)]


class Settings(BaseSettings):
    # App display / feature config (exposed at /api/config)
    TZ: str = os.getenv("TZ", "UTC")
    LOCALE: str = _env("LOCALE", "VITE_LOCALE", default="en-US")
    AUTH_MODE: str = _env("AUTH_MODE", "VITE_AUTH_MODE", default="no")
    SHOW_PROTECTED_VIEW: bool = _truthy(_env("SHOW_PROTECTED_VIEW", "VITE_SHOW_PROTECTED_VIEW"), default=True)
    ENABLE_LOCATIONS: bool = _truthy(
        _env("ENABLE_LOCATIONS", "VITE_ENABLE_LOCATIONS", "VITE_ENABLE_HERBALIST_LOCATIONS"),
        default=False,
    )
    LLM_PROVIDER: str = _detect_llm_provider()
    DOMAIN: str = _env("DOMAIN", "VITE_DOMAIN")
    OIDC_NAME: str = _env("OIDC_NAME", "VITE_OIDC_NAME")

    # Backend-only
    DB_HOST: str = os.getenv("DB_HOST", "localhost")
    DB_PORT: int = int(os.getenv("DB_PORT", 3306))
    DB_USER: str = os.getenv("DB_USER", "user")
    DB_PASSWORD: str = os.getenv("DB_PASSWORD", "password")
    DB_NAME: str = os.getenv("DB_NAME", "plants_db")
    SECRET_KEY: str = os.getenv("SECRET_KEY")
    ADMIN_USER: str = os.getenv("ADMIN_USER")
    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL")
    ADMIN_PASSWORD: str = os.getenv("ADMIN_PASSWORD")
    OIDC_PROVIDER_URL: str = os.getenv("OIDC_PROVIDER_URL")
    OIDC_CLIENT_ID: str = os.getenv("OIDC_CLIENT_ID")
    OIDC_CLIENT_SECRET: str = os.getenv("OIDC_CLIENT_SECRET")
    OIDC_REQUIRE_VERIFIED_EMAIL: bool = _truthy(os.getenv("OIDC_REQUIRE_VERIFIED_EMAIL"), default=True)
    REDIS_URL: str = os.getenv("REDIS_URL", "localhost")
    PLANTNET_API_KEY: str = os.getenv("PLANTNET_API_KEY")
    PLANTNET_LANGUAGE: str = os.getenv("PLANTNET_LANGUAGE", "en")
    # Identifications per day the API key allows (500 on Pl@ntNet's free plan); only for display.
    PLANTNET_DAILY_LIMIT: int = int(os.getenv("PLANTNET_DAILY_LIMIT") or 500)
    LLM_LANGUAGE: str = os.getenv("LLM_LANGUAGE", "german")
    HUGGINGFACE_API_KEY: str = os.getenv("HUGGINGFACE_API_KEY")
    HUGGINGFACE_MODEL_NAME: str = os.getenv("HUGGINGFACE_MODEL_NAME")
    MISTRALAI_API_KEY: str = os.getenv("MISTRALAI_API_KEY")
    MISTRALAI_API_URL: str = os.getenv("MISTRALAI_API_URL")
    MISTRALAI_MODEL_NAME: str = os.getenv("MISTRALAI_MODEL_NAME")
    OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY")
    OPENAI_MODEL_NAME: str = os.getenv("OPENAI_MODEL_NAME", "gpt-4-turbo")
    CLAUDE_API_KEY: str = os.getenv("CLAUDE_API_KEY")
    CLAUDE_MODEL_NAME: str = os.getenv("CLAUDE_MODEL_NAME", "claude-opus-4-20250514")
    # low / medium / high / xhigh / max; empty = the model's default (medium on Claude Opus 5.5).
    CLAUDE_EFFORT: str = os.getenv("CLAUDE_EFFORT", "")
    OLLAMA_URL: str = os.getenv("OLLAMA_URL")
    OLLAMA_MODEL_NAME: str = os.getenv("OLLAMA_MODEL_NAME")
    OPENWEATHERMAP_API_KEY: str = os.getenv("OPENWEATHERMAP_API_KEY", "")
    WEATHER_CHECK_INTERVAL_HOURS: int = int(os.getenv("WEATHER_CHECK_INTERVAL_HOURS", "1"))
    WEATHER_RAINFALL_THRESHOLD_MM: float = float(os.getenv("WEATHER_RAINFALL_THRESHOLD_MM", "1.0"))
    WEATHER_ENABLED: bool = _truthy(os.getenv("WEATHER_ENABLED"), default=True)
    # AI master switch: off disables LLM text generation, PlantNet identification and MCP.
    AI_ENABLED: bool = _truthy(os.getenv("AI_ENABLED"), default=True)
    LLM_ENABLED: bool = _truthy(os.getenv("LLM_ENABLED"), default=True)
    # Claude and OpenAI: the care helper may search the web (Claude also reads pages); costs extra.
    CARE_WEB_SEARCH: bool = _truthy(os.getenv("CARE_WEB_SEARCH"), default=True)
    # MCP exposes the collection to external AI clients (Claude etc.); opt-in.
    MCP_ENABLED: bool = _truthy(os.getenv("MCP_ENABLED"), default=False)
    # Optional external OAuth server for MCP (e.g. authentik); empty = Pflanzn's built-in one.
    MCP_OAUTH_ISSUER: str = os.getenv("MCP_OAUTH_ISSUER", "")
    MCP_OAUTH_AUDIENCE: str = os.getenv("MCP_OAUTH_AUDIENCE", "")
    # Optional separate sign-in for the built-in MCP OAuth server: "oidc" or "github".
    MCP_LOGIN_PROVIDER: str = os.getenv("MCP_LOGIN_PROVIDER", "")
    MCP_LOGIN_NAME: str = os.getenv("MCP_LOGIN_NAME", "")
    MCP_LOGIN_OIDC_URL: str = os.getenv("MCP_LOGIN_OIDC_URL", "")
    MCP_LOGIN_CLIENT_ID: str = os.getenv("MCP_LOGIN_CLIENT_ID", "")
    MCP_LOGIN_CLIENT_SECRET: str = os.getenv("MCP_LOGIN_CLIENT_SECRET", "")
    # Notifications through an Apprise API server; off while APPRISE_URL is empty.
    APPRISE_URL: str = os.getenv("APPRISE_URL", "")
    # Either a configuration key stored in Apprise ...
    APPRISE_KEY: str = os.getenv("APPRISE_KEY", "")
    APPRISE_TAG: str = os.getenv("APPRISE_TAG", "")
    # ... or the notification URLs themselves (comma or space separated).
    APPRISE_URLS: str = os.getenv("APPRISE_URLS", "")
    # Soil sensors (Home Assistant & co.) post readings with this bearer token; empty: no sensors.
    SENSOR_TOKEN: str = os.getenv("SENSOR_TOKEN", "")
    AUDIT_ENABLED: bool = _truthy(os.getenv("AUDIT_ENABLED"), default=True)
    # Largest accepted request body (uploads), enforced before the body is parsed.
    MAX_UPLOAD_MB: int = int(os.getenv("MAX_UPLOAD_MB") or 30)
    # Swagger UI, ReDoc and the OpenAPI schema map the whole API surface; off unless asked for.
    ENABLE_API_DOCS: bool = _truthy(os.getenv("ENABLE_API_DOCS"), default=False)
    BASE_DIR: str = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    UPLOAD_FOLDER: str = os.path.join(BASE_DIR, "uploads")

    @property
    def llm_available(self) -> bool:
        """LLM text generation is on and a provider is configured."""
        return self.AI_ENABLED and self.LLM_ENABLED and bool(self.LLM_PROVIDER)

    @property
    def llm_providers(self) -> list[str]:
        """Every provider with credentials, the default (LLM_PROVIDER) first. Empty when
        text generation is off. The user picks one of these per request."""
        if not self.llm_available:
            return []
        configured = _configured_llm_providers()
        default = (self.LLM_PROVIDER or "").lower()
        if default and default not in configured:
            configured.insert(0, default)  # explicit LLM_PROVIDER without a known key var
        return [default] + [p for p in configured if p != default] if default else configured

    def llm_model_name(self, provider: str) -> str:
        return {
            "openai": self.OPENAI_MODEL_NAME,
            "claude": self.CLAUDE_MODEL_NAME,
            "mistralai": self.MISTRALAI_MODEL_NAME,
            "huggingface": self.HUGGINGFACE_MODEL_NAME,
            "ollama": self.OLLAMA_MODEL_NAME,
        }.get(provider) or ""

    @property
    def identification_available(self) -> bool:
        """PlantNet species identification is on and has an API key."""
        return self.AI_ENABLED and bool(self.PLANTNET_API_KEY)

    @property
    def mcp_available(self) -> bool:
        return self.AI_ENABLED and self.MCP_ENABLED

    @property
    def mcp_auth(self) -> str:
        """How MCP clients authenticate: "external", "builtin", or "none" (AUTH_MODE=no)."""
        if self.MCP_OAUTH_ISSUER:
            return "external"
        return "none" if self.AUTH_MODE.lower() == "no" else "builtin"

    @property
    def public_base_url(self) -> str:
        return (self.DOMAIN or "").rstrip("/")

    model_config = SettingsConfigDict(env_file=".env")

settings = Settings()
