import json
import logging
import os
import traceback
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from zoneinfo import ZoneInfo

import pillow_heif
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from PIL import Image, ImageOps
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.core.features import llm_provider_choice, require_identification, require_llm
from app.core.security import require_write_access
from app.database import get_db
from app.models import (
    Plant,
    PlantCareAdvice,
    PlantCareEvent,
    PlantFertilizing,
    PlantIdentification,
    PlantImage,
    PlantNote,
    PlantWatering,
    Tag,
    User,
    WeatherConfig,
    plant_tag_association,
)
from app.schemas import (
    ArchiveRequest,
    PlantCareAdviceResponse,
    PlantCareEventCreate,
    PlantCareEventResponse,
    PlantCreate,
    PlantFertilizingCreate,
    PlantFertilizingResponse,
    PlantIdentificationResponse,
    PlantImageResponse,
    PlantNoteCreate,
    PlantNoteResponse,
    PlantResponse,
    PlantUpdate,
    PlantWateringCreate,
    PlantWateringResponse,
    TagResponse,
    WateringBulkDeleteRequest,
    WateringBulkDeleteResponse,
    WateringListItemResponse,
    WateringListPaginatedResponse,
    WateringSnooze,
)
from app.services import care_schedule, plant_reference
from app.services import sensors as sensor_service
from app.services.llm_client import LLMClient
from app.services.plantnet import PlantNetError, PlantNetQuotaError, identify_species_via_plantnet, quota_status
from app.utils.errors import public_error
from app.utils.time import as_naive_utc, utcnow
from app.utils.uploads import IMAGE_VARIANTS, MAX_PHOTO_PIXELS, UploadRejected, open_upload_image
from app.utils.uploads import generate_image_variants as _generate_image_variants
from app.utils.watering_hint import (
    split_days_marker,
    split_watering_amount,
    split_watering_interval,
    split_yes_no_marker,
)

# Configure logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

PLANT_FOLDER = os.path.join(settings.UPLOAD_FOLDER, "plants")
IDENTIFICATION_FOLDER = os.path.join(settings.UPLOAD_FOLDER, "identifications")

os.makedirs(PLANT_FOLDER, exist_ok=True)
os.makedirs(IDENTIFICATION_FOLDER, exist_ok=True)

pillow_heif.register_heif_opener()

load_dotenv()
LOCAL_TZ = settings.TZ
tz = ZoneInfo(LOCAL_TZ)

# What the activity feed can be filtered by; "watering" is by hand, "rain" by the weather check.
ACTIVITY_TYPES = {"watering", "rain", "fertilizing", "care_event", "image_upload", "note", "care_advice"}


def _utc_iso(value: Optional[datetime]) -> Optional[str]:
    """A naive UTC timestamp as ISO with Z, so the browser doesn't read it as local time."""
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")

def _resolve_image_file(image_path: str) -> Optional[str]:
    """Resolve a stored image_path to an existing file on disk.

    Images are stored as extensionless base paths (e.g. ``plants/<uuid>``) with
    WebP variants beside them. Legacy records point straight at a single file.
    """
    base_path = os.path.join(settings.UPLOAD_FOLDER, image_path)
    original_variant = f"{base_path}_original.webp"
    if os.path.exists(original_variant):
        return original_variant
    if os.path.exists(base_path):
        return base_path
    return None


def _to_jpeg_for_plantnet(source_path: str, base_name: str) -> str:
    """Normalize any PIL-readable image to a JPEG that Pl@ntNet accepts."""
    jpeg_path = os.path.join(IDENTIFICATION_FOLDER, f"{base_name}.jpg")
    with Image.open(source_path) as img:
        img = ImageOps.exif_transpose(img)
        img = img.convert("RGB")
        img.save(jpeg_path, format="JPEG", optimize=True, quality=85)
    return jpeg_path


def _delete_image_files(image_path: str) -> None:
    """Delete all image variants (new WebP format) and legacy single file."""
    base_path = os.path.join(settings.UPLOAD_FOLDER, image_path)
    # New variant format
    for suffix in IMAGE_VARIANTS:
        variant_path = f"{base_path}_{suffix}.webp"
        if os.path.exists(variant_path):
            os.remove(variant_path)
    # Legacy single file (e.g. plants/uuid.jpg)
    if os.path.exists(base_path):
        os.remove(base_path)


router = APIRouter()


class PlantTagsUpdate(BaseModel):
    tag_ids: List[int]


