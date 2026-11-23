import {
    FloorPlan,
    FloorPlanRoom,
    RoomHumidity,
    RoomLight,
    RoomPoint,
    RoomTemperature,
    RoomVentilation,
} from "../types/FloorPlan";
import { formatTemperature, TemperatureUnit } from "./temperature";

/**
 * Soft room colours. Blues, violets and warm neutrals: none sits near the red / amber / green
 * of the watering rings, and the plan shows them as a light tint, so the markers stay readable.
 */
export const ROOM_PALETTE = [
    "#5b9bd5",
    "#9b7ede",
    "#e58fb8",
    "#c9a227",
    "#4fb3bf",
    "#7f8fd8",
    "#b98b6e",
    "#8fa3b8",
] as const;

/** A room's own colour, or a stable palette pick from its id (the same on every device). */
export const roomColor = (room: Pick<FloorPlanRoom, "id" | "color">): string =>
    room.color ?? ROOM_PALETTE[Math.abs(room.id) % ROOM_PALETTE.length];

/** The palette colour the next new room would get, so a draft already looks like the result. */
export const nextRoomColor = (plan: FloorPlan): string => {
    const used = new Set(plan.rooms.map(roomColor));
    return ROOM_PALETTE.find((c) => !used.has(c)) ?? ROOM_PALETTE[plan.rooms.length % ROOM_PALETTE.length];
};

/** Even-odd ray casting; points on the plan are fractions, so no scaling is needed. */
export const pointInPolygon = (x: number, y: number, points: RoomPoint[]): boolean => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
};

/** The room a spot on the plan lies in. Overlaps go to the smaller room (a closet inside a bedroom). */
export const roomAt = (plan: FloorPlan, x: number, y: number): FloorPlanRoom | null => {
    const hits = plan.rooms.filter((room) => room.points.length >= 3 && pointInPolygon(x, y, room.points));
    if (hits.length <= 1) return hits[0] ?? null;
    return hits.reduce((a, b) => (polygonArea(b.points) < polygonArea(a.points) ? b : a));
};

/** The room a plant is placed in, across all plans. */
export const roomOfPlant = (
    plans: FloorPlan[],
    plantId: number,
): { plan: FloorPlan; room: FloorPlanRoom | null } | null => {
    for (const plan of plans) {
        const placement = plan.placements.find((pl) => pl.plant_id === plantId);
        if (placement) return { plan, room: roomAt(plan, placement.x, placement.y) };
    }
    return null;
};

// --- Rooms as hashtags ---------------------------------------------------------------
// A room acts like a tag of the plants standing in it. A tag with the same name (any case,
// spaces, "_" or "-") and the room are one hashtag; rooms without such a tag get one of their own.

/** "Living room", "living_room" and "#LivingRoom" are the same hashtag. */
export const hashtagKey = (name: string): string =>
    name
        .trim()
        .replace(/^#/, "")
        .toLocaleLowerCase()
        .replace(/[\s_-]+/g, "");

/** How a room without a tag of its own is written as one: "Living room" → "living_room". */
export const roomHashtagName = (roomName: string): string => roomName.trim().toLocaleLowerCase().replace(/\s+/g, "_");

/** Ids of room hashtags that have no tag of their own: far below the special filters (-1, -2). */
export const ROOM_HASHTAG_ID_BASE = -1000;

export interface RoomHashtag {
    /** The tag's id, or ROOM_HASHTAG_ID_BASE - the first room's id when there is no such tag. */
    id: number;
    key: string;
    name: string;
    /** True when a real tag has this name too. */
    tagged: boolean;
    rooms: { plan: FloorPlan; room: FloorPlanRoom }[];
}

export const roomHashtags = (plans: FloorPlan[], tags: { id: number; name: string }[]): RoomHashtag[] => {
    const byKey = new Map<string, RoomHashtag>();
    for (const plan of plans) {
        for (const room of plan.rooms) {
            const key = hashtagKey(room.name);
            if (!key) continue;
            const entry = byKey.get(key);
            if (entry) {
                entry.rooms.push({ plan, room });
                continue;
            }
            const tag = tags.find((t) => hashtagKey(t.name) === key);
            byKey.set(key, {
                id: tag ? tag.id : ROOM_HASHTAG_ID_BASE - room.id,
                key,
                name: tag ? tag.name : roomHashtagName(room.name),
                tagged: Boolean(tag),
                rooms: [{ plan, room }],
            });
        }
    }
    return [...byKey.values()];
};

/** The hashtag key of the room each placed plant stands in. */
export const plantRoomKeys = (plans: FloorPlan[]): Map<number, string> => {
    const keys = new Map<number, string>();
    for (const plan of plans) {
        for (const placement of plan.placements) {
            const room = roomAt(plan, placement.x, placement.y);
            if (room) keys.set(placement.plant_id, hashtagKey(room.name));
        }
    }
    return keys;
};

/** "Bedroom on Flat, Holiday home" — which rooms a hashtag stands for. */
export const describeRoomHashtag = (hashtag: RoomHashtag): string => {
    const names = [...new Set(hashtag.rooms.map((r) => r.room.name))].join(" / ");
    const plans = [...new Set(hashtag.rooms.map((r) => r.plan.name))].join(", ");
    return `Room ${names} on ${plans}`;
};

const signedArea = (points: RoomPoint[]): number => {
    let area = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        area += points[j][0] * points[i][1] - points[i][0] * points[j][1];
    }
    return area / 2;
};

