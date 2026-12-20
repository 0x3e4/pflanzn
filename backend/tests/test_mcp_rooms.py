"""Room context in the MCP tools: which room a plant stands in and what it's like there."""
import json
from unittest.mock import MagicMock, patch

import pytest

from app.models import FloorPlan, FloorPlanRoom, Plant
from app.services import floor_plan_rooms as rooms_service
from app.services.mcp_tools import (
    ToolContext,
    ToolError,
    find_tool,
    get_plant,
    get_watering_plan,
    list_plants,
    list_rooms,
    update_room,
)

L_SHAPE = [[0, 0], [1, 0], [1, 0.5], [0.5, 0.5], [0.5, 1], [0, 1]]


def _room(room_id, points, **extra):
    return FloorPlanRoom(id=room_id, floor_plan_id=1, name=extra.pop("name", f"Room {room_id}"),
                         points=json.dumps(points), **extra)


def _square(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


BATHROOM = _room(7, _square(0, 0, 0.5, 0.5), name="Bathroom", light="partial", humidity="dry",
                 humidity_pct=37.0, ventilation="often")
PLAN = FloorPlan(id=1, name="EG", sort_order=0)
PLAN.rooms = [BATHROOM, _room(8, _square(0.5, 0, 1, 1), name="Kitchen")]


def _plant(plant_id, name, x=None, y=None, **extra):
    plant = Plant(id=plant_id, name=name, species=None, is_archived=False, is_outdoor=False, reaches_rain=False,
                  floor_plan_id=1 if x is not None else None, plan_x=x, plan_y=y, **extra)
    plant.tags = []
    return plant


FERN = _plant(1, "Fern", 0.2, 0.2, watering_interval_days=3)
BASIL = _plant(2, "Basil", 0.8, 0.5)
CACTUS = _plant(3, "Cactus", 0.2, 0.9)  # on the plan, but in no room
UNPLACED = _plant(4, "Aloe")


def _ctx(mock_db):
    return ToolContext(db=mock_db, user=None, scopes={"pflanzn:read", "pflanzn:write"})


def _db(plants=(), room=None):
    """db.query(FloorPlan) → the plan; db.query(Plant) → plants; db.query(FloorPlanRoom) → room."""
    db = MagicMock()

    def query(model, *args):
        chain = MagicMock()
        for method in ("filter", "order_by", "options", "join", "group_by", "limit"):
            getattr(chain, method).return_value = chain
        values = {FloorPlan: [PLAN], Plant: list(plants), FloorPlanRoom: [room] if room else []}.get(model, [])
        chain.all.return_value = values
        chain.first.return_value = values[0] if values else None
        return chain

    db.query.side_effect = query
    return db


@pytest.fixture(autouse=True)
def _floor_plans_on():
    with patch("app.services.app_settings.floor_plans_enabled", return_value=True) as enabled, \
         patch("app.services.mcp_tools._last_dates", return_value={}):
        yield enabled


class TestGeometry:
    def test_concave_room(self):
        assert rooms_service.point_in_polygon(0.25, 0.75, L_SHAPE)
        assert not rooms_service.point_in_polygon(0.75, 0.75, L_SHAPE)

    def test_smaller_room_wins_overlap(self):
        bedroom = _room(1, _square(0, 0, 0.5, 0.5))
        closet = _room(2, _square(0.1, 0.1, 0.2, 0.2))
        assert rooms_service.room_at([bedroom, closet], 0.15, 0.15) is closet
        assert rooms_service.room_at([bedroom, closet], 0.4, 0.4) is bedroom
        assert rooms_service.room_at([bedroom], 0.9, 0.9) is None

    def test_broken_points_are_ignored(self):
        assert rooms_service.room_at([FloorPlanRoom(id=1, points="not json")], 0.5, 0.5) is None

    def test_conditions_leave_out_unknowns(self):
        assert rooms_service.room_conditions(BATHROOM) == {
            "light": "partial", "humidity": "dry", "humidity_pct": 37.0, "windows_opened": "often"}


class TestReadTools:
    def test_get_plant_has_room_with_conditions(self):
        db = _db()
        db.query.side_effect = None
        with patch("app.services.mcp_tools._get_plant", return_value=FERN), \
             patch("app.services.mcp_tools.rooms_service.load_index",
                   return_value=rooms_service.PlanIndex({1: "EG"}, {1: PLAN.rooms})), \
             patch("app.services.mcp_tools.reminder_service.upcoming", return_value=[]):
            result = get_plant(_ctx(db), {"plant_id": 1})
        assert result["floor_plan"] == "EG"
        assert result["room"] == {"id": 7, "name": "Bathroom", "light": "partial", "humidity": "dry",
                                  "humidity_pct": 37.0, "windows_opened": "often"}

    def test_get_plant_without_floor_plans(self, _floor_plans_on):
        _floor_plans_on.return_value = False
        db = MagicMock()
        with patch("app.services.mcp_tools._get_plant", return_value=FERN), \
             patch("app.services.mcp_tools.reminder_service.upcoming", return_value=[]):
            result = get_plant(_ctx(db), {"plant_id": 1})
        assert result["floor_plan"] is None and result["room"] is None

    def test_list_plants_names_rooms_and_filters_by_room(self):
        db = _db([FERN, BASIL, CACTUS, UNPLACED])
        rooms = {p["name"]: p["room"] for p in list_plants(_ctx(db), {})["plants"]}
        assert rooms == {"Fern": "Bathroom", "Basil": "Kitchen", "Cactus": None, "Aloe": None}
        result = list_plants(_ctx(db), {"room": "bathroom"})
        assert [p["name"] for p in result["plants"]] == ["Fern"]

    def test_room_filter_needs_floor_plans(self, _floor_plans_on):
        _floor_plans_on.return_value = False
        with pytest.raises(ToolError, match="switched off"):
            list_plants(_ctx(_db([FERN])), {"room": "Bathroom"})

    def test_list_plants_hides_plan_fields_when_off(self, _floor_plans_on):
        _floor_plans_on.return_value = False
        plant = list_plants(_ctx(_db([FERN])), {})["plants"][0]
        assert "room" not in plant and "floor_plan" not in plant

    def test_watering_plan_names_the_room(self):
        db = _db([FERN])
        with patch("app.services.mcp_tools._watering_due", return_value=(0, True)):
            item = get_watering_plan(_ctx(db), {})["plan"][0]
        assert item["plant"] == "Fern" and item["room"] == "Bathroom"

    def test_list_rooms(self):
        result = list_rooms(_ctx(_db([FERN, BASIL, CACTUS])), {})
        plan = result["floor_plans"][0]
        assert plan["name"] == "EG"
        bathroom, kitchen = plan["rooms"]
        assert bathroom["name"] == "Bathroom" and bathroom["humidity_pct"] == 37.0
        assert [p["name"] for p in bathroom["plants"]] == ["Fern"]
        assert [p["name"] for p in kitchen["plants"]] == ["Basil"]
        assert [p["name"] for p in plan["plants_outside_rooms"]] == ["Cactus"]
        assert "dry under 40 %" in result["thresholds"]["humidity"]

    def test_list_rooms_needs_floor_plans(self, _floor_plans_on):
        _floor_plans_on.return_value = False
        with pytest.raises(ToolError, match="switched off"):
            list_rooms(_ctx(_db()), {})


class TestUpdateRoom:
    def _room(self, **extra):
        return _room(7, _square(0, 0, 0.5, 0.5), name="Bathroom", **extra)

    def test_measured_humidity_sets_category(self):
        room = self._room(humidity="humid")
        db = _db(room=room)
        result = update_room(_ctx(db), {"room_id": 7, "humidity_pct": 37, "windows_opened": "often"})
        assert (room.humidity, room.humidity_pct, room.ventilation) == ("dry", 37.0, "often")
        assert result["humidity"] == "dry" and set(result["updated"]) == {"humidity_pct", "windows_opened"}
        db.commit.assert_called_once()

    def test_category_alone_clears_old_measurement(self):
        room = self._room(temperature="warm", temperature_c=25.0)
        update_room(_ctx(_db(room=room)), {"room_id": 7, "temperature": "cool"})
        assert (room.temperature, room.temperature_c) == ("cool", None)

    def test_null_clears(self):
        room = self._room(light="sunny")
        update_room(_ctx(_db(room=room)), {"room_id": 7, "light": None})
        assert room.light is None

    @pytest.mark.parametrize("args", [
        {"room_id": 7, "light": "disco"},
        {"room_id": 7, "humidity_pct": 120},
        {"room_id": 7, "temperature_c": "warm"},
        {"room_id": 7, "humidity_pct": True},
        {"room_id": 7},
    ])
    def test_invalid_input(self, args):
        db = _db(room=self._room())
        with pytest.raises(ToolError):
            update_room(_ctx(db), args)
        db.commit.assert_not_called()

    def test_unknown_room(self):
        with pytest.raises(ToolError, match="list_rooms"):
            update_room(_ctx(_db()), {"room_id": 99, "light": "shade"})

    def test_is_a_write_tool(self):
        assert find_tool("update_room", {"pflanzn:read"}) is None
        assert find_tool("update_room", {"pflanzn:read", "pflanzn:write"}) is not None
        assert find_tool("list_rooms", {"pflanzn:read"}) is not None
