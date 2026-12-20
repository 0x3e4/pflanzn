from datetime import date, datetime, timezone
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, computed_field, field_serializer, field_validator


class UserCreate(BaseModel):
    username: str
    email: EmailStr
    password: str
    role: Optional[str] = "user"

class UserBase(BaseModel):
    username: str
    email: str
    role: str

class UserUpdate(BaseModel):
    username: Optional[str] = None
    email: Optional[str] = None
    role: Optional[str] = None

class UserPasswordUpdate(BaseModel):
    old_password: str = Field(..., description="Current password of the user")
    new_password: str = Field(..., description="New password of the user")

class UserResponse(BaseModel):
    id: int
    username: str
    email: str
    role: str

    model_config = ConfigDict(from_attributes=True)

    @computed_field
    @property
    def is_default_admin(self) -> bool:
        """The admin created from ADMIN_USER. Only sent in responses that already need a
        login (no longer in the public /api/config, where it named the admin to anyone)."""
        from app.core.config import settings

        return bool(settings.ADMIN_USER) and self.role == "admin" and self.username == settings.ADMIN_USER

class LoginRequest(BaseModel):
    username: str
    password: str

class Token(BaseModel):
    access_token: str
    token_type: str

class TagCreate(BaseModel):
    name: str

class TagResponse(BaseModel):
    id: int
    name: str

    model_config = ConfigDict(from_attributes=True)

class TagListResponse(BaseModel):
    tags: List[TagResponse]

# models.WATERING_AMOUNTS
WateringAmount = Literal["little", "moderate", "plenty"]

class PlantCreate(BaseModel):
    name: str
    species: Optional[str] = None
    description: Optional[str] = None
    tags: Optional[List[str]] = []
    is_outdoor: Optional[bool] = False
    reaches_rain: Optional[bool] = False
    weather_config_id: Optional[int] = None
    watering_interval_days: Optional[int] = Field(None, ge=1, le=365)
    watering_amount: Optional[WateringAmount] = None
    winter_watering_interval_days: Optional[int] = Field(None, ge=1, le=365)
    fertilizing_interval_days: Optional[int] = Field(None, ge=1, le=365)
    fertilize_in_winter: Optional[bool] = None
    toxic_to_pets: Optional[bool] = None
    toxic_to_people: Optional[bool] = None
    sensor_id: Optional[str] = Field(None, max_length=120)
    moisture_min: Optional[int] = Field(None, ge=1, le=99)

class PlantUpdate(BaseModel):
    name: Optional[str] = None
    species: Optional[str] = None
    description: Optional[str] = None
    tags: Optional[List[str]] = []
    is_outdoor: Optional[bool] = None
    reaches_rain: Optional[bool] = None
    weather_config_id: Optional[int] = None
    watering_interval_days: Optional[int] = Field(None, ge=1, le=365)
    watering_amount: Optional[WateringAmount] = None
    winter_watering_interval_days: Optional[int] = Field(None, ge=1, le=365)
    fertilizing_interval_days: Optional[int] = Field(None, ge=1, le=365)
    fertilize_in_winter: Optional[bool] = None
    toxic_to_pets: Optional[bool] = None
    toxic_to_people: Optional[bool] = None
    sensor_id: Optional[str] = Field(None, max_length=120)
    moisture_min: Optional[int] = Field(None, ge=1, le=99)

    @field_validator("sensor_id")
    @classmethod
    def _blank_sensor_is_none(cls, value: Optional[str]) -> Optional[str]:
        return (value or "").strip() or None

class PlantImageResponse(BaseModel):
    id: int
    image_path: str
    uploaded_at: datetime

    model_config = ConfigDict(from_attributes=True)

class PlantImageCreate(BaseModel):
    uploaded_at: Optional[datetime] = None

class ArchiveRequest(BaseModel):
    archive: bool
    reason: str

class IdentifyRequest(BaseModel):
    image_path: str

class PlantWateringCreate(BaseModel):
    watered_at: Optional[datetime] = None
    # Left out: the plant's usual amount (if it has one)
    amount: Optional[WateringAmount] = None

class WateringSnooze(BaseModel):
    # "Soil still moist": ask again in this many days; 0 clears the snooze
    days: int = Field(1, ge=0, le=14)


