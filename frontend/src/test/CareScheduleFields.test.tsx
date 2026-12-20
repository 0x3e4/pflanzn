import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    FertilizingSchedule,
    ToxicityBadges,
    ToxicitySection,
    WinterIntervalRow,
} from "../components/CareScheduleFields";
import WinterMonthsSetting from "../components/WinterMonthsSetting";
import { ConfigProvider } from "../context/ConfigContext";
import { Plant } from "../types/Plant";

const mockUpdatePlant = vi.fn();
const mockUpdateSettings = vi.fn();

vi.mock("../services/PlantService", () => ({
    updatePlant: (...args: unknown[]) => mockUpdatePlant(...args),
}));
vi.mock("../services/FloorPlanService", () => ({
    updateAppSettings: (...args: unknown[]) => mockUpdateSettings(...args),
}));

const plant = (fields: Partial<Plant> = {}) =>
    ({
        id: 7,
        name: "Monstera",
        watering_interval_days: 7,
        last_fertilized: null,
        ...fields,
    }) as unknown as Plant;

const withConfig = (node: React.ReactNode) => render(<ConfigProvider>{node}</ConfigProvider>);

describe("care schedule fields", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.__APP_CONFIG__ = undefined;
        mockUpdatePlant.mockResolvedValue({});
    });

    it("saves the winter interval on blur", async () => {
        const onSaved = vi.fn();
        withConfig(<WinterIntervalRow plant={plant()} disabled={false} onSaved={onSaved} />);
        const input = screen.getByRole("spinbutton", { name: /Watering interval in winter \(Nov–Feb\)/ });
        fireEvent.change(input, { target: { value: "14" } });
        fireEvent.blur(input);
        await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ winter_watering_interval_days: 14 }));
        expect(mockUpdatePlant).toHaveBeenCalledWith(7, { winter_watering_interval_days: 14 });
    });

    it("rejects an interval out of range without saving", () => {
        withConfig(<WinterIntervalRow plant={plant()} disabled={false} onSaved={vi.fn()} />);
        const input = screen.getByRole("spinbutton");
        fireEvent.change(input, { target: { value: "400" } });
        fireEvent.blur(input);
        expect(mockUpdatePlant).not.toHaveBeenCalled();
        expect(input).toHaveValue(null);
    });

    it("offers the winter checkbox once a fertilizing interval is set", async () => {
        const onSaved = vi.fn();
        const { rerender } = withConfig(<FertilizingSchedule plant={plant()} disabled={false} onSaved={onSaved} />);
        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

        rerender(
            <ConfigProvider>
                <FertilizingSchedule
                    plant={plant({ fertilizing_interval_days: 14 })}
                    disabled={false}
                    onSaved={onSaved}
                />
            </ConfigProvider>,
        );
        fireEvent.click(screen.getByRole("checkbox", { name: /Also in winter/ }));
        await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ fertilize_in_winter: true }));
    });

    it("maps the toxicity choice to true, false or null", async () => {
        const onSaved = vi.fn();
        withConfig(<ToxicitySection plant={plant({ toxic_to_pets: true })} disabled={false} onSaved={onSaved} />);
        expect(screen.getByRole("combobox", { name: "Toxic to pets" })).toHaveValue("toxic");
        fireEvent.change(screen.getByRole("combobox", { name: "Toxic to people" }), { target: { value: "safe" } });
        await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ toxic_to_people: false }));
        fireEvent.change(screen.getByRole("combobox", { name: "Toxic to pets" }), { target: { value: "unknown" } });
        await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ toxic_to_pets: null }));
    });

    it("shows a toxicity badge only when known to be toxic", () => {
        const { rerender, container } = render(
            <ToxicityBadges plant={{ toxic_to_pets: false, toxic_to_people: null }} />,
        );
        expect(container).toBeEmptyDOMElement();
        rerender(<ToxicityBadges plant={{ toxic_to_pets: true, toxic_to_people: true }} />);
        expect(screen.getByText("Toxic to pets and people")).toBeInTheDocument();
    });

    it("saves the winter months and updates the config", async () => {
        mockUpdateSettings.mockResolvedValue({ winter_start_month: 6, winter_end_month: 2 });
        withConfig(<WinterMonthsSetting />);
        fireEvent.change(screen.getByRole("combobox", { name: /Winter from month/ }), { target: { value: "6" } });
        await waitFor(() =>
            expect(mockUpdateSettings).toHaveBeenCalledWith({ winter_start_month: 6, winter_end_month: 2 }),
        );
        await waitFor(() => expect(window.__APP_CONFIG__?.winterMonths).toEqual([6, 2]));
    });
});
