import logging
from time import sleep

from mariadb import InterfaceError, OperationalError
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

from app.core.config import settings

# Configure logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

# SQLAlchemy setup for ORM
DATABASE_URL = f"mariadb+mariadbconnector://{settings.DB_USER}:{settings.DB_PASSWORD}@{settings.DB_HOST}:{settings.DB_PORT}/{settings.DB_NAME}"

engine = create_engine(
    DATABASE_URL,
    pool_size=10,
    max_overflow=20,
    pool_timeout=30,
    pool_recycle=300,
    pool_pre_ping=True
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def _execute_ddl(statement: str):
    with engine.begin() as connection:
        connection.execute(text(statement))


def _ensure_locations_schema():
    """
    Lightweight idempotent migration for deployments that already had a minimal
    `locations` table from earlier iterations of the feature.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())

    if "locations" in tables:
        location_columns = {column["name"] for column in inspector.get_columns("locations")}
        location_alters = []

        if "item_name" not in location_columns:
            location_alters.append("ADD COLUMN item_name VARCHAR(255) NULL AFTER name")
        if "description" not in location_columns:
            location_alters.append("ADD COLUMN description TEXT NULL")
        if "spot_type" not in location_columns:
            location_alters.append("ADD COLUMN spot_type VARCHAR(50) NOT NULL DEFAULT 'other'")
        if "visibility" not in location_columns:
            location_alters.append("ADD COLUMN visibility VARCHAR(20) NOT NULL DEFAULT 'private'")
        if "latitude" not in location_columns:
            location_alters.append("ADD COLUMN latitude DOUBLE NULL")
        if "longitude" not in location_columns:
            location_alters.append("ADD COLUMN longitude DOUBLE NULL")
        if "coordinate_source" not in location_columns:
            location_alters.append("ADD COLUMN coordinate_source VARCHAR(20) NULL")
        if "created_at" not in location_columns:
            location_alters.append("ADD COLUMN created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP")
        if "updated_at" not in location_columns:
            location_alters.append("ADD COLUMN updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP")

        for alter in location_alters:
            _execute_ddl(f"ALTER TABLE locations {alter}")

        inspector = inspect(engine)
        location_indexes = {index["name"] for index in inspector.get_indexes("locations")}
        if "idx_locations_spot_type" not in location_indexes:
            _execute_ddl("CREATE INDEX idx_locations_spot_type ON locations (spot_type)")
        if "idx_locations_visibility" not in location_indexes:
            _execute_ddl("CREATE INDEX idx_locations_visibility ON locations (visibility)")

        unique_constraints = {uc["name"] for uc in inspector.get_unique_constraints("locations")}
        if "name" in unique_constraints:
            _execute_ddl("ALTER TABLE locations DROP INDEX `name`")

    if "location_images" in tables:
        location_image_indexes = {index["name"] for index in inspector.get_indexes("location_images")}
        if "idx_location_images_location_id" not in location_image_indexes:
            _execute_ddl("CREATE INDEX idx_location_images_location_id ON location_images (location_id)")

def _ensure_share_links_schema():
    """Idempotent migration for the share_links table."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "share_links" not in tables:
        return  # create_all already handled it


def _ensure_fertilizings_schema():
    """Idempotent migration for the plant_fertilizings table."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "plant_fertilizings" not in tables:
        return  # create_all already handled it


def _ensure_weather_schema():
    """Idempotent migration for weather and plant outdoor fields."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())

    if "weather_logs" in tables:
        log_columns = {column["name"] for column in inspector.get_columns("weather_logs")}
        if "city_name" not in log_columns:
            _execute_ddl("ALTER TABLE weather_logs ADD COLUMN city_name VARCHAR(255) NULL AFTER longitude")
        for column in ("snowfall_cm", "forecast_min_c", "forecast_max_c"):
            if column not in log_columns:
                _execute_ddl(f"ALTER TABLE weather_logs ADD COLUMN {column} FLOAT NULL")

    if "plant_waterings" in tables:
        watering_columns = {column["name"] for column in inspector.get_columns("plant_waterings")}
        if "rainfall_mm" not in watering_columns:
            _execute_ddl("ALTER TABLE plant_waterings ADD COLUMN rainfall_mm FLOAT NULL")
        if "snowfall_cm" not in watering_columns:
            _execute_ddl("ALTER TABLE plant_waterings ADD COLUMN snowfall_cm FLOAT NULL")
        if "amount" not in watering_columns:
            _execute_ddl("ALTER TABLE plant_waterings ADD COLUMN amount VARCHAR(16) NULL")
        if "sitter" not in watering_columns:
            _execute_ddl("ALTER TABLE plant_waterings ADD COLUMN sitter VARCHAR(100) NULL")

    if "plants" in tables:
        plant_columns = {column["name"] for column in inspector.get_columns("plants")}
        if "is_outdoor" not in plant_columns:
            _execute_ddl("ALTER TABLE plants ADD COLUMN is_outdoor TINYINT(1) NOT NULL DEFAULT 0")
        if "reaches_rain" not in plant_columns:
            _execute_ddl("ALTER TABLE plants ADD COLUMN reaches_rain TINYINT(1) NOT NULL DEFAULT 0")
        if "weather_config_id" not in plant_columns:
            _execute_ddl("ALTER TABLE plants ADD COLUMN weather_config_id INT NULL")
            # FK can only be added after weather_configs table exists (create_all runs first)
            try:
                _execute_ddl(
                    "ALTER TABLE plants ADD CONSTRAINT fk_plants_weather_config "
                    "FOREIGN KEY (weather_config_id) REFERENCES weather_configs(id) ON DELETE SET NULL"
                )
            except Exception:
                pass  # FK may already exist or table not ready

    if "weather_configs" in tables:
        config_columns = {column["name"] for column in inspector.get_columns("weather_configs")}
        if "is_default" not in config_columns:
            _execute_ddl("ALTER TABLE weather_configs ADD COLUMN is_default TINYINT(1) NOT NULL DEFAULT 0")
            # Mark the lowest-id existing config as default so NULL plants keep auto-watering somewhere
            _execute_ddl(
                "UPDATE weather_configs SET is_default = 1 "
                "WHERE id = (SELECT id FROM (SELECT MIN(id) AS id FROM weather_configs) AS t) "
                "AND id IS NOT NULL"
            )

    if "plants" in tables and "weather_configs" in tables:
        # Backfill: assign every NULL outdoor rain-reaching plant to the default config
        # so cross-zone watering can no longer leak via the OR-NULL filter.
        # Idempotent: only updates rows still NULL, no-op once assignments exist.
        _execute_ddl(
            "UPDATE plants SET weather_config_id = "
            "(SELECT id FROM weather_configs WHERE is_default = 1 LIMIT 1) "
            "WHERE weather_config_id IS NULL "
            "AND is_outdoor = 1 AND reaches_rain = 1 "
            "AND (SELECT COUNT(*) FROM weather_configs WHERE is_default = 1) = 1"
        )


def _ensure_plants_schema():
    """Idempotent migration for the plants table (watering schedule)."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "plants" not in tables:
        return  # create_all already handled it
    plant_columns = {column["name"] for column in inspector.get_columns("plants")}
    if "watering_interval_days" not in plant_columns:
        _execute_ddl("ALTER TABLE plants ADD COLUMN watering_interval_days INT NULL")
    if "watering_amount" not in plant_columns:
        _execute_ddl("ALTER TABLE plants ADD COLUMN watering_amount VARCHAR(16) NULL")
    if "floor_plan_id" not in plant_columns:
        _execute_ddl("ALTER TABLE plants ADD COLUMN floor_plan_id INT NULL")
        _execute_ddl("CREATE INDEX ix_plants_floor_plan_id ON plants (floor_plan_id)")
        # floor_plans exists by now: create_all runs before the migrations
        try:
            _execute_ddl(
                "ALTER TABLE plants ADD CONSTRAINT fk_plants_floor_plan "
                "FOREIGN KEY (floor_plan_id) REFERENCES floor_plans(id) ON DELETE SET NULL"
            )
        except Exception:
            pass  # FK may already exist
    if "plan_x" not in plant_columns:
        _execute_ddl("ALTER TABLE plants ADD COLUMN plan_x DOUBLE NULL")
    if "plan_y" not in plant_columns:
        _execute_ddl("ALTER TABLE plants ADD COLUMN plan_y DOUBLE NULL")
    for column, ddl in PLANT_CARE_COLUMNS.items():
        if column not in plant_columns:
            _execute_ddl(f"ALTER TABLE plants ADD COLUMN {column} {ddl}")


# Care schedule and plant facts added after the first release: column -> type, all nullable.
PLANT_CARE_COLUMNS = {
    "winter_watering_interval_days": "INT NULL",
    "watering_snoozed_until": "DATE NULL",
    "fertilizing_interval_days": "INT NULL",
    "fertilize_in_winter": "BOOLEAN NULL",
    "toxic_to_pets": "BOOLEAN NULL",
    "toxic_to_people": "BOOLEAN NULL",
    # Soil moisture sensor: its id, the % below which the plant needs water, the latest reading
    "sensor_id": "VARCHAR(120) NULL",
    "moisture_min": "INT NULL",
    "moisture": "FLOAT NULL",
    "moisture_at": "DATETIME NULL",
}


def _ensure_users_schema():
    """Idempotent migration for the users table (preferences column)."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "users" not in tables:
        return  # create_all already handled it
    user_columns = {column["name"] for column in inspector.get_columns("users")}
    if "preferences" not in user_columns:
        _execute_ddl("ALTER TABLE users ADD COLUMN preferences TEXT NOT NULL DEFAULT ('{}')")


def _ensure_identifications_schema():
    """Idempotent migration for plant_identifications (full scientific name)."""
    inspector = inspect(engine)
    if "plant_identifications" not in set(inspector.get_table_names()):
        return  # create_all already handled it
    columns = {column["name"] for column in inspector.get_columns("plant_identifications")}
    if "scientific_name_full" not in columns:
        _execute_ddl("ALTER TABLE plant_identifications ADD COLUMN scientific_name_full VARCHAR(255) NULL AFTER scientific_name")


def _ensure_plant_notes_schema():
    """Idempotent migration for plant_notes (reminders)."""
    inspector = inspect(engine)
    if "plant_notes" not in set(inspector.get_table_names()):
        return  # create_all already handled it
    columns = {column["name"] for column in inspector.get_columns("plant_notes")}
    if "remind_at" not in columns:
        _execute_ddl("ALTER TABLE plant_notes ADD COLUMN remind_at DATETIME NULL")
    if "reminded_at" not in columns:
        _execute_ddl("ALTER TABLE plant_notes ADD COLUMN reminded_at DATETIME NULL")
    indexes = {index["name"] for index in inspector.get_indexes("plant_notes")}
    if "idx_plant_notes_remind_at" not in indexes:
        _execute_ddl("CREATE INDEX idx_plant_notes_remind_at ON plant_notes (remind_at)")


def _ensure_audit_logs_schema():
    """Idempotent migration for the audit_logs table (indexes)."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "audit_logs" not in tables:
        return  # create_all already handled it on a fresh DB
    existing = {index["name"] for index in inspector.get_indexes("audit_logs")}
    wanted = {
        "idx_audit_logs_created_at": "created_at",
        "idx_audit_logs_user_id": "user_id",
        "idx_audit_logs_action": "action",
        "idx_audit_logs_entity_type": "entity_type",
    }
    for name, column in wanted.items():
        if name not in existing:
            _execute_ddl(f"CREATE INDEX {name} ON audit_logs ({column})")


def get_db():
    db = None
    for attempt in range(3):
        try:
            db = SessionLocal()
            yield db
            break
        except (InterfaceError, OperationalError) as e:
            logger.warning(f"Database connection lost: {e}. Retrying in 2 seconds (attempt {attempt+1}/3)...")
            sleep(2)
        finally:
            if db:
                db.close()
                logger.debug("Database session closed.")

def init_db():
    """
    Initializes the database by creating necessary tables based on models.py.
    """
    from app import models
    models.Base.metadata.create_all(bind=engine)
    _ensure_locations_schema()
    _ensure_share_links_schema()
    _ensure_fertilizings_schema()
    _ensure_weather_schema()
    _ensure_plants_schema()
    _ensure_users_schema()
    _ensure_audit_logs_schema()
    _ensure_identifications_schema()
    _ensure_plant_notes_schema()
    logger.debug("Database tables ensured.")
