import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { DateTime } from "luxon";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBatteryQuarter, faDroplet, faTemperatureHalf } from "@fortawesome/free-solid-svg-icons";
import { Plant } from "../types/Plant";
import { updatePlant } from "../services/PlantService";
import { fetchSensorReadings, fetchSensors, SensorList, SensorReading } from "../services/sensors";
import { freshMoisture } from "../services/wateringSchedule";
import "../styles/soilSensor.css";

interface Props {
    plant: Plant;
    disabled: boolean;
    onSaved: (changes: Partial<Plant>) => void;
}

const SENSOR_FIELDS = ["sensor_id", "moisture_min", "moisture", "moisture_at"] as const;

const agoLabel = (iso: string): string => {
    const at = DateTime.fromISO(iso, { zone: "utc" });
    return at.isValid ? (at.setLocale("en").toRelative() ?? "") : "";
};

/** 7 days of moisture as a small line, the threshold dashed. */
export const MoistureSparkline = ({
    readings,
    threshold,
}: {
    readings: SensorReading[];
    threshold?: number | null;
}) => {
    const points = readings
        .filter((r) => r.moisture !== null)
        .map((r) => ({ t: DateTime.fromISO(r.at).toMillis(), v: r.moisture as number }));
    if (points.length < 2) return null;
    const W = 300;
    const H = 56;
    const first = points[0].t;
    const span = Math.max(points[points.length - 1].t - first, 1);
    const x = (t: number) => ((t - first) / span) * W;
    const y = (v: number) => H - (Math.min(Math.max(v, 0), 100) / 100) * H;
    const line = points.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
    const low = Math.min(...points.map((p) => p.v));
    const high = Math.max(...points.map((p) => p.v));
    return (
        <figure className="soil-sparkline">
            <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={`Soil moisture over the last days: between ${Math.round(low)} % and ${Math.round(high)} %`}
            >
                <polygon className="soil-sparkline-area" points={`0,${H} ${line} ${W},${H}`} />
                {threshold ? (
                    <line className="soil-sparkline-threshold" x1={0} x2={W} y1={y(threshold)} y2={y(threshold)} />
                ) : null}
                <polyline className="soil-sparkline-line" points={line} vectorEffect="non-scaling-stroke" />
            </svg>
            <figcaption>
                <span>{DateTime.fromMillis(first).setLocale("en").toRelative()}</span>
                <span>
                    {Math.round(low)}–{Math.round(high)} %
                </span>
                <span>now</span>
            </figcaption>
        </figure>
    );
};