class PlantWateringResponse(BaseModel):
    id: int
    watered_at: datetime
    amount: Optional[str] = None
    rainfall_mm: Optional[float] = None
    snowfall_cm: Optional[float] = None

    model_config = ConfigDict(from_attributes=True)

class PlantFertilizingCreate(BaseModel):
    fertilized_at: Optional[datetime] = None

class PlantFertilizingResponse(BaseModel):
    id: int
    fertilized_at: datetime

    model_config = ConfigDict(from_attributes=True)

class SitterLinkCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    until: date  # the last day (local) the link works
    message: Optional[str] = Field(None, max_length=2000)

class SitterLinkResponse(BaseModel):
    id: int
    token: str
    name: str
    message: Optional[str] = None
    expires_at: datetime
    created_at: datetime
    last_used_at: Optional[datetime] = None
    created_by: Optional[str] = None

    @field_serializer("expires_at", "created_at", "last_used_at")
    def _utc(self, value: Optional[datetime]) -> Optional[str]:
        return _as_utc(value) if value is not None else None

class SitterWater(BaseModel):
    plant_ids: List[int] = Field(..., min_length=1, max_length=200)

class SitterPlantAction(BaseModel):
    plant_id: int

class SitterNote(BaseModel):
    plant_id: int
    text: str = Field(..., min_length=1, max_length=2000)

CareEventKind = Literal["repotted", "pruned", "pests", "treated", "propagated", "other"]

class PlantCareEventCreate(BaseModel):
    kind: CareEventKind
    note: Optional[str] = Field(None, max_length=2000)
    happened_at: Optional[datetime] = None  # UTC; default now

class PlantCareEventResponse(BaseModel):
    id: int
    kind: str
    note: Optional[str] = None
    happened_at: datetime

    model_config = ConfigDict(from_attributes=True)

class PlantIdentificationCreate(BaseModel):
    scientific_name: str
    common_name: Optional[str] = None
    confidence_score: Optional[str] = None
    image_path: Optional[str] = None
    result_images: Optional[List[str]] = []

class PlantIdentificationResponse(PlantIdentificationCreate):
    id: int
    session_id: str
    user_id: Optional[int]
    image_path: str
    scientific_name: str
    common_name: Optional[str]
    confidence_score: Optional[str]
    result_images: Optional[List[str]]
    identified_at: datetime
    is_primary: bool

    model_config = ConfigDict(from_attributes=True)

class PlantCareAdviceCreate(BaseModel):
    pass

class PlantCareAdviceResponse(BaseModel):
    id: int
    advice_text: str
    generated_at: datetime

    model_config = ConfigDict(from_attributes=True)

class PlantNoteCreate(BaseModel):
    note_text: str = Field(..., min_length=1, max_length=10000)
    # Set: the note is a reminder for that moment. On update, sending null removes it.
    remind_at: Optional[datetime] = None

    @field_validator("remind_at")
    @classmethod
    def _naive_utc(cls, value: Optional[datetime]) -> Optional[datetime]:
        """Stored as naive UTC like every other timestamp; a value without offset is UTC."""
        if value is not None and value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

class PlantNoteResponse(BaseModel):
    id: int
    note_text: str
    created_at: datetime
    remind_at: Optional[datetime] = None
    reminded_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("remind_at", "reminded_at")
    def _utc(self, value: Optional[datetime]) -> Optional[str]:
        return _as_utc(value) if value is not None else None

class ActivityResponse(BaseModel):
    id: str
    plant_id: int
    plant_name: str
    activity_type: str
    activity_data: dict
    timestamp: str

    model_config = ConfigDict(from_attributes=True)

