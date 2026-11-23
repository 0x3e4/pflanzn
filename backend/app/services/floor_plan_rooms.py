"""Rooms on floor plans: which room a plant is in and what it's like there.

A plant has no room column. It is in the room whose polygon contains its spot on the plan
(the smaller room where rooms overlap), the same rule the frontend uses
(frontend/src/services/floorPlanRooms.ts).

Rooms are members only, like the plans they are drawn on: callers check that.
"""
import json
from dataclasses import dataclass
from typing import Optional

from sqlalchemy.orm import Session

from app.models import FloorPlan, FloorPlanRoom, Plant

LIGHT = ("sunny", "bright", "partial", "shade")
TEMPERATURE = ("cool", "normal", "warm")
HUMIDITY = ("dry", "normal", "humid")
VENTILATION = ("rarely", "sometimes", "often")
TEMPERATURE_RANGE = (-20.0, 50.0)
HUMIDITY_RANGE = (0.0, 100.0)


def humidity_level(pct: float) -> str:
    """Relative humidity → category; most tropical houseplants want 40 % or more."""
    return "dry" if pct < 40 else "normal" if pct <= 60 else "humid"


def temperature_level(celsius: float) -> str:
    return "cool" if celsius < 16 else "normal" if celsius <= 23 else "warm"


def derive_levels(room: FloorPlanRoom) -> None:
    """A measured value decides the category, so the two can't disagree."""
    if room.humidity_pct is not None:
        room.humidity = humidity_level(room.humidity_pct)
    if room.temperature_c is not None:
        room.temperature = temperature_level(room.temperature_c)


def room_points(room: FloorPlanRoom) -> list[list[float]]:
    try:
        points = json.loads(room.points)
    except (TypeError, ValueError):
        return []
    return points if isinstance(points, list) else []


def point_in_polygon(x: float, y: float, points: list[list[float]]) -> bool:
    """Even-odd ray casting over plan fractions."""
    inside = False
    j = len(points) - 1
    for i in range(len(points)):
        xi, yi = points[i]
        xj, yj = points[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def polygon_area(points: list[list[float]]) -> float:
    area = 0.0
    j = len(points) - 1
    for i in range(len(points)):
        area += points[j][0] * points[i][1] - points[i][0] * points[j][1]
        j = i
    return abs(area) / 2


def room_at(rooms: list[FloorPlanRoom], x: float, y: float) -> Optional[FloorPlanRoom]:
    hits = []
    for room in rooms:
        points = room_points(room)
        if len(points) >= 3 and point_in_polygon(x, y, points):
            hits.append((polygon_area(points), room))
    return min(hits, key=lambda hit: hit[0])[1] if hits else None


def room_conditions(room: FloorPlanRoom) -> dict:
    """What's known about a room; unknown details are left out."""
    values = {
        "light": room.light,
        "temperature": room.temperature,
        "temperature_c": room.temperature_c,
        "humidity": room.humidity,
        "humidity_pct": room.humidity_pct,
        "windows_opened": room.ventilation,
    }
    return {key: value for key, value in values.items() if value is not None}


@dataclass
class PlanIndex:
    """Every floor plan's name and rooms, loaded once per request."""
    names: dict[int, str]
    rooms: dict[int, list[FloorPlanRoom]]

    def room_of(self, plant: Plant) -> Optional[FloorPlanRoom]:
        if plant.floor_plan_id is None or plant.plan_x is None or plant.plan_y is None:
            return None
        return room_at(self.rooms.get(plant.floor_plan_id, []), plant.plan_x, plant.plan_y)


def load_index(db: Session) -> PlanIndex:
    plans = db.query(FloorPlan).order_by(FloorPlan.sort_order, FloorPlan.id).all()
    return PlanIndex(
        names={plan.id: plan.name for plan in plans},
        rooms={plan.id: list(plan.rooms or []) for plan in plans},
    )
