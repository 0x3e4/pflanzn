from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import APP_VERSION, LLM_PROVIDERS, settings
from app.database import get_db
from app.schemas import AppConfigResponse, LlmProviderInfo
from app.services import app_settings, care_schedule

router = APIRouter()


@router.get("", response_model=AppConfigResponse)
def get_app_config(db: Session = Depends(get_db)):
    """Runtime configuration consumed by the frontend on startup.

    Unauthenticated on purpose so the SPA can bootstrap before the user is known.
    """
    return AppConfigResponse(
        version=APP_VERSION,
        tz=settings.TZ,
        locale=settings.LOCALE,
        auth_mode=settings.AUTH_MODE,
        show_protected_view=settings.SHOW_PROTECTED_VIEW,
        enable_locations=settings.ENABLE_LOCATIONS,
        # Empty when text generation is off, so the frontend hides every LLM button.
        llm_provider=(settings.LLM_PROVIDER or "") if settings.llm_available else "",
        llm_providers=[
            LlmProviderInfo(
                id=pid,
                label=LLM_PROVIDERS.get(pid, (None, pid))[1],
                model=settings.llm_model_name(pid),
            )
            for pid in settings.llm_providers
        ],
        ai_enabled=settings.AI_ENABLED,
        identification_enabled=settings.identification_available,
        mcp_enabled=settings.mcp_available,
        mcp_auth=settings.mcp_auth,
        mcp_login=(settings.MCP_LOGIN_PROVIDER or "").lower() or "app",
        floor_plans_enabled=app_settings.floor_plans_enabled(db),
        winter_months=list(care_schedule.winter_months(db)),
        domain=settings.DOMAIN or "",
        oidc_name=settings.OIDC_NAME or "",
    )
