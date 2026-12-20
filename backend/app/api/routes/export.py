"""Download the whole collection as a ZIP (admin-only; open in AUTH_MODE=no)."""
import os

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from app.core.audit import record_audit
from app.core.security import require_admin_write
from app.database import get_db
from app.services.export import build_export
from app.utils.time import utcnow

router = APIRouter()


@router.get("")
def export_collection(
    request: Request,
    photos: bool = Query(True, description="Include the photos (largest stored size)"),
    db: Session = Depends(get_db),
    user=Depends(require_admin_write),
):
    # A plain def: FastAPI runs it in its thread pool, so a large export doesn't block the loop.
    path, counts = build_export(db, photos)
    # A GET isn't audited by the middleware, but a full export is worth a line in the log.
    record_audit(
        request,
        action="export",
        entity_type="export",
        user_id=getattr(user, "id", None),
        username=getattr(user, "username", None),
        status_code=200,
        details=counts,
    )
    filename = f"pflanzn-export-{utcnow():%Y-%m-%d}.zip"
    return FileResponse(
        path,
        media_type="application/zip",
        filename=filename,
        background=BackgroundTask(os.unlink, path),
    )
