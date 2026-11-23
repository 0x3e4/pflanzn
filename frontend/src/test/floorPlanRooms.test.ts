import { describe, expect, it } from "vitest";
import { FloorPlan, FloorPlanRoom, RoomPoint } from "../types/FloorPlan";
import {
    describeRoom,
    describeRoomHashtag,
    hashtagKey,
    humidityLevel,
    plantRoomKeys,
    ROOM_HASHTAG_ID_BASE,
    roomHashtags,
    nextRoomColor,
    pointInPolygon,
    ROOM_PALETTE,
    roomAt,
    roomColor,
    roomLabelPoint,
    roomOfPlant,
    temperatureLevel,
} from "../services/floorPlanRooms";

const square = (x0: number, y0: number, x1: number, y1: number): RoomPoint[] => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
];

const room = (id: number, points: RoomPoint[], extra: Partial<FloorPlanRoom> = {}): FloorPlanRoom => ({
    id,
    name: `Room ${id}`,
    points,
    color: null,
    light: null,
    temperature: null,
    temperature_c: null,
    humidity: null,
    humidity_pct: null,
    ventilation: null,
    ...extra,
});

const plan = (rooms: FloorPlanRoom[], placements = [{ plant_id: 1, x: 0.15, y: 0.15 }]): FloorPlan => ({
    id: 1,
    name: "EG",
    address: null,
    image_path: "floorplans/x",
    width: 100,
    height: 100,
    sort_order: 0,
    placements,
    rooms,
});

// An L-shaped flat: the inner corner (0.75, 0.75) is outside.
const lShape: RoomPoint[] = [
    [0, 0],
    [1, 0],
    [1, 0.5],
    [0.5, 0.5],
    [0.5, 1],
    [0, 1],
];

describe("floorPlanRooms", () => {
    it("knows what lies inside a concave room", () => {
        expect(pointInPolygon(0.25, 0.75, lShape)).toBe(true);
        expect(pointInPolygon(0.75, 0.25, lShape)).toBe(true);
        expect(pointInPolygon(0.75, 0.75, lShape)).toBe(false);
    });

    it("gives overlapping spots to the smaller room", () => {
        const bedroom = room(1, square(0, 0, 0.5, 0.5));
        const closet = room(2, square(0.1, 0.1, 0.2, 0.2));
        expect(roomAt(plan([bedroom, closet]), 0.15, 0.15)?.id).toBe(2);
        expect(roomAt(plan([bedroom, closet]), 0.4, 0.4)?.id).toBe(1);
        expect(roomAt(plan([bedroom]), 0.9, 0.9)).toBeNull();
    });

    it("finds a plant's plan and room", () => {
        const plans = [plan([room(3, square(0, 0, 0.5, 0.5))])];
        expect(roomOfPlant(plans, 1)?.room?.id).toBe(3);
        expect(roomOfPlant(plans, 2)).toBeNull();
    });

    it("keeps colours stable and prefers unused ones for new rooms", () => {
        expect(roomColor({ id: 9, color: null })).toBe(ROOM_PALETTE[9 % ROOM_PALETTE.length]);
        expect(roomColor({ id: 9, color: "#123456" })).toBe("#123456");
        const used = plan([room(0, square(0, 0, 1, 1))]);
        expect(nextRoomColor(used)).toBe(ROOM_PALETTE[1]);
    });

    it("puts the label in the middle of the room", () => {
        expect(roomLabelPoint(square(0, 0, 0.4, 0.2))).toEqual([expect.closeTo(0.2, 5), expect.closeTo(0.1, 5)]);
    });

    it("uses the server's thresholds", () => {
        expect([39.9, 40, 60, 60.1].map(humidityLevel)).toEqual(["dry", "normal", "normal", "humid"]);
        expect([15.9, 16, 23, 23.5].map(temperatureLevel)).toEqual(["cool", "normal", "normal", "warm"]);
    });

    it("describes only what is known", () => {
        expect(describeRoom(room(1, lShape))).toBe("");
        expect(
            describeRoom(
                room(1, lShape, {
                    light: "bright",
                    temperature: "normal",
                    temperature_c: 21.5,
                    humidity: "dry",
                    humidity_pct: 37,
                }),
            ),
        ).toBe("Bright, indirect · Normal temperature (21.5 °C) · Dry air (37 %)");
    });

    describe("rooms as hashtags", () => {
        const flat = {
            ...plan(
                [
                    room(1, square(0, 0, 0.5, 1), { name: "Schlafzimmer" }),
                    room(2, square(0.5, 0, 1, 1), { name: "Living room" }),
                ],
                [
                    { plant_id: 10, x: 0.2, y: 0.5 },
                    { plant_id: 11, x: 0.8, y: 0.5 },
                ],
            ),
            id: 1,
            name: "Wohnung",
        };
        const cottage = {
            ...plan([room(3, square(0, 0, 1, 1), { name: "schlafzimmer" })], [{ plant_id: 12, x: 0.5, y: 0.5 }]),
            id: 2,
            name: "Ferienhaus",
        };

        it("treats case, spaces, _ and - alike", () => {
            expect(hashtagKey("Living room")).toBe(hashtagKey("living_room"));
            expect(hashtagKey("#LivingRoom")).toBe(hashtagKey("living-room"));
            expect(hashtagKey("Schlafzimmer")).not.toBe(hashtagKey("Bad"));
        });

        it("joins a room with the tag of its name, and same-named rooms across plans", () => {
            const [bedroom, living] = roomHashtags([flat, cottage], [{ id: 5, name: "schlafzimmer" }]);
            expect(bedroom).toMatchObject({ id: 5, name: "schlafzimmer", tagged: true });
            expect(bedroom.rooms.map((r) => `${r.plan.name}/${r.room.id}`)).toEqual(["Wohnung/1", "Ferienhaus/3"]);
            expect(describeRoomHashtag(bedroom)).toBe("Room Schlafzimmer / schlafzimmer on Wohnung, Ferienhaus");
            // No tag of that name: a hashtag of its own, with an id derived from the room.
            expect(living).toMatchObject({ id: ROOM_HASHTAG_ID_BASE - 2, name: "living_room", tagged: false });
        });

        it("knows which room each placed plant stands in", () => {
            const keys = plantRoomKeys([flat, cottage]);
            expect(keys.get(10)).toBe(hashtagKey("schlafzimmer"));
            expect(keys.get(12)).toBe(hashtagKey("schlafzimmer"));
            expect(keys.get(11)).toBe(hashtagKey("living room"));
        });
    });
});
