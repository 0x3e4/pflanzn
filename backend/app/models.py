from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import relationship

Base = declarative_base()

plant_tag_association = Table(
    "plant_tag_association",
    Base.metadata,
    Column("plant_id", Integer, ForeignKey("plants.id"), primary_key=True),
    Column("tag_id", Integer, ForeignKey("tags.id"), primary_key=True)
)

class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(255), unique=True, nullable=False)
    email = Column(String(255), unique=True, nullable=False)
    password = Column(String(255), nullable=True)
    role = Column(String(50), default="user")
    auth_type = Column(String(10), default="local", nullable=False)
    preferences = Column(Text, nullable=False, server_default="{}")

    waterings_created = relationship("PlantWatering", back_populates="created_by")
    fertilizings_created = relationship("PlantFertilizing", back_populates="created_by")
    images_uploaded = relationship("PlantImage", back_populates="uploaded_by")
    care_advice_created = relationship("PlantCareAdvice", back_populates="created_by")
    notes_created = relationship("PlantNote", back_populates="created_by")

# How much water a plant gets per watering, least first. Stored as these strings on
# plants.watering_amount (its usual amount) and plant_waterings.amount (one watering).
WATERING_AMOUNTS = ("little", "moderate", "plenty")


class Plant(Base):
    __tablename__ = "plants"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False)
    species = Column(String(255), nullable=True)
    description = Column(Text, nullable=True)
    is_archived = Column(Boolean, default=False)
    archive_reason = Column(Text, nullable=True)
    is_outdoor = Column(Boolean, default=False)
    reaches_rain = Column(Boolean, default=False)
    weather_config_id = Column(Integer, ForeignKey("weather_configs.id", ondelete="SET NULL"), nullable=True)
    watering_interval_days = Column(Integer, nullable=True)
    # How much it gets per watering: "little" | "moderate" | "plenty" (WATERING_AMOUNTS), NULL = not set
    watering_amount = Column(String(16), nullable=True)
    # In winter (app settings winter_start_month..winter_end_month) this interval instead, NULL = the same
    winter_watering_interval_days = Column(Integer, nullable=True)
    # "Soil still moist": not due before this local day; cleared by the next watering
    watering_snoozed_until = Column(Date, nullable=True)
    # Fertilizing schedule: every N days, paused in winter unless fertilize_in_winter
    fertilizing_interval_days = Column(Integer, nullable=True)
    fertilize_in_winter = Column(Boolean, nullable=True)
    # Toxic when eaten: True / False, NULL = not known (the AI description fills it in)
    toxic_to_pets = Column(Boolean, nullable=True)
    toxic_to_people = Column(Boolean, nullable=True)
    # Soil moisture sensor (e.g. from Home Assistant): its id, water below moisture_min %, and the
    # latest reading kept here so every due check can use it without a join
    sensor_id = Column(String(120), nullable=True, index=True)
    moisture_min = Column(Integer, nullable=True)
    moisture = Column(Float, nullable=True)
    moisture_at = Column(DateTime, nullable=True)  # UTC
    # Spot on a floor plan, as fractions (0..1) of the plan image's width/height.
    floor_plan_id = Column(Integer, ForeignKey("floor_plans.id", ondelete="SET NULL"), nullable=True, index=True)
    plan_x = Column(Float, nullable=True)
    plan_y = Column(Float, nullable=True)

    tags = relationship("Tag", secondary=plant_tag_association, back_populates="plants")
    weather_config = relationship("WeatherConfig", foreign_keys=[weather_config_id])
    images = relationship("PlantImage", back_populates="plant", cascade="all, delete-orphan")
    waterings = relationship("PlantWatering", back_populates="plant", cascade="all, delete-orphan")
    fertilizings = relationship("PlantFertilizing", back_populates="plant", cascade="all, delete-orphan")
    care_advice = relationship("PlantCareAdvice", back_populates="plant", cascade="all, delete-orphan")
    notes = relationship("PlantNote", back_populates="plant", cascade="all, delete-orphan")
    care_events = relationship("PlantCareEvent", back_populates="plant", cascade="all, delete-orphan")

class Tag(Base):
    __tablename__ = "tags"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), unique=True, nullable=False)

    plants = relationship("Plant", secondary=plant_tag_association, back_populates="tags")

class PlantWatering(Base):
    __tablename__ = "plant_waterings"
    id = Column(Integer, primary_key=True, index=True)
    plant_id = Column(Integer, ForeignKey("plants.id"), nullable=False)
    watered_at = Column(DateTime, nullable=False)
    # Weather waterings: all precipitation in mm of water (rain + melted snow), and the
    # snow part of it in cm. Set only on waterings by the weather check.
    rainfall_mm = Column(Float, nullable=True)
    snowfall_cm = Column(Float, nullable=True)
    # By hand: how much was given ("little" | "moderate" | "plenty"), NULL = not said
    amount = Column(String(16), nullable=True)
    # Watered through a sitter link: the sitter's name (user_id is then the link's creator)
    sitter = Column(String(100), nullable=True)

    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    plant = relationship("Plant", back_populates="waterings")
    created_by = relationship("User", back_populates="waterings_created")

    __table_args__ = (
        Index("idx_plant_waterings_plant_id", "plant_id"),
    )

