import asyncio
import logging
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware

from app.api.routes import (
    audit,
    auth,
    export,
    floor_plans,
    identification,
    locations,
    mcp,
    notifications,
    oauth,
    plants,
    reminders,
    sensors,
    share,
    sitter,
    statistics,
    tags,
    uploads,
    users,
    weather,
)
from app.api.routes import config as config_route
from app.api.routes import settings as settings_route
from app.core.audit_middleware import audit_middleware
from app.core.body_limit import BodySizeLimitMiddleware
from app.core.config import APP_VERSION, settings
from app.core.security import create_admin_user, require_read_access
from app.database import SessionLocal, init_db

# Load environment variables
load_dotenv()

# Configure logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

def check_secret_key() -> None:
    """Signed session tokens are only as strong as SECRET_KEY: refuse the example value,
    warn about short ones. AUTH_MODE=no signs nothing.

    An AUTH_MODE that is none of the three is refused first: a typo like "locla" used to
    skip this check and the session binding while password login kept working, so a
    forged token signed with the example key was accepted."""
    mode = (settings.AUTH_MODE or "").lower()
    if mode not in ("no", "local", "oidc"):
        raise RuntimeError(f"AUTH_MODE must be no, local or oidc, not {settings.AUTH_MODE!r}")
    if mode not in ("local", "oidc"):
        return
    secret = settings.SECRET_KEY or ""
    if secret.strip().lower() in ("", "change_me", "changeme", "secret"):
        raise RuntimeError("SECRET_KEY is unset or the example value. Set a random one: openssl rand -base64 48")
    if len(secret) < 32:
        logger.warning("SECRET_KEY is shorter than 32 characters. Use a random one: openssl rand -base64 48")


check_secret_key()

# Initialize database
init_db()
logger.debug("Database initialized.")

# Initialize FastAPI
@asynccontextmanager
async def lifespan(_app: FastAPI):
    startup_event()  # defined below
    yield


app = FastAPI(
    lifespan=lifespan,
    title="Plant Management API",
    version=APP_VERSION,
    docs_url="/api/docs" if settings.ENABLE_API_DOCS else None,
    redoc_url="/redoc" if settings.ENABLE_API_DOCS else None,
    openapi_url="/openapi.json" if settings.ENABLE_API_DOCS else None,
)

# Cap request bodies before multipart parsing spools them to disk.
app.add_middleware(BodySizeLimitMiddleware, max_bytes=settings.MAX_UPLOAD_MB * 1024 * 1024)

# CORS settings
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.DOMAIN],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Add SessionMiddleware BEFORE mounting routers
if settings.AUTH_MODE == "oidc":
    same_site_setting = "none" if "://" in settings.OIDC_PROVIDER_URL and not settings.DOMAIN.endswith(settings.OIDC_PROVIDER_URL.split("//")[1]) else "strict"

    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.SECRET_KEY,
        same_site=same_site_setting,
        max_age=3600,
        https_only=True,
    )

# Audit logging middleware (logs every write request as a baseline row)
app.middleware("http")(audit_middleware)

# Include routers
app.include_router(config_route.router, prefix="/api/config", tags=["Config"])
app.include_router(auth.router, prefix="/api/auth", tags=["Auth"])
# Collection data routers are gated as a whole so a new read route can't ship
# unauthenticated by forgetting a per-handler dependency. Writes are additionally
# checked by require_write_access on each handler.
collection_read_gate = [Depends(require_read_access)]
app.include_router(uploads.router, prefix="/api/uploads", tags=["Uploads"], dependencies=collection_read_gate)
app.include_router(plants.router, prefix="/api/plants", tags=["Plants"], dependencies=collection_read_gate)
app.include_router(users.router, prefix="/api/users", tags=["Users"])
app.include_router(audit.router, prefix="/api/audit", tags=["Audit"])
app.include_router(reminders.router, prefix="/api/reminders", tags=["Reminders"], dependencies=collection_read_gate)
app.include_router(identification.router, prefix="/api/identification", tags=["Identification"], dependencies=collection_read_gate)
app.include_router(statistics.router, prefix="/api/statistics", tags=["Statistics"], dependencies=collection_read_gate)
app.include_router(tags.router, prefix="/api/tags", tags=["Tags"], dependencies=collection_read_gate)
if settings.ENABLE_LOCATIONS:
    app.include_router(locations.router, prefix="/api/locations", tags=["Locations"], dependencies=collection_read_gate)
