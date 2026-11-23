import { describe, expect, it } from "vitest";
import {
    formatTemperature,
    fromCelsius,
    resolveTemperatureUnit,
    temperatureInputValue,
    toCelsius,
    unitForTimeZone,
} from "../services/temperature";
import { describeRoom, temperatureHints } from "../services/floorPlanRooms";
import { FloorPlanRoom } from "../types/FloorPlan";

describe("temperature", () => {
    it("picks °F for US time zones and a few others", () => {
        for (const tz of ["America/New_York", "America/Indiana/Knox", "Pacific/Honolulu", "US/Eastern", "Africa/Monrovia"]) {
            expect(unitForTimeZone(tz)).toBe("fahrenheit");
        }
        for (const tz of ["Europe/Vienna", "America/Toronto", "America/Mexico_City", "Asia/Tokyo", "UTC", "", null]) {
            expect(unitForTimeZone(tz)).toBe("celsius");
        }
    });

    it("a chosen unit wins over the time zone", () => {
        expect(resolveTemperatureUnit("auto", "America/Chicago")).toBe("fahrenheit");
        expect(resolveTemperatureUnit("celsius", "America/Chicago")).toBe("celsius");
        expect(resolveTemperatureUnit("fahrenheit", "Europe/Vienna")).toBe("fahrenheit");
    });

    it("converts both ways without drifting", () => {
        expect(fromCelsius(0, "fahrenheit")).toBe(32);
        expect(fromCelsius(100, "fahrenheit")).toBe(212);
        expect(toCelsius(70.7, "fahrenheit")).toBe(21.5);
        expect(toCelsius(21.5, "celsius")).toBe(21.5);
        expect(toCelsius(Number(temperatureInputValue(21.5, "fahrenheit")), "fahrenheit")).toBe(21.5);
    });

    it("formats for display and input", () => {
        expect(formatTemperature(21.5, "celsius")).toBe("21.5 °C");
        expect(formatTemperature(20, "celsius")).toBe("20 °C");
        expect(formatTemperature(21.5, "fahrenheit")).toBe("70.7 °F");
        expect(formatTemperature(16, "fahrenheit", 0)).toBe("61 °F");
        expect(temperatureInputValue(null, "fahrenheit")).toBe("");
        expect(temperatureInputValue(25, "fahrenheit")).toBe("77");
    });

    it("shows room thresholds and readings in the chosen unit", () => {
        expect(temperatureHints("celsius")).toEqual({ cool: "under 16 °C", normal: "16–23 °C", warm: "over 23 °C" });
        expect(temperatureHints("fahrenheit")).toEqual({ cool: "under 61 °F", normal: "61–73 °F", warm: "over 73 °F" });
        const room = { temperature: "warm", temperature_c: 25 } as FloorPlanRoom;
        expect(describeRoom(room, "fahrenheit")).toBe("Warm temperature (77 °F)");
    });
});