/** Soil moisture sensor of a plant: which one, the threshold, the latest reading and its last week. */
export const SoilSensorSection = ({ plant, disabled, onSaved }: Props) => {
    const [list, setList] = useState<SensorList | null>(null);
    const [readings, setReadings] = useState<SensorReading[]>([]);
    const [thresholdDraft, setThresholdDraft] = useState(plant.moisture_min ? String(plant.moisture_min) : "");
    const [syncedThreshold, setSyncedThreshold] = useState(plant.moisture_min);
    if (syncedThreshold !== plant.moisture_min) {
        setSyncedThreshold(plant.moisture_min);
        setThresholdDraft(plant.moisture_min ? String(plant.moisture_min) : "");
    }

    useEffect(() => {
        let cancelled = false;
        fetchSensors()
            .then((result) => !cancelled && setList(result))
            .catch(() => !cancelled && setList({ enabled: false, sensors: [] }));
        return () => {
            cancelled = true;
        };
    }, [plant.id]);

    const sensorId = plant.sensor_id ?? null;
    useEffect(() => {
        if (!sensorId) return;
        let cancelled = false;
        fetchSensorReadings(sensorId)
            .then((result) => !cancelled && setReadings(result))
            .catch(() => !cancelled && setReadings([]));
        return () => {
            cancelled = true;
        };
    }, [sensorId, plant.moisture_at]);

    if (!list || (!list.enabled && !sensorId)) return null;

    const save = async (changes: Partial<Plant>, message: string) => {
        try {
            const saved: Plant = await updatePlant(plant.id, changes);
            const merged: Partial<Plant> = { ...changes };
            for (const field of SENSOR_FIELDS) {
                if (saved && field in saved) (merged as Record<string, unknown>)[field] = saved[field];
            }
            onSaved(merged);
            toast.success(message);
        } catch (err) {
            toast.error((err as Error).message);
            setThresholdDraft(plant.moisture_min ? String(plant.moisture_min) : "");
        }
    };

    const commitThreshold = () => {
        const trimmed = thresholdDraft.trim();
        const value = trimmed === "" ? null : Number(trimmed);
        if (value !== null && (!Number.isInteger(value) || value < 1 || value > 99)) {
            toast.error("Enter a whole percentage between 1 and 99.");
            setThresholdDraft(plant.moisture_min ? String(plant.moisture_min) : "");
            return;
        }
        if (value === (plant.moisture_min ?? null)) return;
        void save({ moisture_min: value }, value ? `Water below ${value} %` : "No moisture threshold");
    };

    const known = list.sensors;
    const current = known.find((s) => s.sensor_id === sensorId);
    const moisture = freshMoisture(plant);
    const threshold = plant.moisture_min ?? null;
    const dry = moisture !== null && threshold !== null && moisture < threshold;
    const visibleReadings = sensorId ? readings : [];

    return (
        <div className="plant-outdoor-section soil-sensor">
            <h4>Soil sensor</h4>
            <label className="plant-interval-row soil-sensor-pick">
                <span>Sensor</span>
                <select
                    value={sensorId ?? ""}
                    disabled={disabled}
                    aria-label="Soil moisture sensor in this pot"
                    onChange={(e) => {
                        const next = e.target.value || null;
                        void save({ sensor_id: next }, next ? `Sensor ${next} linked` : "Sensor removed");
                    }}
                >
                    <option value="">None</option>
                    {sensorId && !current ? <option value={sensorId}>{sensorId}</option> : null}
                    {known.map((s) => {
                        const others = s.plants.filter((p) => p.id !== plant.id).map((p) => p.name);
                        return (
                            <option key={s.sensor_id} value={s.sensor_id}>
                                {s.sensor_id}
                                {s.moisture !== null ? ` · ${Math.round(s.moisture)} %` : ""}
                                {others.length ? ` · also ${others.join(", ")}` : ""}
                            </option>
                        );
                    })}
                </select>
            </label>

            {!sensorId && (
                <small className="plant-interval-hint">
                    {known.length
                        ? "Pick the sensor in this pot: its readings then decide when the plant needs water."
                        : "No sensor has reported yet. Send readings from Home Assistant or a script (see the docs, “Soil sensors”)."}
                </small>
            )}

            {sensorId && (
                <>
                    <label className="plant-interval-row">
                        <span>Water below</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={99}
                            placeholder="–"
                            value={thresholdDraft}
                            onChange={(e) => setThresholdDraft(e.target.value)}
                            onBlur={commitThreshold}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                            }}
                            disabled={disabled}
                            aria-label="Water when the soil moisture drops below this percentage"
                        />
                        <span>%</span>
                    </label>

                    <div className={`soil-reading${dry ? " soil-reading--dry" : ""}`}>
                        {moisture !== null ? (
                            <>
                                <div className="soil-reading-value">
                                    <FontAwesomeIcon icon={faDroplet} aria-hidden="true" />
                                    <strong>{Math.round(moisture)} %</strong>
                                    <span>{dry ? "dry, water now" : threshold ? "moist enough" : "soil moisture"}</span>
                                </div>
                                <div
                                    className="soil-meter"
                                    role="meter"
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={Math.round(moisture)}
                                    aria-label="Soil moisture"
                                >
                                    <span
                                        className="soil-meter-fill"
                                        style={{ width: `${Math.min(moisture, 100)}%` }}
                                    />
                                    {threshold ? (
                                        <span className="soil-meter-mark" style={{ left: `${threshold}%` }} />
                                    ) : null}
                                </div>
                            </>
                        ) : (
                            <div className="soil-reading-value soil-reading-value--stale">
                                <span>
                                    {plant.moisture_at
                                        ? `Last reading ${agoLabel(plant.moisture_at)}: too old to count, the interval decides.`
                                        : "Waiting for the first reading."}
                                </span>
                            </div>
                        )}
                        {current && (
                            <div className="soil-reading-meta">
                                <span>{agoLabel(current.at)}</span>
                                {current.temperature !== null && (
                                    <span>
                                        <FontAwesomeIcon icon={faTemperatureHalf} aria-hidden="true" />{" "}
                                        {current.temperature.toFixed(1)} °C
                                    </span>
                                )}
                                {current.battery !== null && current.battery < 20 && (
                                    <span className="soil-reading-battery">
                                        <FontAwesomeIcon icon={faBatteryQuarter} aria-hidden="true" /> battery{" "}
                                        {Math.round(current.battery)} %
                                    </span>
                                )}
                            </div>
                        )}
                        <MoistureSparkline readings={visibleReadings} threshold={threshold} />
                    </div>

                    {!threshold && (
                        <small className="plant-interval-hint">
                            Set a threshold and the sensor decides: below it the plant is due, above it the interval
                            waits.
                        </small>
                    )}
                </>
            )}
        </div>
    );
};

export default SoilSensorSection;