@router.post("/", response_model=PlantResponse)
def create_plant(plant_data: PlantCreate, db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    new_plant = Plant(
        name=plant_data.name,
        species=plant_data.species if plant_data.species else None,
        is_outdoor=plant_data.is_outdoor or False,
        reaches_rain=plant_data.reaches_rain or False,
        watering_interval_days=plant_data.watering_interval_days,
        watering_amount=plant_data.watering_amount,
        winter_watering_interval_days=plant_data.winter_watering_interval_days,
        fertilizing_interval_days=plant_data.fertilizing_interval_days,
        fertilize_in_winter=plant_data.fertilize_in_winter,
        toxic_to_pets=plant_data.toxic_to_pets,
        toxic_to_people=plant_data.toxic_to_people,
        sensor_id=(plant_data.sensor_id or "").strip() or None,
        moisture_min=plant_data.moisture_min,
    )
    db.add(new_plant)
    db.commit()
    db.refresh(new_plant)
    return new_plant

# Plant columns the list summary passes through unchanged (care schedule and plant facts).
PLANT_CARE_FIELDS = (
    "winter_watering_interval_days",
    "watering_snoozed_until",
    "fertilizing_interval_days",
    "fertilize_in_winter",
    "toxic_to_pets",
    "toxic_to_people",
    "sensor_id",
    "moisture_min",
    "moisture",
    "moisture_at",
)


def _local(value):
    return value.replace(tzinfo=timezone.utc).astimezone(tz) if value else None


def _plant_summaries(db: Session) -> List[PlantResponse]:
    """What list pages need, without every watering, fertilizing, note and care advice text:
    those grow with each plant's history and made the list heavier every week."""
    plants = db.query(Plant).options(selectinload(Plant.images), selectinload(Plant.tags)).all()
    waterings = dict(
        (pid, (last, count))
        for pid, last, count in db.query(
            PlantWatering.plant_id, func.max(PlantWatering.watered_at), func.count(PlantWatering.id)
        ).group_by(PlantWatering.plant_id)
    )
    fertilizings = dict(
        (pid, (last, count))
        for pid, last, count in db.query(
            PlantFertilizing.plant_id, func.max(PlantFertilizing.fertilized_at), func.count(PlantFertilizing.id)
        ).group_by(PlantFertilizing.plant_id)
    )
    result = []
    for plant in plants:
        last_watered, watering_count = waterings.get(plant.id, (None, 0))
        last_fertilized, fertilizing_count = fertilizings.get(plant.id, (None, 0))
        result.append(
            PlantResponse(
                id=plant.id,
                name=plant.name,
                species=plant.species,
                description=plant.description,
                images=[
                    PlantImageResponse(id=i.id, image_path=i.image_path, uploaded_at=_local(i.uploaded_at))
                    for i in plant.images
                ],
                tags=[TagResponse.model_validate(t) for t in plant.tags],
                last_watered=_local(last_watered),
                last_fertilized=_local(last_fertilized),
                watering_count=watering_count,
                fertilizing_count=fertilizing_count,
                is_archived=plant.is_archived,
                archive_reason=plant.archive_reason,
                is_outdoor=plant.is_outdoor,
                reaches_rain=plant.reaches_rain,
                weather_config_id=plant.weather_config_id,
                watering_interval_days=plant.watering_interval_days,
                watering_amount=plant.watering_amount,
                **{field: getattr(plant, field) for field in PLANT_CARE_FIELDS},
            )
        )
    return result


@router.get("/", response_model=List[PlantResponse])
def get_all_plants(
    summary: bool = Query(False, description="Leave out the history lists; give counts instead."),
    db: Session = Depends(get_db),
):
    if summary:
        return _plant_summaries(db)
    plants = db.query(Plant).all()

    for plant in plants:
        if plant.waterings:
            plant.last_watered = max(watering.watered_at for watering in plant.waterings)
            plant.last_watered = plant.last_watered.replace(tzinfo=timezone.utc).astimezone(tz)
        else:
            plant.last_watered = None

        if plant.fertilizings:
            plant.last_fertilized = max(f.fertilized_at for f in plant.fertilizings)
            plant.last_fertilized = plant.last_fertilized.replace(tzinfo=timezone.utc).astimezone(tz)
        else:
            plant.last_fertilized = None

    return plants

@router.get("/identifications", response_model=List[PlantIdentificationResponse])
def get_identifications(
    db: Session = Depends(get_db),
    user_id: Optional[int] = Query(None),
    session_id: Optional[str] = Query(None),
    is_primary: Optional[bool] = Query(None),
):
    query = db.query(PlantIdentification)

    if user_id is not None:
        query = query.filter(PlantIdentification.user_id == user_id)
    if session_id is not None:
        query = query.filter(PlantIdentification.session_id == session_id)
    if is_primary is not None:
        query = query.filter(PlantIdentification.is_primary == is_primary)

    results = query.order_by(PlantIdentification.identified_at.desc()).all()

    # Convert JSON string to list for `result_images`
    for r in results:
        if r.result_images:
            try:
                r.result_images = json.loads(r.result_images)
            except (json.JSONDecodeError, TypeError):
                r.result_images = []

    return results

@router.delete("/identifications/{identification_id}")
def delete_identification(
    identification_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    target = db.query(PlantIdentification).filter(PlantIdentification.id == identification_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Identification not found")

    session_rows = db.query(PlantIdentification).filter(PlantIdentification.session_id == target.session_id).all()
    if not session_rows:
        raise HTTPException(status_code=404, detail="Identification session not found")

    image_paths = {entry.image_path for entry in session_rows if entry.image_path}
    deleted_count = len(session_rows)

    for entry in session_rows:
        db.delete(entry)

    db.commit()

    for image_path in image_paths:
        normalized_path = image_path.replace("\\", "/")
        if not normalized_path.startswith("identifications/"):
            continue

        has_references = db.query(PlantIdentification.id).filter(PlantIdentification.image_path == image_path).first()
        if has_references:
            continue

        absolute_image_path = os.path.join(settings.UPLOAD_FOLDER, image_path)
        if os.path.exists(absolute_image_path):
            try:
                os.remove(absolute_image_path)
            except OSError as exc:
                logger.warning(f"Failed to remove identification image '{absolute_image_path}': {exc}")

    return {"message": "Identification deleted successfully", "deleted_count": deleted_count}

@router.get("/{plant_id}", response_model=PlantResponse)
def get_plant(plant_id: int, db: Session = Depends(get_db)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    latest_watering = (
        db.query(PlantWatering)
        .filter(PlantWatering.plant_id == plant_id)
        .order_by(PlantWatering.watered_at.desc())
        .first()
    )

    latest_fertilizing = (
        db.query(PlantFertilizing)
        .filter(PlantFertilizing.plant_id == plant_id)
        .order_by(PlantFertilizing.fertilized_at.desc())
        .first()
    )

    # Compute last_watered/last_fertilized BEFORE in-place timezone conversion
    # to avoid double-conversion via SQLAlchemy identity map
    if latest_watering and latest_watering.watered_at:
        plant.last_watered = latest_watering.watered_at.replace(tzinfo=timezone.utc).astimezone(tz)
    else:
        plant.last_watered = None

    if latest_fertilizing and latest_fertilizing.fertilized_at:
        plant.last_fertilized = latest_fertilizing.fertilized_at.replace(tzinfo=timezone.utc).astimezone(tz)
    else:
        plant.last_fertilized = None

    for image in plant.images:
        image.uploaded_at = image.uploaded_at.replace(tzinfo=timezone.utc).astimezone(tz)

    for watering in plant.waterings:
        watering.watered_at = watering.watered_at.replace(tzinfo=timezone.utc).astimezone(tz)

    for fertilizing in plant.fertilizings:
        fertilizing.fertilized_at = fertilizing.fertilized_at.replace(tzinfo=timezone.utc).astimezone(tz)

    for advice in plant.care_advice:
        advice.generated_at = advice.generated_at.replace(tzinfo=timezone.utc).astimezone(tz)

    for note in plant.notes:
        note.created_at = note.created_at.replace(tzinfo=timezone.utc).astimezone(tz)

    plant.last_care = last_care_events(db, plant_id)

    return plant


def last_care_events(db: Session, plant_id: int) -> dict[str, datetime]:
    """The latest care event of each kind, in TZ: {"repotted": ..., "pruned": ...}."""
    rows = (
        db.query(PlantCareEvent.kind, func.max(PlantCareEvent.happened_at))
        .filter(PlantCareEvent.plant_id == plant_id)
        .group_by(PlantCareEvent.kind)
        .all()
    )
    return {
        kind: when.replace(tzinfo=timezone.utc).astimezone(tz)
        for kind, when in rows
        if isinstance(when, datetime)
    }

@router.put("/{plant_id}", response_model=PlantResponse)
def update_plant(plant_id: int, plant_data: PlantUpdate, db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    changes = plant_data.model_dump(exclude_unset=True)
    sensor_changed = "sensor_id" in changes and changes["sensor_id"] != plant.sensor_id
    for key, value in changes.items():
        logger.debug(f"Updating {key} to {value} for plant ID {plant_id}")
        setattr(plant, key, value)
    if sensor_changed:
        sensor_service.link_plant(db, plant)

    db.commit()
    db.refresh(plant)

    # Same shape as GET (last_watered etc.): the frontend replaces its copy with this.
    return get_plant(plant_id, db)

@router.delete("/{plant_id}")
def delete_plant(plant_id: int, db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    # Remove associated images from storage
    for image in plant.images:
        _delete_image_files(image.image_path)

    db.delete(plant)
    db.commit()
    return {"message": "Plant and associated images deleted successfully"}

@router.post("/{plant_id}/upload_image")
def upload_plant_image(
    plant_id: int,
    file: UploadFile = File(...),
    uploaded_at: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    logger.debug(f"Uploading image for plant ID {plant_id}...")

    base_name = str(uuid.uuid4())
    base_path = os.path.join(PLANT_FOLDER, base_name)

    try:
        contents = file.file.read()
        logger.debug(f"Uploaded file size: {len(contents)} bytes")
        file.file.close()

        # Size-checked before decoding; EXIF-rotated, RGB.
        img = open_upload_image(contents, MAX_PHOTO_PIXELS)
        _generate_image_variants(img, base_path)

        logger.debug(f"Image variants saved for plant {plant_id}.")

        timestamp = None
        if uploaded_at:
            try:
                timestamp = datetime.fromisoformat(uploaded_at)
            except ValueError:
                logger.warning(f"Invalid timestamp format: {uploaded_at}, using current UTC time")
                timestamp = utcnow()
        else:
            timestamp = utcnow()

    except UploadRejected as e:
        raise HTTPException(status_code=e.status_code, detail=e.detail)
    except Exception as e:
        logger.error(f"Error processing image: {e}")
        raise HTTPException(status_code=400, detail=public_error("Error processing image", e))

    relative_path = f"plants/{base_name}"
    plant_image = PlantImage(
        plant_id=plant_id,
        image_path=relative_path,
        uploaded_at=timestamp,
        user_id=(current_user.id if current_user else None),
    )
    db.add(plant_image)
    db.commit()
    db.refresh(plant_image)

    logger.info(f"Image variants saved at {base_path}")
    logger.info(f"Image record added to database: {relative_path}")

    return {"message": "Image uploaded successfully", "image_path": relative_path}

@router.get("/{plant_id}/images", response_model=List[PlantImageResponse])
def get_plant_images(plant_id: int, db: Session = Depends(get_db)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()

    for image in plant.images:
        image.uploaded_at = image.uploaded_at.replace(tzinfo=timezone.utc).astimezone(tz)

    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")
    return plant.images

@router.post("/{plant_id}/identify", dependencies=[Depends(require_identification)])
def identify_species(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()

    if not plant or not plant.images:
        raise HTTPException(status_code=404, detail="Plant or images not found")

    # Get latest image (sorted by uploaded_at)
    latest_image = sorted(plant.images, key=lambda img: img.uploaded_at, reverse=True)[0]
    source_path = _resolve_image_file(latest_image.image_path)

    if not source_path:
        raise HTTPException(status_code=404, detail="Image file not found")

    logger.info(f"Identifying plant from image: {os.path.basename(source_path)}")

    # Normalize to JPEG before sending to PlantNet — stored variants are WebP
    # and legacy records may be any PIL-readable format.
    jpeg_name = str(uuid.uuid4())
    try:
        jpeg_path = _to_jpeg_for_plantnet(source_path, jpeg_name)
    except Exception as e:
        logger.error(f"Error processing image: {str(e)}")
        raise HTTPException(status_code=400, detail=public_error("Error processing image", e))

    # Send request to Pl@ntNet API
    try:
        result = identify_species_via_plantnet(
            image_path=jpeg_path,
            mime_type="image/jpeg",
            filename=f"{jpeg_name}.jpg"
        )

        # Sort results by score in descending order and format as needed
        if "results" in result and len(result["results"]) > 0:
            sorted_results = sorted(result["results"], key=lambda x: x["score"], reverse=True)

            # Format the results to return the species and score
            species_data = []
            for res in sorted_results:
                scientific_name = res["species"].get("scientificNameWithoutAuthor", "Unknown")
                scientific_name_full = res["species"].get("scientificName")
                common_names = res["species"].get("commonNames", [])
                common_name = common_names[0] if common_names else "Unknown"

                images = [img["url"]["m"] for img in res.get("images", []) if "url" in img and "m" in img["url"]]

                species_data.append({
                    "scientific_name": scientific_name,
                    "scientific_name_full": scientific_name_full,
                    "common_name": common_name,
                    "score": f"{res['score'] * 100:.2f}",
                    "images": images
                })

            relative_path = latest_image.image_path
            session_id = str(uuid.uuid4())

            for i, species in enumerate(species_data):
                identification = PlantIdentification(
                    session_id=session_id,
                    user_id=None,
                    image_path=relative_path,
                    scientific_name=species["scientific_name"],
                    scientific_name_full=species["scientific_name_full"],
                    common_name=species["common_name"],
                    confidence_score=species["score"],
                    result_images=json.dumps(species["images"]),
                    is_primary=(i == 0)
                )
                db.add(identification)

            db.commit()

            return {"identified_species": species_data, "remaining_identifications": quota_status()["remaining"]}

        return {"identified_species": [], "message": "No species found"}

    except PlantNetQuotaError as e:
        raise HTTPException(status_code=429, detail=str(e))
    except PlantNetError as e:
        return {"identified_species": [], "message": str(e)}
    except Exception:
        logger.exception("Error identifying plant")
        return {"identified_species": [], "message": "Identification failed."}

    finally:
        if os.path.exists(jpeg_path):
            os.remove(jpeg_path)

    return {"message": "No species found"}

@router.post("/identify", dependencies=[Depends(require_identification)])
async def identify_species_from_image(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """
    Identify a plant species from an uploaded image using the Pl@ntNet API
    without saving it to the database.
    """
    logger.debug("Received request to identify plant from uploaded image.")

    try:
        # Read file content
        contents = await file.read()
        if not contents:
            logger.warning("Uploaded file is empty.")
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        logger.debug(f"Uploaded file: {file.filename}, Size: {len(contents)} bytes")

        # Convert file to image
        try:
            # Size-checked before decoding; EXIF-rotated, RGB.
            img = open_upload_image(contents, MAX_PHOTO_PIXELS)

            # Normalize to JPEG before sending to PlantNet — accept any
            # PIL-readable format (JPG, PNG, WebP, HEIC, …) and hand
            # PlantNet a uniform JPEG so we never have to guess what it
            # accepts.
            id_uuid = str(uuid.uuid4())
            filename = f"{id_uuid}.jpg"
            identification_file_path = os.path.join(IDENTIFICATION_FOLDER, filename)
            img.save(identification_file_path, format="JPEG", optimize=True, quality=85)
            mime_type = "image/jpeg"

            # Generate WebP variants for frontend serving
            base_path = os.path.join(IDENTIFICATION_FOLDER, id_uuid)
            _generate_image_variants(img, base_path)
            relative_path = os.path.join("identifications", id_uuid)
            logger.debug(f"Image saved to: {identification_file_path}")

        except HTTPException:
            raise
        except UploadRejected as e:
            raise HTTPException(status_code=e.status_code, detail=e.detail)
        except Exception as e:
            logger.error(f"Error processing image: {str(e)}")
            raise HTTPException(status_code=400, detail=public_error("Error processing image", e))

        # Send request to Pl@ntNet API
        logger.debug("Sending image to Pl@ntNet for identification...")
        try:
            result = identify_species_via_plantnet(
                image_path=identification_file_path,
                mime_type=mime_type,
                filename=file.filename or "uploaded_image"
            )
            logger.debug("Received response from Pl@ntNet API.")
        except PlantNetQuotaError as e:
            raise HTTPException(status_code=429, detail=str(e))
        except Exception as e:
            logger.error(f"Error contacting Pl@ntNet API: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to communicate with Pl@ntNet API.")

        # Process and sort results
        if "results" in result and len(result["results"]) > 0:
            sorted_results = sorted(result["results"], key=lambda x: x["score"], reverse=True)

            species_data = []
            for res in sorted_results:
                scientific_name = res["species"].get("scientificNameWithoutAuthor", "Unknown")
                scientific_name_full = res["species"].get("scientificName")
                common_names = res["species"].get("commonNames", [])
                common_name = common_names[0] if common_names else "Unknown"

                images = [img["url"]["m"] for img in res.get("images", []) if "url" in img and "m" in img["url"]]

                species_data.append({
                    "scientific_name": scientific_name,
                    "scientific_name_full": scientific_name_full,
                    "common_name": common_name,
                    "score": f"{res['score'] * 100:.2f}",
                    "images": images
                })

            logger.debug(f"Identified {len(species_data)} species from image.")

            session_id = str(id_uuid)

            for i, species in enumerate(species_data):
                identification = PlantIdentification(
                    session_id=session_id,
                    user_id=None,
                    image_path=relative_path,
                    scientific_name=species["scientific_name"],
                    scientific_name_full=species["scientific_name_full"],
                    common_name=species["common_name"],
                    confidence_score=species["score"],
                    result_images=json.dumps(species["images"]),
                    is_primary=(i == 0)
                )
                db.add(identification)

            db.commit()

            return {"identified_species": species_data, "remaining_identifications": quota_status()["remaining"]}

        else:
            logger.warning("No species identified from the image.")
            return {"identified_species": [], "message": "No species found"}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error identifying plant: {str(e)}")
        raise HTTPException(status_code=500, detail=public_error("Error identifying species", e))

@router.delete("/{plant_id}/images/{image_id}")
def delete_plant_image(plant_id: int, image_id: int, db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    image = db.query(PlantImage).filter(PlantImage.id == image_id, PlantImage.plant_id == plant_id).first()
    if not image:
        raise HTTPException(status_code=404, detail="Image not found for this plant")

    _delete_image_files(image.image_path)

    db.delete(image)
    db.commit()

    return {"message": "Image deleted successfully"}

@router.get("/{plant_id}/species_description")
def get_species_description(plant_id: int, db: Session = Depends(get_db)):
    """A description another plant of the same species already has, to reuse instead of
    writing one again. Active plants first, then the most recently added."""
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")
    species = (plant.species or "").strip()
    if not species or species.lower() == "unknown":
        return {"description": None, "source_plant_id": None, "source_plant_name": None}
    source = (
        db.query(Plant)
        .filter(
            Plant.id != plant_id,
            func.lower(func.trim(Plant.species)) == species.lower(),
            Plant.description.isnot(None),
            func.trim(Plant.description) != "",
        )
        .order_by(Plant.is_archived.asc(), Plant.id.desc())
        .first()
    )
    if not source:
        return {"description": None, "source_plant_id": None, "source_plant_name": None}
    return {"description": source.description, "source_plant_id": source.id, "source_plant_name": source.name}

@router.post("/{plant_id}/generate_description", dependencies=[Depends(require_llm)])
async def generate_species_description_for_plant(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
    provider: Optional[str] = Depends(llm_provider_choice),
):
    """
    Generate and save a species description using a llm provider for a given plant.
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()

    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    if not plant.species:
        raise HTTPException(status_code=400, detail="Species is required to generate description")

    common_name = plant.name
    species = plant.species

    try:
        llm = LLMClient(provider)
        description, suggested_interval = split_watering_interval(
            llm.generate_species_description(common_name, species)
        )
        description, suggested_amount = split_watering_amount(description)
        description, suggested_winter = split_days_marker(description, "WINTER_INTERVAL_DAYS", 1, 120)
        description, suggested_fertilizing = split_days_marker(description, "FERTILIZING_INTERVAL_DAYS", 7, 180)
        description, toxic_pets = split_yes_no_marker(description, "TOXIC_TO_PETS")
        description, toxic_people = split_yes_no_marker(description, "TOXIC_TO_PEOPLE")
        plant.description = description
        # Suggestions only fill empty fields; what someone set by hand stays.
        interval_applied = suggested_interval is not None and plant.watering_interval_days is None
        if interval_applied:
            plant.watering_interval_days = suggested_interval
        amount_applied = suggested_amount is not None and plant.watering_amount is None
        if amount_applied:
            plant.watering_amount = suggested_amount
        # The rest fills in quietly, also only where nothing is set.
        filled = []
        for column, value in (
            ("winter_watering_interval_days", suggested_winter),
            ("fertilizing_interval_days", suggested_fertilizing),
            ("toxic_to_pets", toxic_pets),
            ("toxic_to_people", toxic_people),
        ):
            if value is not None and getattr(plant, column) is None:
                setattr(plant, column, value)
                filled.append(column)
        db.commit()
        db.refresh(plant)

        return {
            "message": "Description generated and saved successfully.",
            "description": description,
            "suggested_watering_interval_days": suggested_interval,
            "watering_interval_applied": interval_applied,
            "watering_interval_days": plant.watering_interval_days,
            "suggested_watering_amount": suggested_amount,
            "watering_amount_applied": amount_applied,
            "watering_amount": plant.watering_amount,
            # Further fields the description filled in (they were empty)
            "filled": {column: getattr(plant, column) for column in filled},
        }

    except Exception as e:
        logger.error(f"Failed to generate plant description: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=public_error("Failed to generate description", e))

@router.post("/{plant_id}/watering", response_model=PlantWateringResponse)
def water_plant(
    plant_id: int,
    watering_data: PlantWateringCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    watering = PlantWatering(
        plant_id=plant_id,
        watered_at=watering_data.watered_at or utcnow(),
        user_id=(current_user.id if current_user else None),
        amount=watering_data.amount or plant.watering_amount,
    )
    db.add(watering)
    plant.watering_snoozed_until = None  # watered: "still moist" is over
    db.commit()
    db.refresh(watering)

    return watering


@router.post("/{plant_id}/snooze", response_model=PlantResponse)
def snooze_watering(
    plant_id: int,
    data: WateringSnooze,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """"Soil still moist": the plant is not due before today + days (0 clears it)."""
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")
    plant.watering_snoozed_until = (
        care_schedule.local_today() + timedelta(days=data.days) if data.days else None
    )
    db.commit()
    return get_plant(plant_id, db)

@router.delete("/{plant_id}/watering/{watering_id}", status_code=204)
def delete_watering(
    plant_id: int,
    watering_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):

    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    watering = db.query(PlantWatering).filter(
        PlantWatering.id == watering_id,
        PlantWatering.plant_id == plant_id
    ).first()

    if not watering:
        raise HTTPException(status_code=404, detail="Watering entry not found")

    db.delete(watering)
    db.commit()

    return {"message": "Watering deleted successfully"}


@router.get("/waterings/all", response_model=WateringListPaginatedResponse)
def list_all_waterings(
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    """Paginated list of all waterings (manual + auto), newest first, with plant info."""
    total = db.query(PlantWatering).count()
    rows = (
        db.query(PlantWatering, Plant.name, Plant.weather_config_id, WeatherConfig.city_name)
        .join(Plant, PlantWatering.plant_id == Plant.id)
        .outerjoin(WeatherConfig, Plant.weather_config_id == WeatherConfig.id)
        .order_by(PlantWatering.watered_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    plant_ids = {w.plant_id for w, _, _, _ in rows}
    tags_by_plant: dict[int, list[str]] = {pid: [] for pid in plant_ids}
    if plant_ids:
        tag_rows = (
            db.query(plant_tag_association.c.plant_id, Tag.name)
            .join(Tag, Tag.id == plant_tag_association.c.tag_id)
            .filter(plant_tag_association.c.plant_id.in_(plant_ids))
            .order_by(Tag.name)
            .all()
        )
        for pid, tag_name in tag_rows:
            tags_by_plant.setdefault(pid, []).append(tag_name)

    # For auto-waterings, fall back to the default config's city when the plant
    # has no weather_config_id (mirrors /api/weather/waterings behavior).
    default_city: Optional[str] = None
    if any(w.user_id is None and wc_id is None for w, _, wc_id, _ in rows):
        default_config = (
            db.query(WeatherConfig)
            .filter(WeatherConfig.is_default == True)
            .first()
        )
        if default_config:
            default_city = default_config.city_name

    items = [
        WateringListItemResponse(
            id=w.id,
            plant_id=w.plant_id,
            plant_name=plant_name,
            watered_at=w.watered_at,
            rainfall_mm=w.rainfall_mm,
            snowfall_cm=w.snowfall_cm,
            amount=w.amount,
            user_id=w.user_id,
            weather_config_name=(
                (city_name or default_city) if w.user_id is None else None
            ),
            tags=tags_by_plant.get(w.plant_id, []),
        )
        for w, plant_name, _wc_id, city_name in rows
    ]
    return WateringListPaginatedResponse(items=items, total=total, limit=limit, offset=offset)


@router.post("/waterings/bulk-delete", response_model=WateringBulkDeleteResponse)
def bulk_delete_waterings(
    payload: WateringBulkDeleteRequest,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """Delete multiple waterings by id."""
    deleted = (
        db.query(PlantWatering)
        .filter(PlantWatering.id.in_(payload.ids))
        .delete(synchronize_session=False)
    )
    db.commit()
    return WateringBulkDeleteResponse(deleted=deleted)

@router.post("/{plant_id}/fertilizing", response_model=PlantFertilizingResponse)
def fertilize_plant(
    plant_id: int,
    fertilizing_data: PlantFertilizingCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    fertilizing = PlantFertilizing(
        plant_id=plant_id,
        fertilized_at=fertilizing_data.fertilized_at or utcnow(),
        user_id=(current_user.id if current_user else None),
    )
    db.add(fertilizing)
    db.commit()
    db.refresh(fertilizing)

    return fertilizing

@router.delete("/{plant_id}/fertilizing/{fertilizing_id}", status_code=204)
def delete_fertilizing(
    plant_id: int,
    fertilizing_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    fertilizing = db.query(PlantFertilizing).filter(
        PlantFertilizing.id == fertilizing_id,
        PlantFertilizing.plant_id == plant_id
    ).first()

    if not fertilizing:
        raise HTTPException(status_code=404, detail="Fertilizing entry not found")

    db.delete(fertilizing)
    db.commit()

    return {"message": "Fertilizing deleted successfully"}

@router.post("/{plant_id}/care_events", response_model=PlantCareEventResponse)
def log_care_event(
    plant_id: int,
    data: PlantCareEventCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """Repotted, pruned, pests found, treated, propagated or something else, with an optional note."""
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")
    note = (data.note or "").strip() or None
    event = PlantCareEvent(
        plant_id=plant_id,
        kind=data.kind,
        note=note,
        happened_at=as_naive_utc(data.happened_at) if data.happened_at else utcnow(),
        user_id=(current_user.id if current_user else None),
    )
    db.add(event)
    db.commit()
    db.refresh(event)
    return event

@router.delete("/{plant_id}/care_events/{event_id}", status_code=204)
def delete_care_event(
    plant_id: int,
    event_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    event = db.query(PlantCareEvent).filter(
        PlantCareEvent.id == event_id,
        PlantCareEvent.plant_id == plant_id,
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail="Care event not found")
    db.delete(event)
    db.commit()

# Assign tags to a plant
@router.post("/{plant_id}/assign", response_model=PlantResponse)
def assign_tags_to_plant(plant_id: int, tag_names: List[str], db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    # Fetch existing tags
    existing_tags = db.query(Tag).filter(Tag.name.in_(tag_names)).all()
    existing_tag_names = {tag.name for tag in existing_tags}

    # Add only new tags (avoid duplicates)
    new_tags = [Tag(name=name) for name in tag_names if name not in existing_tag_names]
    if new_tags:
        db.add_all(new_tags)
        db.commit()

    # Get updated list of tags
    all_tags = db.query(Tag).filter(Tag.name.in_(tag_names)).all()

    # Ensure no duplicate tag assignments
    for tag in all_tags:
        if tag not in plant.tags:
            plant.tags.append(tag)

    db.commit()
    db.refresh(plant)

    # Same shape as GET (care advice, outdoor flags, local times): the page swaps it in.
    return get_plant(plant_id, db)

# Remove a tag from a plant
@router.delete("/{plant_id}/remove/{tag_id}", response_model=PlantResponse)
def remove_tag_from_plant(plant_id: int, tag_id: int, db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    tag = db.query(Tag).filter(Tag.id == tag_id).first()
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")

    # Remove tag association
    if tag in plant.tags:
        plant.tags.remove(tag)
        db.commit()
        db.refresh(plant)

    # Same shape as GET (care advice, outdoor flags, local times): the page swaps it in.
    return get_plant(plant_id, db)

# Set tags for a plant (bulk assign/unassign)
@router.put("/{plant_id}/tags", response_model=PlantResponse)
def set_plant_tags(plant_id: int, data: PlantTagsUpdate, db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    """Replace the tag list for a plant. Tags in the list get associated, others are removed."""
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    current_ids = set(
        r[0] for r in db.query(plant_tag_association.c.tag_id)
        .filter(plant_tag_association.c.plant_id == plant_id)
        .all()
    )
    new_ids = set(data.tag_ids)

    to_remove = current_ids - new_ids
    if to_remove:
        db.execute(
            plant_tag_association.delete().where(
                plant_tag_association.c.plant_id == plant_id,
                plant_tag_association.c.tag_id.in_(to_remove),
            )
        )

    to_add = new_ids - current_ids
    if to_add:
        existing = set(
            r[0] for r in db.query(Tag.id).filter(Tag.id.in_(to_add)).all()
        )
        for tid in existing:
            db.execute(
                plant_tag_association.insert().values(plant_id=plant_id, tag_id=tid)
            )

    db.commit()
    db.refresh(plant)

    # Same shape as GET (care advice, outdoor flags, local times): the page swaps it in.
    return get_plant(plant_id, db)

# Archive or restore from archive
@router.post("/{plant_id}/archive")
def archive_plant(plant_id: int, data: ArchiveRequest, db: Session = Depends(get_db), current_user: Optional[User] = Depends(require_write_access)):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    plant.is_archived = data.archive
    plant.archive_reason = data.reason
    db.commit()
    return {"message": f"Plant {'archived' if data.archive else 'restored'} successfully"}

@router.get("/{plant_id}/plantnet")
def get_plantnet_reference(plant_id: int, db: Session = Depends(get_db)):
    """Pl@ntNet species page for the plant's species and what is known about it (family,
    genus, common names, Wikipedia); everything null when no page matches."""
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")
    reference = plant_reference.lookup(db, plant.species)
    if not reference:
        return {"name": None, "url": None, "family": None, "genus": None, "common_names": [], "wikipedia_url": None}
    return {
        "name": reference.name,
        "url": reference.url,
        "family": reference.family,
        "genus": reference.genus,
        "common_names": reference.common_names[:8],
        "wikipedia_url": reference.wikipedia_url,
    }

@router.post("/{plant_id}/care_helper", dependencies=[Depends(require_llm)])
def get_care_helper(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
    provider: Optional[str] = Depends(llm_provider_choice),
):
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    try:
        llm = LLMClient(provider)
        advice = llm.care_helper(db, plant_id)
        return {"message": "Care advice generated successfully", "advice": advice}

    except Exception as e:
        logger.error(f"Failed to generate care advice: {e}")
        raise HTTPException(status_code=500, detail=public_error("Care helper failed", e))

@router.get("/{plant_id}/activities")
def get_plant_activities(
    plant_id: int,
    db: Session = Depends(get_db),
    limit: int = Query(20, le=50),
    offset: int = Query(0, ge=0),
    types: Optional[str] = Query(
        None,
        description="Comma-separated subset of: watering (by hand), rain, fertilizing, care_event, image_upload, "
        "note, care_advice. Empty or missing: all of them.",
    ),
):
    """
    Get activities for a specific plant.
    Returns a unified list of activities (waterings, care advice, images, notes)
    """
    # Verify plant exists
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    wanted = {t.strip() for t in (types or "").split(",") if t.strip()}
    unknown = wanted - ACTIVITY_TYPES
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown activity type: {', '.join(sorted(unknown))}")
    if not wanted:
        wanted = set(ACTIVITY_TYPES)

    activities = []

    # Pre-load weather config for auto-watering info
    weather_zone_name = None
    if plant.weather_config_id:
        wc = db.query(WeatherConfig).filter(WeatherConfig.id == plant.weather_config_id).first()
        if wc:
            weather_zone_name = wc.city_name

    # Get waterings for this plant: by hand (user set) and by rain (no user)
    watering_query = db.query(PlantWatering).filter(PlantWatering.plant_id == plant_id)
    if "watering" not in wanted:
        watering_query = watering_query.filter(PlantWatering.user_id.is_(None))
    if "rain" not in wanted:
        watering_query = watering_query.filter(PlantWatering.user_id.isnot(None))
    waterings = (
        watering_query.order_by(PlantWatering.watered_at.desc()).all()
        if wanted & {"watering", "rain"}
        else []
    )

    for watering in waterings:
        watering.watered_at = watering.watered_at.replace(tzinfo=timezone.utc).astimezone(tz)
        activity_data = {
            "watering_id": watering.id,
            "user_name": watering.created_by.username if watering.created_by else None,
            "is_auto_watered": watering.user_id is None and not watering.sitter,
            "amount": watering.amount,
            "sitter": watering.sitter,
        }
        if watering.user_id is None:
            activity_data["rainfall_threshold_mm"] = settings.WEATHER_RAINFALL_THRESHOLD_MM
            activity_data["weather_zone"] = weather_zone_name
            activity_data["rainfall_mm"] = watering.rainfall_mm
            activity_data["snowfall_cm"] = watering.snowfall_cm
        activities.append({
            "id": f"watering_{watering.id}",
            "plant_id": plant_id,
            "plant_name": plant.name,
            "activity_type": "watering",
            "activity_data": activity_data,
            "timestamp": watering.watered_at.isoformat()
        })

    # Get fertilizings for this plant
    fertilizings = (
        db.query(PlantFertilizing)
        .filter(PlantFertilizing.plant_id == plant_id)
        .order_by(PlantFertilizing.fertilized_at.desc())
        .all()
    ) if "fertilizing" in wanted else []

    for fertilizing in fertilizings:
        fertilizing.fertilized_at = fertilizing.fertilized_at.replace(tzinfo=timezone.utc).astimezone(tz)
        activities.append({
            "id": f"fertilizing_{fertilizing.id}",
            "plant_id": plant_id,
            "plant_name": plant.name,
            "activity_type": "fertilizing",
            "activity_data": {
                "fertilizing_id": fertilizing.id,
                "user_name": fertilizing.created_by.username if fertilizing.created_by else None,
            },
            "timestamp": fertilizing.fertilized_at.isoformat()
        })

    care_events = (
        db.query(PlantCareEvent)
        .filter(PlantCareEvent.plant_id == plant_id)
        .order_by(PlantCareEvent.happened_at.desc())
        .all()
    ) if "care_event" in wanted else []

    for event in care_events:
        activities.append({
            "id": f"care_event_{event.id}",
            "plant_id": plant_id,
            "plant_name": plant.name,
            "activity_type": "care_event",
            "activity_data": {
                "care_event_id": event.id,
                "kind": event.kind,
                "note": event.note,
                "user_name": event.created_by.username if event.created_by else None,
            },
            "timestamp": event.happened_at.replace(tzinfo=timezone.utc).astimezone(tz).isoformat(),
        })

    # Get images for this plant
    images = (
        db.query(PlantImage)
        .filter(PlantImage.plant_id == plant_id)
        .order_by(PlantImage.uploaded_at.desc())
        .all()
    ) if "image_upload" in wanted else []

    for image in images:
        image.uploaded_at = image.uploaded_at.replace(tzinfo=timezone.utc).astimezone(tz)
        activities.append({
            "id": f"image_{image.id}",
            "plant_id": plant_id,
            "plant_name": plant.name,
            "activity_type": "image_upload",
            "activity_data": {
                "image_id": image.id,
                "image_path": image.image_path,
                "user_name": image.uploaded_by.username if image.uploaded_by else None,
            },
            "timestamp": image.uploaded_at.isoformat()
        })

    # Get care advice for this plant (if table exists)
    try:
        care_advice = (
            db.query(PlantCareAdvice)
            .filter(PlantCareAdvice.plant_id == plant_id)
            .order_by(PlantCareAdvice.generated_at.desc())
            .all()
        ) if "care_advice" in wanted else []

        for advice in care_advice:
            advice.generated_at = advice.generated_at.replace(tzinfo=timezone.utc).astimezone(tz)
            activities.append({
                "id": f"care_{advice.id}",
                "plant_id": plant_id,
                "plant_name": plant.name,
                "activity_type": "care_advice",
                "activity_data": {
                    "advice_id": advice.id,
                    "advice": advice.advice_text,
                    "user_name": advice.created_by.username if advice.created_by else None,
                },
                "timestamp": advice.generated_at.isoformat()
            })
    except Exception as e:
        # Table might not exist yet, continue without care advice
        logger.warning(f"Could not fetch care advice: {e}")

    # Get notes for this plant (if table exists)
    try:
        notes = (
            db.query(PlantNote)
            .filter(PlantNote.plant_id == plant_id)
            .order_by(PlantNote.created_at.desc())
            .all()
        ) if "note" in wanted else []

        for note in notes:
            activities.append({
                "id": f"note_{note.id}",
                "plant_id": plant_id,
                "plant_name": plant.name,
                "activity_type": "note",
                "activity_data": {
                    "note_id": note.id,
                    "note": note.note_text,
                    "user_name": note.created_by.username if note.created_by else None,
                    "remind_at": _utc_iso(note.remind_at),
                },
                "timestamp": note.created_at.replace(tzinfo=timezone.utc).astimezone(tz).isoformat()
            })
    except Exception as e:
        # Table might not exist yet, continue without notes
        logger.warning(f"Could not fetch notes: {e}")

    # Sort all activities by timestamp (newest first)
    activities.sort(key=lambda x: x["timestamp"], reverse=True)

    # Apply pagination
    return activities[offset:offset + limit]

@router.post("/{plant_id}/care_advice", response_model=PlantCareAdviceResponse, dependencies=[Depends(require_llm)])
def get_care_helper(
    plant_id: int,
    user_message: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
    provider: Optional[str] = Depends(llm_provider_choice),
):
    """
    Generate and store care advice for a plant using LLM.
    Optional user_message allows adding context like "my plant is losing leaves".
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    try:
        llm = LLMClient(provider)
        logger.info(f"Generating care advice for plant {plant_id}")
        if user_message:
            logger.info(f"User message: {user_message}")
        advice_text = llm.care_helper(db, plant_id, user_message)
        logger.info(f"Generated advice text: {advice_text[:100]}...")

        # Store the care advice in the database
        care_advice = PlantCareAdvice(
            plant_id=plant_id,
            advice_text=advice_text,
            generated_at=utcnow(),
            user_id=(current_user.id if current_user else None),
        )

        db.add(care_advice)
        db.commit()
        db.refresh(care_advice)

        logger.info(f"Care advice saved with ID: {care_advice.id}")

        return care_advice

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to generate care advice: {e}")
        logger.error(f"Error type: {type(e)}")
        import traceback
        logger.error(f"Traceback: {traceback.format_exc()}")
        raise HTTPException(status_code=500, detail=public_error("Care helper failed", e))

@router.get("/{plant_id}/care_advice", response_model=List[PlantCareAdviceResponse])
def get_plant_care_advice(
    plant_id: int,
    db: Session = Depends(get_db),
    limit: int = Query(10, le=50),
    offset: int = Query(0, ge=0)
):
    """
    Get all care advice entries for a specific plant.
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    care_advice = (
        db.query(PlantCareAdvice)
        .filter(PlantCareAdvice.plant_id == plant_id)
        .order_by(PlantCareAdvice.generated_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    return care_advice

@router.delete("/{plant_id}/care_advice/{advice_id}")
def delete_care_advice(
    plant_id: int,
    advice_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """
    Delete a specific care advice entry.
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    care_advice = db.query(PlantCareAdvice).filter(
        PlantCareAdvice.id == advice_id,
        PlantCareAdvice.plant_id == plant_id
    ).first()

    if not care_advice:
        raise HTTPException(status_code=404, detail="Care advice not found")

    db.delete(care_advice)
    db.commit()

    return {"message": "Care advice deleted successfully"}

@router.post("/{plant_id}/notes", response_model=PlantNoteResponse)
def create_plant_note(
    plant_id: int,
    note_data: PlantNoteCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """
    Create a new note for a plant.
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    note = PlantNote(
        plant_id=plant_id,
        note_text=note_data.note_text,
        created_at=utcnow(),
        remind_at=note_data.remind_at,
        user_id=(current_user.id if current_user else None),
    )

    db.add(note)
    db.commit()
    db.refresh(note)

    return note

@router.get("/{plant_id}/notes", response_model=List[PlantNoteResponse])
def get_plant_notes(
    plant_id: int,
    db: Session = Depends(get_db),
    limit: int = Query(10, le=50),
    offset: int = Query(0, ge=0)
):
    """
    Get all notes for a specific plant.
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    notes = (
        db.query(PlantNote)
        .filter(PlantNote.plant_id == plant_id)
        .order_by(PlantNote.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    return notes

@router.put("/{plant_id}/notes/{note_id}", response_model=PlantNoteResponse)
def update_plant_note(
    plant_id: int,
    note_id: int,
    note_data: PlantNoteCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """
    Update a specific plant note.
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    note = db.query(PlantNote).filter(
        PlantNote.id == note_id,
        PlantNote.plant_id == plant_id
    ).first()

    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    note.note_text = note_data.note_text
    if "remind_at" in note_data.model_fields_set and note_data.remind_at != note.remind_at:
        note.remind_at = note_data.remind_at
        note.reminded_at = None  # a moved reminder is sent again at its new time
    db.commit()
    db.refresh(note)

    return note

@router.delete("/{plant_id}/notes/{note_id}")
def delete_plant_note(
    plant_id: int,
    note_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """
    Delete a specific plant note.
    """
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise HTTPException(status_code=404, detail="Plant not found")

    note = db.query(PlantNote).filter(
        PlantNote.id == note_id,
        PlantNote.plant_id == plant_id
    ).first()

    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    db.delete(note)
    db.commit()

    return {"message": "Note deleted successfully"}
