import { describe, expect, it } from "vitest";
import {
    formatWateringDue,
    getFertilizingStatus,
    getWateringStatus,
    isWinter,
    wateringBadgeVariant,
    winterLabel,
} from "../services/wateringSchedule";
import { getViewPreferences } from "../config/viewPreferences";

const TZ = "Europe/Vienna";
// 2026-05-04 09:00 in Vienna
const NOW = Date.UTC(2026, 4, 4, 7, 0);

const plant = (watering_interval_days: number | null, last_watered: string | null) =>
    ({ watering_interval_days, last_watered }) as unknown as Parameters<typeof getWateringStatus>[0];

describe("getWateringStatus", () => {
    it("returns null without an interval", () => {
        expect(getWateringStatus(plant(null, "2026-05-01T10:00:00+02:00"), TZ, NOW)).toBeNull();
    });

    it("treats a never-watered plant as due today", () => {
        expect(getWateringStatus(plant(3, null), TZ, NOW)).toMatchObject({
            intervalDays: 3,
            daysUntilDue: 0,
            needsWater: true,
        });
    });

    it("counts calendar days in the configured timezone", () => {
        // Watered late on May 1st local time — still counts as May 1st.
        expect(getWateringStatus(plant(3, "2026-05-01T23:30:00+02:00"), TZ, NOW)?.daysUntilDue).toBe(0);
        expect(getWateringStatus(plant(5, "2026-05-01T08:00:00+02:00"), TZ, NOW)).toMatchObject({
            daysUntilDue: 2,
            needsWater: false,
        });
        expect(getWateringStatus(plant(1, "2026-05-01T08:00:00+02:00"), TZ, NOW)).toMatchObject({
            daysUntilDue: -2,
            needsWater: true,
        });
    });

    it("accepts offset-less local timestamps from optimistic updates", () => {
        expect(getWateringStatus(plant(2, "2026-05-04T08:55:00.000"), TZ, NOW)?.daysUntilDue).toBe(2);
    });

    it("accepts a Date (it read as never watered: 'Water today' right after watering)", () => {
        const justNow = { watering_interval_days: 14, last_watered: new Date(NOW - 60_000) } as unknown as Parameters<
            typeof getWateringStatus
        >[0];
        expect(getWateringStatus(justNow, TZ, NOW)?.daysUntilDue).toBe(14);
    });
});

describe("formatWateringDue", () => {
    it("labels overdue, today, tomorrow and later", () => {
        const s = (daysUntilDue: number) => ({ intervalDays: 3, daysUntilDue, needsWater: daysUntilDue <= 0 });
        expect(formatWateringDue(s(-1))).toBe("Overdue 1 day");
        expect(formatWateringDue(s(-3))).toBe("Overdue 3 days");
        expect(formatWateringDue(s(0))).toBe("Water today");
        expect(formatWateringDue(s(1))).toBe("Due tomorrow");
        expect(formatWateringDue(s(4))).toBe("Due in 4 days");
        expect(wateringBadgeVariant(s(0))).toBe("due");
        expect(wateringBadgeVariant(s(1))).toBe("soon");
        expect(wateringBadgeVariant(s(4))).toBe("ok");
    });
});

describe("view preferences", () => {
    it("defaults to grid view and normalizes unknown values", () => {
        localStorage.setItem(
            "pflanzn_view_preferences",
            JSON.stringify({ plants: { viewMode: "tiles", needsWaterOnly: "yes" }, locations: { viewMode: "list" } }),
        );
        const prefs = getViewPreferences();
        expect(prefs.plants.viewMode).toBe("grid");
        expect(prefs.plants.needsWaterOnly).toBe(false);
        expect(prefs.locations.viewMode).toBe("list");
        localStorage.removeItem("pflanzn_view_preferences");
    });
});

describe("seasons, snooze and fertilizing", () => {
    // API JSON: dates arrive as strings.
    const asPlant = (p: object) => p as unknown as Parameters<typeof getWateringStatus>[0];
    const asFertPlant = (p: object) => p as unknown as Parameters<typeof getFertilizingStatus>[0];
    const tz = "Europe/Vienna";
    const winterNoon = Date.parse("2026-12-10T12:00:00Z");
    const summerNoon = Date.parse("2026-06-10T12:00:00Z");

    it("knows winter across the new year", () => {
        expect(isWinter(12, [11, 2])).toBe(true);
        expect(isWinter(1, [11, 2])).toBe(true);
        expect(isWinter(3, [11, 2])).toBe(false);
        expect(isWinter(7, [6, 8])).toBe(true);
        expect(winterLabel([11, 2])).toBe("Nov–Feb");
    });

    it("uses the winter interval in winter only", () => {
        const p = {
            watering_interval_days: 7,
            winter_watering_interval_days: 14,
            last_watered: "2026-12-01T10:00:00Z",
        };
        expect(getWateringStatus(asPlant(p), tz, winterNoon)).toMatchObject({
            intervalDays: 14,
            daysUntilDue: 5,
            winter: true,
        });
        const summer = { ...p, last_watered: "2026-06-01T10:00:00Z" };
        expect(getWateringStatus(asPlant(summer), tz, summerNoon)).toMatchObject({ intervalDays: 7, needsWater: true });
    });

    it("postpones a due plant while snoozed", () => {
        const p = {
            watering_interval_days: 3,
            last_watered: "2026-06-01T10:00:00Z",
            watering_snoozed_until: "2026-06-11",
        };
        expect(getWateringStatus(asPlant(p), tz, summerNoon)).toMatchObject({
            daysUntilDue: 1,
            needsWater: false,
            snoozed: true,
        });
        const expired = { ...p, watering_snoozed_until: "2026-06-10" };
        expect(getWateringStatus(asPlant(expired), tz, summerNoon)).toMatchObject({ needsWater: true, snoozed: false });
    });

    it("pauses fertilizing in winter unless asked not to", () => {
        const p = { fertilizing_interval_days: 14, last_fertilized: "2026-11-01T10:00:00Z" };
        expect(getFertilizingStatus(asFertPlant(p), tz, winterNoon)).toMatchObject({
            pausedForWinter: true,
            needsFertilizer: false,
        });
        expect(getFertilizingStatus(asFertPlant({ ...p, fertilize_in_winter: true }), tz, winterNoon)).toMatchObject({
            needsFertilizer: true,
            daysUntilDue: -25,
        });
        expect(
            getFertilizingStatus(asFertPlant({ fertilizing_interval_days: 30, last_fertilized: null }), tz, summerNoon),
        ).toMatchObject({
            needsFertilizer: true,
        });
        expect(getFertilizingStatus(asFertPlant({ last_fertilized: null }), tz, summerNoon)).toBeNull();
    });
});