class PlantResponse(BaseModel):
    id: int
    name: str
    species: Optional[str]
    description: Optional[str] = None
    images: List[PlantImageResponse] = []
    waterings: List[PlantWateringResponse] = []
    fertilizings: List["PlantFertilizingResponse"] = []
    care_advice: List[PlantCareAdviceResponse] = []
    notes: List[PlantNoteResponse] = []
    last_watered: Optional[datetime] = None
    last_fertilized: Optional[datetime] = None
    # The latest care event of each kind (repotted, pruned, ...), in TZ
    last_care: dict[str, datetime] = {}
    tags: Optional[List[TagResponse]] = []
    is_archived: Optional[bool] = None
    archive_reason: Optional[str] = None
    is_outdoor: Optional[bool] = False
    reaches_rain: Optional[bool] = False
    weather_config_id: Optional[int] = None
    watering_interval_days: Optional[int] = None
    watering_amount: Optional[str] = None
    winter_watering_interval_days: Optional[int] = None
    watering_snoozed_until: Optional[date] = None
    fertilizing_interval_days: Optional[int] = None
    fertilize_in_winter: Optional[bool] = None
    toxic_to_pets: Optional[bool] = None
    toxic_to_people: Optional[bool] = None
    sensor_id: Optional[str] = None
    moisture_min: Optional[int] = None
    # The sensor's latest reading (UTC); the frontend ignores one older than a day
    moisture: Optional[float] = None
    moisture_at: Optional[datetime] = None
    # Only in GET /plants/?summary=true, where the lists above are left out.
    watering_count: Optional[int] = None
    fertilizing_count: Optional[int] = None

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("moisture_at")
    def _moisture_at_utc(self, value: Optional[datetime]) -> Optional[str]:
        return _as_utc(value) if value is not None else None

class UserLogin(BaseModel):
    username: str
    password: str

class LocationImageResponse(BaseModel):
    id: int
    image_path: str
    uploaded_at: datetime
    exif_latitude: Optional[float] = None
    exif_longitude: Optional[float] = None

    model_config = ConfigDict(from_attributes=True)

class LocationBase(BaseModel):
    name: str
    item_name: Optional[str] = None
    description: Optional[str] = None
    spot_type: Literal["field", "public_spot", "forest", "meadow", "other"] = "other"
    visibility: Literal["private", "shared", "public"] = "private"
    latitude: Optional[float] = None
    longitude: Optional[float] = None

class LocationCreate(LocationBase):
    pass

class LocationUpdate(BaseModel):
    name: Optional[str] = None
    item_name: Optional[str] = None
    description: Optional[str] = None
    spot_type: Optional[Literal["field", "public_spot", "forest", "meadow", "other"]] = None
    visibility: Optional[Literal["private", "shared", "public"]] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None

def _as_utc(value: datetime) -> str:
    """Naive datetimes in these tables are UTC; say so, so the browser doesn't read them as local."""
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


class LocationNoteCreate(BaseModel):
    note_text: str = Field(..., min_length=1, max_length=10000)


class LocationNoteResponse(BaseModel):
    id: int
    note_text: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("created_at")
    def _utc(self, value: datetime) -> str:
        return _as_utc(value)


class LocationSeasonEventCreate(BaseModel):
    title: str = Field("Harvest time", min_length=1, max_length=255)
    occurred_at: datetime


class LocationSeasonEventResponse(BaseModel):
    id: int
    title: str
    occurred_at: datetime
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("occurred_at", "created_at")
    def _utc(self, value: datetime) -> str:
        return _as_utc(value)


class LocationTagsUpdate(BaseModel):
    tags: List[str] = Field(default_factory=list, max_length=100)


