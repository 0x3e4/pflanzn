import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SoilSensorSection } from "../components/SoilSensorSection";
import MoistureChip from "../components/MoistureChip";
import {
    freshMoisture,
    formatWateringDue,
    getWateringStatus,
    wateringBadgeVariant,
} from "../services/wateringSchedule";
import { Plant } from "../types/Plant";

const mockUpdatePlant = vi.fn();
const mockFetchSensors = vi.fn();
const mockFetchReadings = vi.fn();

vi.mock("../services/PlantService", () => ({
    updatePlant: (...args: unknown[]) => mockUpdatePlant(...args),
}));
vi.mock("../services/sensors", () => ({
    fetchSensors: () => mockFetchSensors(),
    fetchSensorReadings: (...args: unknown[]) => mockFetchReadings(...args),
}));

const TZ = "Europe/Vienna";
// 2026-06-20 11:00 in Vienna
const NOW = Date.UTC(2026, 5, 20, 9, 0);
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();

type StatusPlant = Parameters<typeof getWateringStatus>[0];
const sensorPlant = (fields: Record<string, unknown>) =>
    ({
        watering_interval_days: 7,
        last_watered: "2026-06-19T08:00:00Z",
        sensor_id: "sensor.fern",
        moisture_min: 30,
        moisture: null,
        moisture_at: null,
        ...fields,
    }) as unknown as StatusPlant;

describe("sensor-aware watering status", () => {
    it("uses only a reading of the last 24 hours", () => {
        expect(freshMoisture(sensorPlant({ moisture: 40, moisture_at: hoursAgo(3) }), NOW)).toBe(40);
        expect(freshMoisture(sensorPlant({ moisture: 40, moisture_at: hoursAgo(30) }), NOW)).toBeNull();
        expect(freshMoisture(sensorPlant({ sensor_id: null, moisture: 40, moisture_at: hoursAgo(1) }), NOW)).toBeNull();
    });

    it("makes a dry plant due before the interval", () => {
        const status = getWateringStatus(sensorPlant({ moisture: 18, moisture_at: hoursAgo(1) }), TZ, NOW);
        expect(status).toMatchObject({ needsWater: true, daysUntilDue: 0, sensor: "dry", moisture: 18 });
        expect(formatWateringDue(status!)).toBe("Soil is dry");
    });

    it("holds an overdue plant back while the soil is moist", () => {
        const status = getWateringStatus(
            sensorPlant({ last_watered: "2026-06-01T08:00:00Z", moisture: 55, moisture_at: hoursAgo(1) }),
            TZ,
            NOW,
        );
        expect(status).toMatchObject({ needsWater: false, daysUntilDue: 1, sensor: "moist" });
        expect(formatWateringDue(status!)).toBe("Soil still moist");
        expect(wateringBadgeVariant(status!)).toBe("ok");
    });

    it("waits for a new reading after watering", () => {
        const status = getWateringStatus(
            sensorPlant({ last_watered: hoursAgo(1), moisture: 10, moisture_at: hoursAgo(4) }),
            TZ,
            NOW,
        );
        expect(status?.needsWater).toBe(false);
        expect(status?.sensor).toBeUndefined();
    });

    it("schedules a plant with a sensor but no interval", () => {
        expect(getWateringStatus(sensorPlant({ watering_interval_days: null }), TZ, NOW)).toBeNull();
        const dry = getWateringStatus(
            sensorPlant({ watering_interval_days: null, moisture: 12, moisture_at: hoursAgo(2) }),
            TZ,
            NOW,
        );
        expect(dry).toMatchObject({ intervalDays: null, needsWater: true });
    });
});

describe("MoistureChip", () => {
    it("shows a fresh reading and nothing without one", () => {
        const { container, rerender } = render(<MoistureChip status={null} />);
        expect(container).toBeEmptyDOMElement();
        rerender(
            <MoistureChip
                status={{ intervalDays: 7, daysUntilDue: 0, needsWater: true, moisture: 21.6, sensor: "dry" }}
            />,
        );
        expect(screen.getByText("22 %")).toHaveClass("moisture-chip--dry");
    });
});

const plant = (fields: Partial<Plant> = {}) =>
    ({ id: 3, name: "Fern", watering_interval_days: 7, sensor_id: null, moisture_min: null, ...fields }) as Plant;

describe("SoilSensorSection", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFetchReadings.mockResolvedValue([]);
    });

    it("stays hidden while sensors are off", async () => {
        mockFetchSensors.mockResolvedValue({ enabled: false, sensors: [] });
        const { container } = render(<SoilSensorSection plant={plant()} disabled={false} onSaved={vi.fn()} />);
        await waitFor(() => expect(mockFetchSensors).toHaveBeenCalled());
        expect(container).toBeEmptyDOMElement();
    });

    it("links a sensor and takes the saved reading", async () => {
        mockFetchSensors.mockResolvedValue({
            enabled: true,
            sensors: [
                {
                    sensor_id: "sensor.fern",
                    moisture: 41,
                    temperature: 21,
                    conductivity: null,
                    battery: 80,
                    at: hoursAgo(1),
                    plants: [],
                },
            ],
        });
        mockUpdatePlant.mockResolvedValue({ sensor_id: "sensor.fern", moisture: 41, moisture_at: hoursAgo(1) });
        const onSaved = vi.fn();
        render(<SoilSensorSection plant={plant()} disabled={false} onSaved={onSaved} />);
        const select = await screen.findByRole("combobox", { name: /Soil moisture sensor/ });
        expect(screen.getByRole("option", { name: "sensor.fern · 41 %" })).toBeInTheDocument();
        fireEvent.change(select, { target: { value: "sensor.fern" } });
        await waitFor(() =>
            expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ sensor_id: "sensor.fern", moisture: 41 })),
        );
        expect(mockUpdatePlant).toHaveBeenCalledWith(3, { sensor_id: "sensor.fern" });
    });

    it("saves the threshold and shows the reading against it", async () => {
        mockFetchSensors.mockResolvedValue({ enabled: true, sensors: [] });
        mockUpdatePlant.mockResolvedValue({ moisture_min: 35 });
        const onSaved = vi.fn();
        render(
            <SoilSensorSection
                plant={plant({ sensor_id: "sensor.fern", moisture: 28, moisture_at: new Date().toISOString() })}
                disabled={false}
                onSaved={onSaved}
            />,
        );
        expect(await screen.findByText("28 %")).toBeInTheDocument();
        const input = screen.getByRole("spinbutton", { name: /Water when the soil moisture drops below/ });
        fireEvent.change(input, { target: { value: "35" } });
        fireEvent.blur(input);
        await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ moisture_min: 35 })));
        expect(mockFetchReadings).toHaveBeenCalledWith("sensor.fern");
    });
});