app.include_router(share.router, prefix="/api/share", tags=["Share"])
app.include_router(weather.router, prefix="/api/weather", tags=["Weather"])
# Members-only and switchable at runtime (admin setting), see floor_plans.require_floor_plans.
app.include_router(floor_plans.router, prefix="/api/floor-plans", tags=["Floor plans"])
app.include_router(settings_route.router, prefix="/api/settings", tags=["Settings"])
app.include_router(notifications.router, prefix="/api/notifications", tags=["Notifications"])
app.include_router(export.router, prefix="/api/export", tags=["Export"])
# Readings come in with SENSOR_TOKEN (not a session); reading them back is gated per route.
app.include_router(sensors.router, prefix="/api/sensors", tags=["Sensors"])
# Sitter links: managed by members; the link itself is public, its token the only key.
app.include_router(sitter.manage_router, prefix="/api/sitter-links", tags=["Sitter"])
app.include_router(sitter.public_router, prefix="/api/sitter", tags=["Sitter"])
# MCP for external AI clients, authorized through Pflanzn's own OAuth server. Both
# answer 404 unless MCP_ENABLED (and AI_ENABLED); OAuth also needs AUTH_MODE != no.
app.include_router(mcp.router, prefix="/mcp", tags=["MCP"])
# The pre-2.1 path, so existing connections keep working.
app.include_router(mcp.router, prefix="/api/mcp", tags=["MCP"], include_in_schema=False)
app.include_router(oauth.router, prefix="/api/oauth", tags=["OAuth"])
app.include_router(oauth.well_known_router, tags=["OAuth"])

@app.get("/")
def root():
    logger.debug("Root endpoint accessed.")
    return {"message": "Welcome to the Plant Management API!"}

async def _weather_check_loop():
    """Background loop that periodically checks weather and auto-waters plants."""
    interval_seconds = settings.WEATHER_CHECK_INTERVAL_HOURS * 3600
    while True:
        await asyncio.sleep(interval_seconds)
        try:
            db = SessionLocal()
            try:
                from app.services.weather_service import check_and_auto_water
                check_and_auto_water(db)
            finally:
                db.close()
        except Exception as e:
            logger.error(f"Weather check loop error: {e}")


async def _notification_loop():
    """Sends due reminders and the daily watering digest through Apprise, once a minute."""
    from app.services import notifications as notification_service

    while True:
        await asyncio.sleep(60)
        try:
            db = SessionLocal()
            try:
                # Blocking HTTP and DB calls: off the event loop.
                await asyncio.to_thread(notification_service.run_once, db)
            finally:
                db.close()
        except Exception as e:
            logger.error(f"Notification loop error ({type(e).__name__}): {e}")


def startup_event():
    if settings.AUTH_MODE == "local":
        create_admin_user()

    if settings.APPRISE_URL:
        from app.services.notifications import configured as notifications_configured

        asyncio.get_event_loop().create_task(_notification_loop())
        if notifications_configured():
            logger.info("Notifications through Apprise enabled")
        else:
            logger.info("APPRISE_URL is set, but neither APPRISE_KEY nor APPRISE_URLS: no notifications are sent")

    if settings.WEATHER_ENABLED:
        asyncio.get_event_loop().create_task(_weather_check_loop())
        logger.info(
            f"Weather auto-watering enabled (interval: {settings.WEATHER_CHECK_INTERVAL_HOURS}h)"
        )