class LocalLocationNote(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    created_at: Optional[datetime] = None


class LocalLocationSeasonEvent(BaseModel):
    title: str = Field("Harvest time", min_length=1, max_length=255)
    occurred_at: datetime
    created_at: Optional[datetime] = None


class LocationLocalImport(BaseModel):
    """What older versions kept in the browser's localStorage, in its own shape."""
    tags: List[str] = Field(default_factory=list, max_length=500)
    notes: List[LocalLocationNote] = Field(default_factory=list, max_length=2000)
    season_events: List[LocalLocationSeasonEvent] = Field(default_factory=list, max_length=2000)


class LocationResponse(LocationBase):
    id: int
    coordinate_source: Optional[Literal["manual", "photo_exif"]] = None
    created_at: datetime
    updated_at: datetime
    images: List[LocationImageResponse] = []
    tags: List[str] = []
    notes: List[LocationNoteResponse] = []
    season_events: List[LocationSeasonEventResponse] = []

    @field_validator("tags", mode="before")
    @classmethod
    def _tag_names(cls, value):
        return [getattr(tag, "name", tag) for tag in (value or [])]

    model_config = ConfigDict(from_attributes=True)

class ShareLinkCreate(BaseModel):
    alias: str = Field(..., min_length=1, max_length=255)
    expires_in_hours: Optional[int] = None  # None = never expires

class ShareLinkResponse(BaseModel):
    id: int
    token: str
    alias: str
    expires_at: Optional[datetime] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

class WeatherConfigCreate(BaseModel):
    city_name: Optional[str] = None
    latitude: float
    longitude: float
    enabled: Optional[bool] = True
    is_default: Optional[bool] = False

class WeatherConfigUpdate(BaseModel):
    city_name: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    enabled: Optional[bool] = None
    is_default: Optional[bool] = None

class WeatherConfigResponse(BaseModel):
    id: int
    city_name: Optional[str] = None
    latitude: float
    longitude: float
    enabled: bool
    is_default: bool
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

class WeatherLogResponse(BaseModel):
    id: int
    checked_at: datetime
    city_name: Optional[str] = None
    weather_condition: Optional[str] = None
    rainfall_mm: float
    snowfall_cm: Optional[float] = None
    temperature: Optional[float] = None
    forecast_min_c: Optional[float] = None
    forecast_max_c: Optional[float] = None
    auto_watered_count: int

    model_config = ConfigDict(from_attributes=True)


class AutoWateringResponse(BaseModel):
    id: int
    plant_id: int
    plant_name: str
    watered_at: datetime
    city_name: Optional[str] = None
    rainfall_mm: Optional[float] = None
    snowfall_cm: Optional[float] = None


class AutoWateringPaginatedResponse(BaseModel):
    items: List[AutoWateringResponse]
    total: int
    limit: int
    offset: int


class WateringListItemResponse(BaseModel):
    id: int
    plant_id: int
    plant_name: str
    watered_at: datetime
    rainfall_mm: Optional[float] = None
    snowfall_cm: Optional[float] = None
    amount: Optional[str] = None
    user_id: Optional[int] = None
    weather_config_name: Optional[str] = None
    tags: List[str] = []


class WateringListPaginatedResponse(BaseModel):
    items: List[WateringListItemResponse]
    total: int
    limit: int
    offset: int


class WateringBulkDeleteRequest(BaseModel):
    ids: List[int] = Field(..., min_length=1, max_length=500)


class WateringBulkDeleteResponse(BaseModel):
    deleted: int


class UserPreferencesResponse(BaseModel):
    preferences: dict


class UserPreferencesUpdate(BaseModel):
    preferences: dict


class WeatherLogPaginatedResponse(BaseModel):
    items: List[WeatherLogResponse]
    total: int
    limit: int
    offset: int


class AuditLogResponse(BaseModel):
    id: int
    created_at: datetime
    user_id: Optional[int] = None
    username: Optional[str] = None
    action: str
    entity_type: Optional[str] = None
    entity_id: Optional[int] = None
    method: Optional[str] = None
    path: Optional[str] = None
    status_code: Optional[int] = None
    ip_address: Optional[str] = None
    user_agent: Optional[str] = None
    details: Optional[dict] = None  # parsed JSON, not the raw stored string

    model_config = ConfigDict(from_attributes=True)


class AuditLogPage(BaseModel):
    items: List[AuditLogResponse]
    total: int
    page: int
    per_page: int


class LlmProviderInfo(BaseModel):
    id: str
    label: str
    model: str


class AppConfigResponse(BaseModel):
    version: str
    tz: str
    locale: str
    auth_mode: str
    show_protected_view: bool
    enable_locations: bool
    llm_provider: str
    # Every configured provider, the default first; the UI asks which one when there are several.
    llm_providers: List[LlmProviderInfo] = []
    ai_enabled: bool
    identification_enabled: bool
    mcp_enabled: bool
    mcp_auth: str
    mcp_login: str
    floor_plans_enabled: bool
    # Winter for the watering and fertilizing schedules: first and last month, 1..12
    winter_months: List[int] = [11, 2]
    domain: str
    oidc_name: str


class OAuthRequestInfo(BaseModel):
    """What the consent page shows about a pending MCP authorization."""
    client_name: str
    redirect_host: str
    scopes: List[str]
    login: str  # "app" or the MCP_LOGIN_PROVIDER ("oidc" / "github")
    login_name: Optional[str] = None
    username: Optional[str] = None  # set once signed in via the MCP login provider


class OAuthDecision(BaseModel):
    allow_write: bool = True


class OAuthRedirect(BaseModel):
    redirect_url: str


class OAuthGrantResponse(BaseModel):
    id: int
    client_name: str
    username: Optional[str] = None
    scopes: List[str]
    created_at: datetime
    last_used_at: Optional[datetime] = None


class McpInfoResponse(BaseModel):
    server_url: str
    auth_required: bool

# Language of the notifications: "auto" follows the server's LOCALE.
NotifyLanguage = Literal["auto", "en", "de"]
# Frost warnings: at the start of a cold spell only, every frosty day, or never.
NotifyFrost = Literal["spell", "daily", "off"]


class AppSettingsResponse(BaseModel):
    floor_plans_enabled: bool
    notify_reminders: bool
    notify_watering: bool
    notify_watering_time: str
    notify_weather: bool
    notify_frost: NotifyFrost
    notify_language: NotifyLanguage
    winter_start_month: int
    winter_end_month: int


class AppSettingsUpdate(BaseModel):
    # extra="forbid": only declared settings can be written
    model_config = ConfigDict(extra="forbid")

    floor_plans_enabled: Optional[bool] = None
    notify_reminders: Optional[bool] = None
    notify_watering: Optional[bool] = None
    notify_watering_time: Optional[str] = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    notify_weather: Optional[bool] = None
    notify_frost: Optional[NotifyFrost] = None
    notify_language: Optional[NotifyLanguage] = None
    winter_start_month: Optional[int] = Field(None, ge=1, le=12)
    winter_end_month: Optional[int] = Field(None, ge=1, le=12)


class FloorPlanPlacement(BaseModel):
    plant_id: int
    x: float
    y: float


RoomLight = Literal["sunny", "bright", "partial", "shade"]
RoomTemperature = Literal["cool", "normal", "warm"]
RoomHumidity = Literal["dry", "normal", "humid"]
RoomVentilation = Literal["rarely", "sometimes", "often"]
# A polygon in plan fractions: at least a triangle, capped so a room can't bloat the plan list.
RoomPoint = List[float]
ROOM_MAX_POINTS = 64


def _check_room_points(points: Optional[List[RoomPoint]]) -> Optional[List[RoomPoint]]:
    if points is None:
        return None
    if not 3 <= len(points) <= ROOM_MAX_POINTS:
        raise ValueError(f"A room needs 3 to {ROOM_MAX_POINTS} corners")
    for point in points:
        if len(point) != 2 or not all(0 <= v <= 1 for v in point):
            raise ValueError("Corners are [x, y] pairs between 0 and 1")
    return [[round(x, 5), round(y, 5)] for x, y in points]


class FloorPlanRoomFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    color: Optional[str] = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")
    light: Optional[RoomLight] = None
    temperature: Optional[RoomTemperature] = None
    temperature_c: Optional[float] = Field(None, ge=-20, le=50)
    humidity: Optional[RoomHumidity] = None
    humidity_pct: Optional[float] = Field(None, ge=0, le=100)
    ventilation: Optional[RoomVentilation] = None


class FloorPlanRoomCreate(FloorPlanRoomFields):
    name: str = Field(..., min_length=1, max_length=60)
    points: List[RoomPoint]

    @field_validator("points")
    @classmethod
    def _valid_points(cls, v):
        return _check_room_points(v)


class FloorPlanRoomUpdate(FloorPlanRoomFields):
    name: Optional[str] = Field(None, min_length=1, max_length=60)
    points: Optional[List[RoomPoint]] = None

    @field_validator("points")
    @classmethod
    def _valid_points(cls, v):
        return _check_room_points(v)


class FloorPlanRoomResponse(BaseModel):
    id: int
    name: str
    points: List[RoomPoint]
    color: Optional[str] = None
    light: Optional[str] = None
    temperature: Optional[str] = None
    temperature_c: Optional[float] = None
    humidity: Optional[str] = None
    humidity_pct: Optional[float] = None
    ventilation: Optional[str] = None


class FloorPlanResponse(BaseModel):
    id: int
    name: str
    address: Optional[str] = None
    image_path: str
    width: int
    height: int
    sort_order: int
    placements: List[FloorPlanPlacement] = []
    rooms: List[FloorPlanRoomResponse] = []


class FloorPlanUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    address: Optional[str] = Field(None, max_length=255)
    sort_order: Optional[int] = Field(None, ge=0, le=10000)


class FloorPlanPlacementUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float = Field(..., ge=0, le=1)
    y: float = Field(..., ge=0, le=1)

PlantResponse.model_rebuild()