class PlantFertilizing(Base):
    __tablename__ = "plant_fertilizings"
    id = Column(Integer, primary_key=True, index=True)
    plant_id = Column(Integer, ForeignKey("plants.id"), nullable=False)
    fertilized_at = Column(DateTime, nullable=False)

    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    plant = relationship("Plant", back_populates="fertilizings")
    created_by = relationship("User", back_populates="fertilizings_created")

    __table_args__ = (
        Index("idx_plant_fertilizings_plant_id", "plant_id"),
    )

# What else happened to a plant besides watering and fertilizing.
CARE_EVENT_KINDS = ("repotted", "pruned", "pests", "treated", "propagated", "other")

class PlantCareEvent(Base):
    __tablename__ = "plant_care_events"
    id = Column(Integer, primary_key=True, index=True)
    plant_id = Column(Integer, ForeignKey("plants.id"), nullable=False)
    kind = Column(String(20), nullable=False)  # one of CARE_EVENT_KINDS
    note = Column(Text, nullable=True)
    happened_at = Column(DateTime, nullable=False)  # UTC
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    plant = relationship("Plant", back_populates="care_events")
    created_by = relationship("User")

    __table_args__ = (
        Index("idx_plant_care_events_plant_id", "plant_id"),
    )

class PlantImage(Base):
    __tablename__ = "plant_images"
    id = Column(Integer, primary_key=True, index=True)
    plant_id = Column(Integer, ForeignKey("plants.id"), nullable=False)
    image_path = Column(String(512), nullable=False)
    uploaded_at = Column(DateTime, default=func.now())

    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    plant = relationship("Plant", back_populates="images")
    uploaded_by = relationship("User", back_populates="images_uploaded")

class PlantIdentification(Base):
    __tablename__ = "plant_identifications"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(String(36), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    image_path = Column(String(512), nullable=True)
    scientific_name = Column(String(255), nullable=False)
    # With author ("Ficus elastica Roxb. ex Hornem."); Pl@ntNet's species pages need it.
    scientific_name_full = Column(String(255), nullable=True)
    common_name = Column(String(255), nullable=True)
    confidence_score = Column(String(10), nullable=True)
    result_images = Column(Text, nullable=True)
    identified_at = Column(DateTime, default=func.now())
    is_primary = Column(Boolean, default=False)

    user = relationship("User", backref="identifications")

class PlantCareAdvice(Base):
    __tablename__ = "plant_care_advice"

    id = Column(Integer, primary_key=True, index=True)
    plant_id = Column(Integer, ForeignKey("plants.id"), nullable=False)
    advice_text = Column(Text, nullable=False)
    generated_at = Column(DateTime, default=func.now())

    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    plant = relationship("Plant", back_populates="care_advice")
    created_by = relationship("User", back_populates="care_advice_created")

    __table_args__ = (
        Index("idx_plant_care_advice_plant_id", "plant_id"),
        Index("idx_plant_care_advice_generated_at", "generated_at"),
    )

class PlantNote(Base):
    __tablename__ = "plant_notes"

    id = Column(Integer, primary_key=True, index=True)
    plant_id = Column(Integer, ForeignKey("plants.id"), nullable=False)
    note_text = Column(Text, nullable=False)
    created_at = Column(DateTime, default=func.now())
    # A note with remind_at is a reminder: it shows on that day in the calendar and, with
    # notifications set up, is sent when it is due (reminded_at records that it was sent).
    # Both naive UTC like the other timestamps.
    remind_at = Column(DateTime, nullable=True)
    reminded_at = Column(DateTime, nullable=True)

    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    plant = relationship("Plant", back_populates="notes")
    created_by = relationship("User", back_populates="notes_created")

    __table_args__ = (
        Index("idx_plant_notes_plant_id", "plant_id"),
        Index("idx_plant_notes_created_at", "created_at"),
        Index("idx_plant_notes_remind_at", "remind_at"),
    )


class Location(Base):
    __tablename__ = "locations"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False)
    item_name = Column(String(255), nullable=True)
    description = Column(Text, nullable=True)
    spot_type = Column(String(50), nullable=False, default="other")
    visibility = Column(String(20), nullable=False, default="private")
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    coordinate_source = Column(String(20), nullable=True)
    created_at = Column(DateTime, default=func.now(), nullable=False)
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now(), nullable=False)

    images = relationship("LocationImage", back_populates="location", cascade="all, delete-orphan")
    # Kept in the browser's localStorage before 1.3; see POST /locations/{id}/import_local.
    tags = relationship(
        "LocationTag", cascade="all, delete-orphan", lazy="selectin", order_by="LocationTag.id"
    )
    notes = relationship(
        "LocationNote", cascade="all, delete-orphan", lazy="selectin", order_by="LocationNote.created_at.desc()"
    )
    season_events = relationship(
        "LocationSeasonEvent",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="LocationSeasonEvent.occurred_at.desc()",
    )

    __table_args__ = (
        Index("idx_locations_spot_type", "spot_type"),
        Index("idx_locations_visibility", "visibility"),
    )


