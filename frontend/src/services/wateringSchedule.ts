import { DateTime } from "luxon";
import { Plant } from "../types/Plant";
import { relativeDay } from "./dates";
import { getConfig } from "./config";

export interface WateringStatus {
    /** null for a plant watered by its sensor alone */
    intervalDays: number | null;
    // Calendar days until the next watering is due in the configured timezone.
    // 0 = due today, negative = overdue by that many days.
    daysUntilDue: number;
    needsWater: boolean;
    /** The winter interval applies (or would, if the plant had one). */
    winter?: boolean;
    /** "Soil still moist": postponed to a later day. */
    snoozed?: boolean;
    /** Soil moisture in % from a reading of the last 24 hours */
    moisture?: number;
    /** The reading decided: drier than the plant's threshold ("dry") or not ("moist"). */
    sensor?: "dry" | "moist";
}

/** A reading older than this no longer counts (care_schedule.MOISTURE_MAX_AGE). */
const MOISTURE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type SensorPlant = Partial<Pick<Plant, "sensor_id" | "moisture_min" | "moisture" | "moisture_at">>;

/** The plant's soil moisture in %, if its sensor reported in the last 24 hours (care_schedule.fresh_moisture). */
export const freshMoisture = (plant: SensorPlant, nowMillis: number = Date.now()): number | null => {
    if (!plant.sensor_id || plant.moisture == null || !plant.moisture_at) return null;
    const at = DateTime.fromISO(plant.moisture_at, { zone: "utc" });
    if (!at.isValid || nowMillis - at.toMillis() > MOISTURE_MAX_AGE_MS) return null;
    return plant.moisture;
};

// Mirrors `_watering_due` in backend/app/services/mcp_tools.py: plants without an
// interval are never due, a plant with an interval that was never watered is due today.
// The API sends ISO strings; tolerate a Date too (String(date) isn't ISO and read as "never watered").
const toDateTime = (value: Date | string, timezone: string) =>
    value instanceof Date
        ? DateTime.fromJSDate(value).setZone(timezone)
        : DateTime.fromISO(String(value), { zone: timezone });

/** Winter (care_schedule.is_winter): between the first and last month, both included, across the new year. */
export const isWinter = (month: number, [start, end]: [number, number] = getConfig().winterMonths): boolean =>
    start <= end ? month >= start && month <= end : month >= start || month <= end;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov–Feb" */
export const winterLabel = ([start, end]: [number, number] = getConfig().winterMonths): string =>
    `${MONTHS[start - 1]}–${MONTHS[end - 1]}`;

type SchedulePlant = Pick<Plant, "watering_interval_days" | "last_watered"> &
    Partial<Pick<Plant, "winter_watering_interval_days" | "watering_snoozed_until">> &
    SensorPlant;

/** The interval that applies now: the winter one in winter, when the plant has one. */
export const currentWateringInterval = (plant: SchedulePlant, winter: boolean): number | null =>
    (winter && plant.winter_watering_interval_days) || plant.watering_interval_days || null;

export const getWateringStatus = (
    plant: SchedulePlant,
    timezone: string,
    nowMillis: number = Date.now(),
): WateringStatus | null => {
    const now = DateTime.fromMillis(nowMillis, { zone: timezone });
    const today = now.startOf("day");
    const winter = isWinter(now.month);
    const intervalDays = currentWateringInterval(plant, winter);
    const moisture = freshMoisture(plant, nowMillis);
    const threshold = plant.moisture_min ?? null;
    // Mirrors care_schedule.plant_watering_due: a fresh reading beats the calendar, but a dry one
    // taken before the last watering waits for the next reading.
    const watered = plant.last_watered ? toDateTime(plant.last_watered, timezone) : null;
    let sensor: WateringStatus["sensor"];
    if (moisture !== null && threshold !== null) {
        const readAt = DateTime.fromISO(plant.moisture_at as string, { zone: "utc" });
        const wateredSince = watered?.isValid && watered.toMillis() > readAt.toMillis();
        sensor = moisture < threshold ? (wateredSince ? undefined : "dry") : "moist";
    }
    if (!intervalDays && !sensor) return null;

    let daysUntilDue = 0;
    const wateredOn = watered?.isValid ? watered.startOf("day") : null;
    if (intervalDays && wateredOn) {
        daysUntilDue = intervalDays - Math.round(today.diff(wateredOn, "days").days);
    }
    if (sensor === "dry") daysUntilDue = Math.min(intervalDays ? daysUntilDue : 0, 0);
    if (sensor === "moist") daysUntilDue = Math.max(intervalDays ? daysUntilDue : 1, 1);
    // "Soil still moist": not due before that day.
    let snoozed = false;
    if (plant.watering_snoozed_until) {
        const until = DateTime.fromISO(plant.watering_snoozed_until, { zone: timezone }).startOf("day");
        if (until.isValid && until > today) {
            snoozed = true;
            daysUntilDue = Math.max(daysUntilDue, Math.round(until.diff(today, "days").days));
        }
    }
    return {
        intervalDays: intervalDays || null,
        daysUntilDue,
        needsWater: daysUntilDue <= 0,
        winter,
        snoozed,
        ...(moisture !== null ? { moisture } : {}),
        ...(sensor ? { sensor } : {}),
    };
};

