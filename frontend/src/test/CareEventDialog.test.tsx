import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CareEventDialog from "../components/CareEventDialog";
import { careEventKind } from "../services/careEvents";
import { LEGACY_ALL_ACTIVITY, withNewActivityTypes } from "../config/uiPreferences";

const mockLog = vi.fn();

vi.mock("../services/careEvents", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/careEvents")>()),
    logCareEvent: (...args: unknown[]) => mockLog(...args),
}));

describe("CareEventDialog", () => {
    beforeEach(() => vi.clearAllMocks());

    it("logs the chosen kind with its note and closes", async () => {
        const event = { id: 3, kind: "pests", note: "thrips", happened_at: "2026-12-20T09:00:00" };
        mockLog.mockResolvedValue(event);
        const onLogged = vi.fn();
        const onClose = vi.fn();
        render(
            <CareEventDialog
                plantId={5}
                plantName="Ficus"
                timezone="Europe/Vienna"
                onClose={onClose}
                onLogged={onLogged}
            />,
        );

        expect(screen.getByRole("radio", { name: /Repotted/ })).toHaveAttribute("aria-checked", "true");
        fireEvent.click(screen.getByRole("radio", { name: /Pests found/ }));
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "  thrips  " } });
        fireEvent.click(screen.getByRole("button", { name: "Log it" }));

        await waitFor(() => expect(onLogged).toHaveBeenCalledWith(event));
        expect(mockLog).toHaveBeenCalledWith(5, expect.objectContaining({ kind: "pests", note: "thrips" }));
        expect(onClose).toHaveBeenCalled();
    });

    it("falls back to 'Care' for an unknown kind", () => {
        expect(careEventKind("mystery").title).toBe("Care");
        expect(careEventKind("repotted").title).toBe("Repotted");
    });

    it("adds care events to a saved choice of every older feed type only", () => {
        expect(withNewActivityTypes([...LEGACY_ALL_ACTIVITY])).toContain("care_event");
        expect(withNewActivityTypes(["note"])).toEqual(["note"]);
    });
});