class ShareLink(Base):
    __tablename__ = "share_links"

    id = Column(Integer, primary_key=True, index=True)
    token = Column(String(64), unique=True, nullable=False, index=True)
    alias = Column(String(255), unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=True)  # NULL = never expires
    created_at = Column(DateTime, default=func.now(), nullable=False)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    created_by = relationship("User")


class SensorReading(Base):
    """A reading from a soil sensor, by its id. Kept a year, for the plant page's history."""
    __tablename__ = "sensor_readings"

    id = Column(Integer, primary_key=True, index=True)
    sensor_id = Column(String(120), nullable=False)
    moisture = Column(Float, nullable=True)  # %
    temperature = Column(Float, nullable=True)  # °C
    conductivity = Column(Float, nullable=True)  # µS/cm, a hint of the fertilizer in the soil
    battery = Column(Float, nullable=True)  # %
    recorded_at = Column(DateTime, nullable=False)  # UTC

    __table_args__ = (
        Index("idx_sensor_readings_sensor_time", "sensor_id", "recorded_at"),
    )


class SitterLink(Base):
    """A link for whoever looks after the plants while you're away: it shows the plants with a
    watering schedule and lets them water, postpone and leave a note, nothing else, until it expires."""
    __tablename__ = "sitter_links"

    id = Column(Integer, primary_key=True, index=True)
    token = Column(String(64), unique=True, nullable=False, index=True)
    name = Column(String(100), nullable=False)  # who looks after them: "Anna"
    message = Column(Text, nullable=True)  # instructions from the owner
    expires_at = Column(DateTime, nullable=False)  # UTC
    created_at = Column(DateTime, default=func.now(), nullable=False)
    last_used_at = Column(DateTime, nullable=True)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    created_by = relationship("User")


class LocationImage(Base):
    __tablename__ = "location_images"

    id = Column(Integer, primary_key=True, index=True)
    location_id = Column(Integer, ForeignKey("locations.id"), nullable=False)
    image_path = Column(String(512), nullable=False)
    uploaded_at = Column(DateTime, default=func.now(), nullable=False)
    exif_latitude = Column(Float, nullable=True)
    exif_longitude = Column(Float, nullable=True)

    location = relationship("Location", back_populates="images")

    __table_args__ = (
        Index("idx_location_images_location_id", "location_id"),
    )


class LocationTag(Base):
    __tablename__ = "location_tags"

    id = Column(Integer, primary_key=True, index=True)
    location_id = Column(Integer, ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(64), nullable=False)

    __table_args__ = (UniqueConstraint("location_id", "name", name="uq_location_tags_location_name"),)


class LocationNote(Base):
    __tablename__ = "location_notes"

    id = Column(Integer, primary_key=True, index=True)
    location_id = Column(Integer, ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True)
    note_text = Column(Text, nullable=False)
    created_at = Column(DateTime, nullable=False)  # naive UTC
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


class LocationSeasonEvent(Base):
    __tablename__ = "location_season_events"

    id = Column(Integer, primary_key=True, index=True)
    location_id = Column(Integer, ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    occurred_at = Column(DateTime, nullable=False)  # naive UTC
    created_at = Column(DateTime, nullable=False)  # naive UTC
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


class WeatherConfig(Base):
    __tablename__ = "weather_configs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    city_name = Column(String(255), nullable=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    enabled = Column(Boolean, default=True)
    is_default = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=func.now(), nullable=False)
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now(), nullable=False)

    user = relationship("User")