export interface FertilizingStatus {
    intervalDays: number;
    /** null while paused for the winter */
    daysUntilDue: number | null;
    needsFertilizer: boolean;
    pausedForWinter: boolean;
}

/** Mirrors care_schedule.plant_fertilizing_due: paused in winter unless fertilize_in_winter. */
export const getFertilizingStatus = (
    plant: Pick<Plant, "last_fertilized"> & Partial<Pick<Plant, "fertilizing_interval_days" | "fertilize_in_winter">>,
    timezone: string,
    nowMillis: number = Date.now(),
): FertilizingStatus | null => {
    const intervalDays = plant.fertilizing_interval_days;
    if (!intervalDays) return null;
    const now = DateTime.fromMillis(nowMillis, { zone: timezone });
    if (isWinter(now.month) && !plant.fertilize_in_winter) {
        return { intervalDays, daysUntilDue: null, needsFertilizer: false, pausedForWinter: true };
    }
    const fertilizedOn = plant.last_fertilized ? toDateTime(plant.last_fertilized, timezone).startOf("day") : null;
    const daysUntilDue = fertilizedOn?.isValid
        ? intervalDays - Math.round(now.startOf("day").diff(fertilizedOn, "days").days)
        : 0;
    return { intervalDays, daysUntilDue, needsFertilizer: daysUntilDue <= 0, pausedForWinter: false };
};

export const formatFertilizingDue = (status: FertilizingStatus): string => {
    if (status.pausedForWinter || status.daysUntilDue === null) return "Fertilizer paused for winter";
    if (status.daysUntilDue < 0) {
        const days = -status.daysUntilDue;
        return `Fertilizer ${days} day${days === 1 ? "" : "s"} overdue`;
    }
    if (status.daysUntilDue === 0) return "Fertilize today";
    if (status.daysUntilDue === 1) return "Fertilize tomorrow";
    return `Fertilize in ${status.daysUntilDue} days`;
};

export const formatWateringDue = (status: WateringStatus): string => {
    if (status.sensor === "dry" && !status.snoozed) return "Soil is dry";
    if (status.sensor === "moist" && !status.snoozed && status.daysUntilDue === 1) return "Soil still moist";
    if (status.daysUntilDue < 0) {
        const days = -status.daysUntilDue;
        return `Overdue ${days} day${days === 1 ? "" : "s"}`;
    }
    if (status.daysUntilDue === 0) return "Water today";
    if (status.daysUntilDue === 1) return "Due tomorrow";
    return `Due in ${status.daysUntilDue} days`;
};

export const wateringBadgeVariant = (status: WateringStatus): "due" | "soon" | "ok" =>
    status.needsWater ? "due" : status.daysUntilDue === 1 && status.sensor !== "moist" ? "soon" : "ok";

export const formatLastWateredShort = (lastWatered: Plant["last_watered"] | null, timezone: string): string => {
    if (!lastWatered) return "Never watered";
    const watered = toDateTime(lastWatered, timezone);
    if (!watered.isValid) return "Never watered";
    return relativeDay(watered);
};
