// Temperatures are stored and sent in °C everywhere; only what people see and type is converted.

export type TemperatureUnit = "celsius" | "fahrenheit";
export type TemperatureUnitPreference = "auto" | TemperatureUnit;

/**
 * Time zones of the places that use °F day to day: the United States with its territories and
 * former trust territories (Guam, the Marianas, Palau, the Marshall Islands, Micronesia), the
 * Bahamas, Belize, the Cayman Islands and Liberia. Includes the old aliases (US/…, EST5EDT …).
 */
const FAHRENHEIT_ZONES = new Set([
    "America/New_York",
    "America/Detroit",
    "America/Kentucky/Louisville",
    "America/Kentucky/Monticello",
    "America/Louisville",
    "America/Indiana/Indianapolis",
    "America/Indiana/Vincennes",
    "America/Indiana/Winamac",
    "America/Indiana/Marengo",
    "America/Indiana/Petersburg",
    "America/Indiana/Vevay",
    "America/Indiana/Tell_City",
    "America/Indiana/Knox",
    "America/Indianapolis",
    "America/Fort_Wayne",
    "America/Knox_IN",
    "America/Chicago",
    "America/Menominee",
    "America/North_Dakota/Center",
    "America/North_Dakota/New_Salem",
    "America/North_Dakota/Beulah",
    "America/Denver",
    "America/Shiprock",
    "America/Boise",
    "America/Phoenix",
    "America/Los_Angeles",
    "America/Anchorage",
    "America/Juneau",
    "America/Sitka",
    "America/Metlakatla",
    "America/Yakutat",
    "America/Nome",
    "America/Adak",
    "America/Atka",
    "Navajo",
    "Pacific/Honolulu",
    "Pacific/Johnston",
    "Pacific/Guam",
    "Pacific/Saipan",
    "Pacific/Palau",
    "Pacific/Majuro",
    "Pacific/Kwajalein",
    "Kwajalein",
    "Pacific/Chuuk",
    "Pacific/Truk",
    "Pacific/Yap",
    "Pacific/Pohnpei",
    "Pacific/Ponape",
    "Pacific/Kosrae",
    "America/Nassau",
    "America/Belize",
    "America/Cayman",
    "Africa/Monrovia",
    "EST5EDT",
    "CST6CDT",
    "MST7MDT",
    "PST8PDT",
]);

export const unitForTimeZone = (timeZone: string | undefined | null): TemperatureUnit =>
    timeZone && (FAHRENHEIT_ZONES.has(timeZone) || timeZone.startsWith("US/")) ? "fahrenheit" : "celsius";

export const resolveTemperatureUnit = (
    preference: TemperatureUnitPreference,
    timeZone: string | undefined | null,
): TemperatureUnit => (preference === "auto" ? unitForTimeZone(timeZone) : preference);

export const unitSymbol = (unit: TemperatureUnit): string => (unit === "fahrenheit" ? "°F" : "°C");

/** °C → the unit shown. */
export const fromCelsius = (celsius: number, unit: TemperatureUnit): number =>
    unit === "fahrenheit" ? (celsius * 9) / 5 + 32 : celsius;

/** A value typed in the shown unit → °C, rounded to 0.01 so a round trip doesn't drift. */
export const toCelsius = (value: number, unit: TemperatureUnit): number =>
    Math.round((unit === "fahrenheit" ? ((value - 32) * 5) / 9 : value) * 100) / 100;

const trim = (value: number, decimals: number): string => {
    const fixed = value.toFixed(decimals);
    return decimals > 0 ? fixed.replace(/\.?0+$/, "") : fixed;
};

/** "21.5 °C" / "70.7 °F"; whole numbers lose the ".0". */
export const formatTemperature = (celsius: number, unit: TemperatureUnit, decimals = 1): string =>
    `${trim(fromCelsius(celsius, unit), decimals)} ${unitSymbol(unit)}`;

/** A value in the shown unit for an input field ("" for none). */
export const temperatureInputValue = (celsius: number | null | undefined, unit: TemperatureUnit): string =>
    celsius === null || celsius === undefined ? "" : trim(fromCelsius(celsius, unit), 1);
