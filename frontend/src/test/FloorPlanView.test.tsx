import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DateTime } from "luxon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FloorPlanView from "../components/FloorPlanView";
import { updateUiPreferences } from "../config/uiPreferences";
import { FloorPlan, FloorPlanRoom } from "../types/FloorPlan";
import { Plant } from "../types/Plant";

const mockPlacePlant = vi.fn();
const mockCreateRoom = vi.fn();
const mockUpdateRoom = vi.fn();
vi.mock("../services/FloorPlanService", () => ({
    placePlant: (...args: unknown[]) => mockPlacePlant(...args),
    unplacePlant: vi.fn(),
    createRoom: (...args: unknown[]) => mockCreateRoom(...args),
    updateRoom: (...args: unknown[]) => mockUpdateRoom(...args),
    deleteRoom: vi.fn(),
}));

const TZ = "UTC";
const daysAgo = (days: number) => DateTime.now().setZone(TZ).minus({ days }).toISO();

const plant = (id: number, name: string, extra: Partial<Plant> = {}): Plant =>
    ({ id, name, species: null, images: [], tags: [], is_archived: false, ...extra }) as unknown as Plant;

const thirsty = plant(1, "Fern", { watering_interval_days: 3, last_watered: daysAgo(5) });
const fine = plant(2, "Monstera", { watering_interval_days: 7, last_watered: daysAgo(1) });
const unscheduled = plant(3, "Cactus");
const unplaced = plant(4, "Basil");

const plan: FloorPlan = {
    id: 10,
    name: "EG",
    address: "Hauptstraße 1",
    image_path: "floorplans/abc",
    width: 800,
    height: 400,
    sort_order: 0,
    rooms: [],
    placements: [
        { plant_id: 1, x: 0.25, y: 0.5 },
        { plant_id: 2, x: 0.5, y: 0.5 },
        { plant_id: 3, x: 0.75, y: 0.5 },
    ],
};

const renderView = (props: Partial<React.ComponentProps<typeof FloorPlanView>> = {}) => {
    const onWater = vi.fn().mockResolvedValue(undefined);
    const onPlansChange = vi.fn();
    render(
        <MemoryRouter>
            <FloorPlanView
                plans={[plan]}
                plants={[thirsty, fine, unscheduled, unplaced]}
                allPlants={[thirsty, fine, unscheduled, unplaced]}
                timezone={TZ}
                canEdit
                canManage
                selectedPlanId={10}
                onSelectPlan={vi.fn()}
                onPlansChange={onPlansChange}
                onWater={onWater}
                {...props}
            />
        </MemoryRouter>,
    );
    return { onWater, onPlansChange };
};

