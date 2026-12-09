/** How much water a plant gets per watering (backend: models.WATERING_AMOUNTS). */
export type WateringAmount = "little" | "moderate" | "plenty";

export const WATERING_AMOUNTS: { value: WateringAmount; label: string; hint: string }[] = [
    { value: "little", label: "A little", hint: "A small sip, the soil stays barely moist (succulents, cacti)" },
    { value: "moderate", label: "Moderate", hint: "Until the top soil is moist" },
    { value: "plenty", label: "Plenty", hint: "Soak it until water runs out of the pot" },
];

export const isWateringAmount = (value: unknown): value is WateringAmount =>
    WATERING_AMOUNTS.some((a) => a.value === value);

/** "a little", "moderate", "plenty": for running text ("Watered a little"). */
export const amountWords = (amount: string | null | undefined): string | null =>
    amount === "little" ? "a little" : amount === "moderate" || amount === "plenty" ? amount : null;

/** "a little water", "moderate water", "plenty of water": next to a plant that is due. */
export const amountPhrase = (amount: string | null | undefined): string | null =>
    amount === "plenty" ? "plenty of water" : amountWords(amount) && `${amountWords(amount)} water`;

export const amountLabel = (amount: string | null | undefined): string | null =>
    WATERING_AMOUNTS.find((a) => a.value === amount)?.label ?? null;

export const amountHint = (amount: string | null | undefined): string | null =>
    WATERING_AMOUNTS.find((a) => a.value === amount)?.hint ?? null;

/**
 * What the weather brought, for tables and the timeline: "4.2 mm", "4.2 mm, 3 cm snow".
 * rainfall_mm is all precipitation in mm of water (melted snow included), snowfall_cm the snow part.
 */
export const formatPrecipitation = (
    rainfallMm: number | null | undefined,
    snowfallCm: number | null | undefined,
): string => {
    if (rainfallMm === null || rainfallMm === undefined) return "-";
    const water = `${rainfallMm.toFixed(1)} mm`;
    return snowfallCm ? `${water}, ${formatSnow(snowfallCm)}` : water;
};

/** "3 cm snow", "0.4 cm snow" */
export const formatSnow = (cm: number): string => `${cm >= 1 ? Math.round(cm) : cm.toFixed(1)} cm snow`;