class WeatherLog(Base):
    __tablename__ = "weather_logs"

    id = Column(Integer, primary_key=True, index=True)
    checked_at = Column(DateTime, default=func.now(), nullable=False)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    city_name = Column(String(255), nullable=True)
    weather_condition = Column(String(100), nullable=True)
    rainfall_mm = Column(Float, default=0.0)
    snowfall_cm = Column(Float, nullable=True)
    temperature = Column(Float, nullable=True)
    # Lowest and highest temperature forecast for the next 24 hours (frost / heat warnings)
    forecast_min_c = Column(Float, nullable=True)
    forecast_max_c = Column(Float, nullable=True)
    auto_watered_count = Column(Integer, default=0)

    __table_args__ = (
        Index("idx_weather_logs_checked_at", "checked_at"),
    )


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    created_at = Column(DateTime, default=func.now(), nullable=False, index=True)
    # Denormalized username snapshot survives user deletion (FK is SET NULL).
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    username = Column(String(255), nullable=True)
    action = Column(String(100), nullable=False)  # "login", "login_failed", "logout", "user.update", "create", ...
    entity_type = Column(String(100), nullable=True)  # "plant", "user", "tag", ...
    entity_id = Column(Integer, nullable=True)
    method = Column(String(10), nullable=True)
    path = Column(String(512), nullable=True)  # path only, never query string or body
    status_code = Column(Integer, nullable=True)
    ip_address = Column(String(45), nullable=True)  # IPv6-safe length
    user_agent = Column(String(512), nullable=True)
    details = Column(Text, nullable=True)  # JSON string (json.dumps); scrubbed semantic before/after

    user = relationship("User")

    __table_args__ = (
        Index("idx_audit_logs_created_at", "created_at"),
        Index("idx_audit_logs_user_id", "user_id"),
        Index("idx_audit_logs_action", "action"),
        Index("idx_audit_logs_entity_type", "entity_type"),
    )


class OAuthClient(Base):
    """An OAuth client (e.g. Claude) registered via dynamic client registration
    to reach the MCP endpoint. Secrets are stored as SHA-256 hashes only."""
    __tablename__ = "oauth_clients"

    id = Column(Integer, primary_key=True, index=True)
    client_id = Column(String(64), unique=True, nullable=False, index=True)
    client_secret_hash = Column(String(64), nullable=True)  # NULL = public client (PKCE only)
    client_name = Column(String(255), nullable=True)
    redirect_uris = Column(Text, nullable=False)  # JSON list
    created_at = Column(DateTime, default=func.now(), nullable=False)


class OAuthGrant(Base):
    """One approved connection between a user and an OAuth client. Holds the
    hashes of the current access and refresh token; deleting the row revokes both."""
    __tablename__ = "oauth_grants"

    id = Column(Integer, primary_key=True, index=True)
    client_id = Column(Integer, ForeignKey("oauth_clients.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    scope = Column(String(255), nullable=False)
    access_token_hash = Column(String(64), unique=True, nullable=True, index=True)
    access_expires_at = Column(DateTime, nullable=True)
    refresh_token_hash = Column(String(64), unique=True, nullable=True, index=True)
    refresh_expires_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=func.now(), nullable=False)
    last_used_at = Column(DateTime, nullable=True)

    client = relationship("OAuthClient")
    user = relationship("User")


class FloorPlan(Base):
    """An uploaded floor plan (apartment, house floor, balcony) that plants are placed on.
    Members-only: plans show the inside of someone's home."""
    __tablename__ = "floor_plans"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    address = Column(String(255), nullable=True)
    image_path = Column(String(512), nullable=False)
    width = Column(Integer, nullable=False)  # of the "original" variant, for the aspect ratio
    height = Column(Integer, nullable=False)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, default=func.now(), nullable=False)
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now(), nullable=False)

    rooms = relationship(
        "FloorPlanRoom", cascade="all, delete-orphan", order_by="FloorPlanRoom.id", lazy="selectin"
    )


class FloorPlanRoom(Base):
    """A room drawn on a floor plan as a polygon, with the conditions plants live in there.
    A plant is in a room when its placement lies inside the polygon (nothing is stored on the plant)."""
    __tablename__ = "floor_plan_rooms"

    id = Column(Integer, primary_key=True, index=True)
    floor_plan_id = Column(Integer, ForeignKey("floor_plans.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(60), nullable=False)
    # JSON list of [x, y] pairs, fractions (0..1) of the plan image like plant placements.
    points = Column(Text, nullable=False)
    color = Column(String(7), nullable=True)  # "#rrggbb"; null = derived from the id in the UI
    light = Column(String(16), nullable=True)  # sunny | bright | partial | shade
    temperature = Column(String(16), nullable=True)  # cool | normal | warm (derived when temperature_c is set)
    temperature_c = Column(Float, nullable=True)
    humidity = Column(String(16), nullable=True)  # dry | normal | humid (derived when humidity_pct is set)
    humidity_pct = Column(Float, nullable=True)
    ventilation = Column(String(16), nullable=True)  # rarely | sometimes | often
    created_at = Column(DateTime, default=func.now(), nullable=False)
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now(), nullable=False)


class AppSetting(Base):
    """Instance-wide settings changed from the UI (by admins). Values are JSON;
    only keys listed in services/app_settings.py are ever read or written."""
    __tablename__ = "app_settings"

    key = Column(String(64), primary_key=True)
    value = Column(Text, nullable=False)
