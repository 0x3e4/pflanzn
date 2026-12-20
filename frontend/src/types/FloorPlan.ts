export interface FloorPlanPlacement {
    plant_id: number;
    // Fractions (0..1) of the plan image's width / height.
    x: number;
    y: number;
}

export type RoomLight = "sunny" | "bright" | "partial" | "shade";
export type RoomTemperature = "cool" | "normal" | "warm";
export type RoomHumidity = "dry" | "normal" | "humid";
export type RoomVentilation = "rarely" | "sometimes" | "often";
/** [x, y] as fractions (0..1) of the plan image, like placements. */
export type RoomPoint = [number, number];

export interface FloorPlanRoom {
    id: number;
    name: string;
    points: RoomPoint[];
    /** "#rrggbb"; null = picked from the palette by id. */
    color: string | null;
    light: RoomLight | null;
    /** Derived from temperature_c by the server when that is set. */
    temperature: RoomTemperature | null;
    temperature_c: number | null;
    /** Derived from humidity_pct by the server when that is set. */
    humidity: RoomHumidity | null;
    humidity_pct: number | null;
    ventilation: RoomVentilation | null;
}

export type FloorPlanRoomInput = Partial<Omit<FloorPlanRoom, "id">>;

export interface FloorPlan {
    id: number;
    name: string;
    address: string | null;
    image_path: string;
    width: number;
    height: number;
    sort_order: number;
    placements: FloorPlanPlacement[];
    rooms: FloorPlanRoom[];
}

export interface FloorPlanUpdateInput {
    name?: string;
    address?: string | null;
    sort_order?: number;
}

export interface AppSettings {
    floor_plans_enabled: boolean;
    notify_reminders: boolean;
    notify_watering: boolean;
    notify_watering_time: string;
    notify_weather: boolean;
    notify_frost: "spell" | "daily" | "off";
    notify_language: "auto" | "en" | "de";
    // Winter for the watering and fertilizing schedules, months 1-12 (both included).
    winter_start_month: number;
    winter_end_month: number;
}
