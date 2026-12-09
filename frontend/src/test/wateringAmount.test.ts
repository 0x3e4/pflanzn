import { describe, expect, it } from "vitest";
import {
    amountHint,
    amountLabel,
    amountPhrase,
    amountWords,
    formatPrecipitation,
    formatSnow,
    isWateringAmount,
} from "../services/wateringAmount";

describe("watering amounts", () => {
    it("knows the three amounts and nothing else", () => {
        expect(["little", "moderate", "plenty"].every(isWateringAmount)).toBe(true);
        expect(isWateringAmount("lots")).toBe(false);
        expect(isWateringAmount(null)).toBe(false);
    });

    it("names them for labels and running text", () => {
        expect(amountLabel("little")).toBe("A little");
        expect(amountWords("little")).toBe("a little");
        expect(amountWords("plenty")).toBe("plenty");
        expect(amountWords(null)).toBeNull();
        expect(amountLabel("lots")).toBeNull();
        expect(amountHint("plenty")).toMatch(/runs out of the pot/);
        expect(amountPhrase("plenty")).toBe("plenty of water");
        expect(amountPhrase("little")).toBe("a little water");
        expect(amountPhrase(null)).toBeNull();
    });
});

describe("precipitation", () => {
    it("shows the water, and the snow when there was some", () => {
        expect(formatPrecipitation(4.25, null)).toBe("4.3 mm");
        expect(formatPrecipitation(4, 2.8)).toBe("4.0 mm, 3 cm snow");
        expect(formatPrecipitation(0.6, 0.4)).toBe("0.6 mm, 0.4 cm snow");
        expect(formatPrecipitation(null, null)).toBe("-");
        expect(formatSnow(12.4)).toBe("12 cm snow");
    });
});
