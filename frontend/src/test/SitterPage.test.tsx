import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SitterPage from "../pages/SitterPage";
import type { SitterView } from "../services/sitter";

const mockView = vi.fn();
const mockWater = vi.fn();
const mockPostpone = vi.fn();

vi.mock("../services/sitter", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/sitter")>()),
    fetchSitterView: (...args: unknown[]) => mockView(...args),
    sitterWater: (...args: unknown[]) => mockWater(...args),
    sitterPostpone: (...args: unknown[]) => mockPostpone(...args),
}));

const plant = (id: number, name: string, days: number) => ({
    id,
    name,
    species: null,
    amount: "plenty" as const,
    interval_days: 3,
    days_until_due: days,
    needs_water: days <= 0,
    postponed: false,
    last_watered: null,
    outdoor: false,
    room: "Kitchen",
    floor_plan: null,
    toxic_to_pets: id === 1,
    has_photo: false,
});

const view = (plants: ReturnType<typeof plant>[]): SitterView => ({
    name: "Bob",
    message: "Watering can under the sink.",
    expires_at: "2026-12-30T23:00:00Z",
    timezone: "Europe/Vienna",
    plants,
});

describe("SitterPage", () => {
    beforeEach(() => vi.clearAllMocks());

    it("greets the sitter, lists due plants first and waters one", async () => {
        mockView.mockResolvedValueOnce(view([plant(1, "Fern", -1), plant(2, "Cactus", 5)]));
        mockView.mockResolvedValueOnce(view([plant(1, "Fern", 3), plant(2, "Cactus", 5)]));
        mockWater.mockResolvedValue(undefined);
        render(<SitterPage token="tok" />);

        expect(await screen.findByRole("heading", { name: /Hi Bob/ })).toBeInTheDocument();
        expect(screen.getByText("Watering can under the sink.")).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Water today (1)" })).toBeInTheDocument();
        expect(screen.getByText("1 day overdue")).toBeInTheDocument();
        expect(screen.getByText("Toxic to pets")).toBeInTheDocument();

        fireEvent.click(screen.getAllByRole("button", { name: /Watered/ })[0]);
        await waitFor(() => expect(mockWater).toHaveBeenCalledWith("tok", [1]));
        expect(await screen.findByText(/Watered, thank you!/)).toBeInTheDocument();
        expect(await screen.findByRole("heading", { name: "Nothing to water today" })).toBeInTheDocument();
    });

    it("explains an expired link", async () => {
        mockView.mockRejectedValue({
            isAxiosError: true,
            response: { status: 410, data: { detail: "This sitter link has expired." } },
        });
        render(<SitterPage token="old" />);
        expect(await screen.findByRole("heading", { name: "This sitter link has expired." })).toBeInTheDocument();
    });
});