describe("FloorPlanView", () => {
    beforeEach(() => vi.clearAllMocks());

    it("colours markers by watering status", () => {
        renderView();
        expect(screen.getByRole("button", { name: /^Fern:/ })).toHaveClass("plan-marker--due");
        expect(screen.getByRole("button", { name: /^Monstera:/ })).toHaveClass("plan-marker--ok");
        expect(screen.getByRole("button", { name: /^Cactus:/ })).toHaveClass("plan-marker--none");
        expect(screen.queryByRole("button", { name: /^Basil:/ })).not.toBeInTheDocument();
    });

    it("waters every due plant on the plan", () => {
        const { onWater } = renderView();
        fireEvent.click(screen.getByRole("button", { name: /Water 1 due/ }));
        expect(onWater).toHaveBeenCalledWith([1]);
    });

    it("hides markers the page filters exclude", () => {
        renderView({ plants: [thirsty] });
        expect(screen.queryByRole("button", { name: /^Monstera:/ })).not.toBeInTheDocument();
    });

    it("opens a bottom sheet with a water action", () => {
        const { onWater } = renderView();
        fireEvent.click(screen.getByRole("button", { name: /^Fern:/ }));
        const sheet = screen.getByRole("dialog", { name: "Fern" });
        expect(sheet).toHaveTextContent(/Overdue/);
        fireEvent.click(screen.getByRole("button", { name: /^Water$/ }));
        expect(onWater).toHaveBeenCalledWith([1]);
    });

    it("read-only viewers get no edit or water controls", () => {
        renderView({ canEdit: false });
        expect(screen.queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Water \d+ due/ })).not.toBeInTheDocument();
    });

    it("places an unplaced plant where the plan is tapped", () => {
        mockPlacePlant.mockResolvedValue({ plant_id: 4, x: 0.5, y: 0.5 });
        const { onPlansChange } = renderView();
        fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
        fireEvent.click(screen.getByRole("option", { name: /Basil/ }));

        const content = document.querySelector(".floor-plan-content") as HTMLElement;
        content.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
        fireEvent.click(content, { clientX: 50, clientY: 25 });

        expect(mockPlacePlant).toHaveBeenCalledWith(10, 4, 0.25, 0.25);
        const updated = onPlansChange.mock.calls[0][0] as FloorPlan[];
        expect(updated[0].placements).toContainEqual({ plant_id: 4, x: 0.25, y: 0.25 });
    });

    describe("on a small screen", () => {
        // jsdom has no ResizeObserver; this one reports a phone-sized plan right away.
        beforeEach(() => {
            vi.stubGlobal(
                "ResizeObserver",
                class {
                    constructor(private callback: ResizeObserverCallback) {}
                    observe() {
                        this.callback(
                            [{ contentRect: { width: 360, height: 180 } } as ResizeObserverEntry],
                            this as unknown as ResizeObserver,
                        );
                    }
                    disconnect() {}
                },
            );
        });
        afterEach(() => vi.unstubAllGlobals());

        const crowded: FloorPlan = {
            ...plan,
            placements: [
                { plant_id: 1, x: 0.5, y: 0.5 },
                { plant_id: 2, x: 0.52, y: 0.5 },
                { plant_id: 3, x: 0.9, y: 0.9 },
            ],
        };

        it("groups overlapping markers, led by the thirsty plant", () => {
            renderView({ plans: [crowded] });
            const group = screen.getByRole("button", { name: /^2 plants, 1 need water: Fern, Monstera\. Zoom in$/ });
            expect(group).toHaveClass("plan-cluster", "plan-marker--due");
            expect(group).toHaveTextContent("2");
            expect(screen.getByRole("button", { name: /^Cactus:/ })).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: /^Fern:/ })).not.toBeInTheDocument();
        });

        it("shows every marker while editing so each can be dragged", () => {
            renderView({ plans: [crowded] });
            fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
            expect(screen.getByRole("button", { name: /^Fern:/ })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: /^Monstera:/ })).toBeInTheDocument();
        });

        it("keeps the plant opened from its page out of any group", () => {
            renderView({ plans: [crowded], focusPlantId: 2 });
            expect(screen.getByRole("button", { name: /^Monstera:/ })).toHaveClass("focused");
            expect(screen.getByRole("button", { name: /^Fern:/ })).toBeInTheDocument();
        });
    });

    describe("rooms", () => {
        const bathroom: FloorPlanRoom = {
            id: 7,
            name: "Bathroom",
            points: [
                [0, 0],
                [0.4, 0],
                [0.4, 1],
                [0, 1],
            ],
            color: null,
            light: "partial",
            temperature: "warm",
            temperature_c: null,
            humidity: "dry",
            humidity_pct: 37,
            ventilation: "often",
        };
        const withRoom: FloorPlan = { ...plan, rooms: [bathroom] };

        const tapPlan = (x: number, y: number) => {
            const content = document.querySelector(".floor-plan-content") as HTMLElement;
            content.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
            fireEvent.click(content, { clientX: x, clientY: y });
        };

        it("draws each room as a tinted polygon with a label", () => {
            renderView({ plans: [withRoom] });
            const polygon = document.querySelector(".plan-rooms polygon") as SVGPolygonElement;
            expect(polygon.getAttribute("points")).toBe("0,0 0.4,0 0.4,1 0,1");
            expect(polygon.style.getPropertyValue("--room-color")).toMatch(/^#/);
            expect(screen.getByRole("button", { name: "Room Bathroom" })).toBeInTheDocument();
        });

        it("tapping a room shows its conditions and the plants in it", () => {
            const { onWater } = renderView({ plans: [withRoom] });
            fireEvent.click(screen.getByRole("button", { name: "Room Bathroom" }));
            const sheet = screen.getByRole("dialog", { name: "Bathroom" });
            expect(sheet).toHaveTextContent("Partial shade · Warm temperature · Dry air (37 %) · Aired often");
            // Only the Fern (x 0.25) is inside; Monstera (0.5) and Cactus (0.75) are not.
            expect(sheet).toHaveTextContent("1 plant · 1 needs water");
            expect(within(sheet).getByRole("link", { name: "Fern" })).toBeInTheDocument();
            fireEvent.click(within(sheet).getByRole("button", { name: /Water 1 due/ }));
            expect(onWater).toHaveBeenCalledWith([1]);
        });

        it("names the room in a plant's sheet", () => {
            renderView({ plans: [withRoom] });
            fireEvent.click(screen.getByRole("button", { name: /^Fern:/ }));
            expect(screen.getByRole("dialog", { name: "Fern" })).toHaveTextContent("Bathroom · Partial shade");
        });

        it("draws a new room corner by corner, then asks for its details", async () => {
            mockCreateRoom.mockResolvedValue({ ...bathroom, id: 8, name: "Kitchen", light: null });
            const { onPlansChange } = renderView();
            fireEvent.click(screen.getByRole("button", { name: "Edit" }));
            fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
            fireEvent.click(screen.getByRole("button", { name: /Draw room/ }));

            const finish = screen.getByRole("button", { name: /Finish room/ });
            tapPlan(10, 10);
            tapPlan(50, 10);
            expect(finish).toBeDisabled();
            tapPlan(50, 50);
            expect(screen.getByRole("button", { name: "Close the room here" })).toBeInTheDocument();
            fireEvent.click(finish);

            const form = screen.getByRole("dialog", { name: "New room" });
            fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Kitchen" } });
            fireEvent.change(within(form).getByLabelText("Measured (%, optional)"), { target: { value: "37" } });
            // The measured value picks the category.
            expect(within(form).getByRole("radio", { name: /^Dry/ })).toBeChecked();
            fireEvent.click(within(form).getByRole("radio", { name: "Often" }));
            fireEvent.click(within(form).getByRole("button", { name: "Add room" }));

            await waitFor(() => expect(mockCreateRoom).toHaveBeenCalled());
            expect(mockCreateRoom).toHaveBeenCalledWith(
                10,
                expect.objectContaining({
                    name: "Kitchen",
                    humidity: "dry",
                    humidity_pct: 37,
                    ventilation: "often",
                    points: [
                        [0.1, 0.1],
                        [0.5, 0.1],
                        [0.5, 0.5],
                    ],
                }),
            );
            await waitFor(() => expect(onPlansChange).toHaveBeenCalled());
            expect((onPlansChange.mock.calls[0][0] as FloorPlan[])[0].rooms.map((r) => r.name)).toEqual(["Kitchen"]);
        });

        it("rejects an impossible humidity before saving", () => {
            renderView({ plans: [withRoom] });
            fireEvent.click(screen.getByRole("button", { name: "Edit" }));
            fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
            fireEvent.click(screen.getByRole("button", { name: "Edit room Bathroom" }));
            const form = screen.getByRole("dialog", { name: "Edit room" });
            const humidity = within(form).getByLabelText("Measured (%, optional)");
            expect(humidity).toHaveValue("37");
            fireEvent.change(humidity, { target: { value: "140" } });
            fireEvent.click(within(form).getByRole("button", { name: "Save room" }));
            expect(humidity).toHaveAttribute("aria-invalid", "true");
            expect(mockUpdateRoom).not.toHaveBeenCalled();
        });

        it("takes and shows room temperatures in °F when chosen", async () => {
            updateUiPreferences({ temperatureUnit: "fahrenheit" });
            try {
                mockUpdateRoom.mockResolvedValue({ ...bathroom, temperature: "warm", temperature_c: 25 });
                renderView({ plans: [{ ...plan, rooms: [{ ...bathroom, temperature: "normal", temperature_c: 21.5 }] }] });
                fireEvent.click(screen.getByRole("button", { name: "Edit" }));
                fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
                fireEvent.click(screen.getByRole("button", { name: "Edit room Bathroom" }));
                const form = screen.getByRole("dialog", { name: "Edit room" });
                const measured = within(form).getByLabelText("Measured (°F, optional)");
                expect(measured).toHaveValue("70.7");
                expect(within(form).getByRole("radio", { name: /^Warm/ })).toHaveAccessibleName("Warm over 73 °F");
                fireEvent.change(measured, { target: { value: "77" } });
                expect(within(form).getByRole("radio", { name: /^Warm/ })).toBeChecked();
                fireEvent.click(within(form).getByRole("button", { name: "Save room" }));
                await waitFor(() => expect(mockUpdateRoom).toHaveBeenCalled());
                expect(mockUpdateRoom.mock.calls[0][2]).toMatchObject({ temperature: "warm", temperature_c: 25 });
            } finally {
                updateUiPreferences({ temperatureUnit: "auto" });
            }
        });

        it("room labels don't catch taps while plants are being placed", () => {
            mockPlacePlant.mockResolvedValue({ plant_id: 4, x: 0.2, y: 0.5 });
            renderView({ plans: [withRoom] });
            fireEvent.click(screen.getByRole("button", { name: "Edit" }));
            expect(screen.queryByRole("button", { name: /Bathroom/ })).not.toBeInTheDocument();
            expect(screen.getByText("Bathroom")).toBeInTheDocument();
        });
    });

    it("shows the empty state without plans", () => {
        renderView({ plans: [] });
        expect(screen.getByText("No floor plans yet.")).toBeInTheDocument();
    });
});