export const polygonArea = (points: RoomPoint[]): number => Math.abs(signedArea(points));

/** Where the room's label goes: the area centroid, or the corner average for a degenerate shape. */
export const roomLabelPoint = (points: RoomPoint[]): RoomPoint => {
    const area = signedArea(points);
    if (Math.abs(area) < 1e-6) {
        const n = points.length || 1;
        return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
    }
    let cx = 0;
    let cy = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const cross = points[j][0] * points[i][1] - points[i][0] * points[j][1];
        cx += (points[j][0] + points[i][0]) * cross;
        cy += (points[j][1] + points[i][1]) * cross;
    }
    return [cx / (6 * area), cy / (6 * area)];
};

export const svgPoints = (points: RoomPoint[]): string => points.map(([x, y]) => `${x},${y}`).join(" ");

// Same thresholds as the server (backend/app/services/floor_plan_rooms.py).
export const humidityLevel = (pct: number): RoomHumidity => (pct < 40 ? "dry" : pct <= 60 ? "normal" : "humid");
export const temperatureLevel = (celsius: number): RoomTemperature =>
    celsius < COOL_BELOW_C ? "cool" : celsius <= WARM_ABOVE_C ? "normal" : "warm";

export const LIGHT_LABELS: Record<RoomLight, string> = {
    sunny: "Direct sun",
    bright: "Bright, indirect",
    partial: "Partial shade",
    shade: "Shade",
};
export const TEMPERATURE_LABELS: Record<RoomTemperature, string> = {
    cool: "Cool",
    normal: "Normal",
    warm: "Warm",
};
const COOL_BELOW_C = 16;
const WARM_ABOVE_C = 23;

/** The category bounds in the shown unit, rounded to whole degrees (16 °C ≈ 61 °F). */
export const temperatureHints = (unit: TemperatureUnit): Record<RoomTemperature, string> => {
    const cool = formatTemperature(COOL_BELOW_C, unit, 0);
    const warm = formatTemperature(WARM_ABOVE_C, unit, 0);
    return {
        cool: `under ${cool}`,
        normal: `${cool.split(" ")[0]}–${warm}`,
        warm: `over ${warm}`,
    };
};
export const HUMIDITY_LABELS: Record<RoomHumidity, string> = {
    dry: "Dry",
    normal: "Normal",
    humid: "Humid",
};
export const HUMIDITY_HINTS: Record<RoomHumidity, string> = {
    dry: "under 40 %",
    normal: "40–60 %",
    humid: "over 60 %",
};
export const VENTILATION_LABELS: Record<RoomVentilation, string> = {
    rarely: "Rarely",
    sometimes: "Sometimes",
    often: "Often",
};

const formatNumber = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/** One line of what's known about a room, e.g. "Bright, indirect · Dry air (37 %) · Aired often". */
export const describeRoom = (room: FloorPlanRoom, unit: TemperatureUnit = "celsius"): string => {
    const parts: string[] = [];
    if (room.light) parts.push(LIGHT_LABELS[room.light]);
    if (room.temperature) {
        const value = room.temperature_c !== null ? ` (${formatTemperature(room.temperature_c, unit)})` : "";
        parts.push(`${TEMPERATURE_LABELS[room.temperature]} temperature${value}`);
    }
    if (room.humidity) {
        const value = room.humidity_pct !== null ? ` (${formatNumber(room.humidity_pct)} %)` : "";
        parts.push(`${HUMIDITY_LABELS[room.humidity]} air${value}`);
    }
    if (room.ventilation) parts.push(`Aired ${VENTILATION_LABELS[room.ventilation].toLowerCase()}`);
    return parts.join(" · ");
};
