import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useConfig } from "../context/ConfigContext";
import { faChevronLeft, faChevronRight, faLocationCrosshairs, faPlus, faRotate, faTrash } from "@fortawesome/free-solid-svg-icons";
import {
    fetchWeatherConfigs,
    saveWeatherConfig,
    updateWeatherConfig,
    deleteWeatherConfig,
    fetchCurrentWeather,
    fetchWeatherLogs,
    fetchAutoWaterings,
    triggerWeatherCheck,
    WeatherConfig,
    WeatherCurrent,
    WeatherLog,
    AutoWatering,
} from "../services/WeatherService";
import "../styles/weatherPanel.css";
import { useTemperatureUnit } from "../hooks/useUiPreferences";
import { formatTemperature } from "../services/temperature";
import { formatPrecipitation, formatSnow } from "../services/wateringAmount";

// The server's warning thresholds (notifications.FROST_C / HEAT_C), in °C
const FROST_C = 0;
const HEAT_C = 30;

export default function WeatherPanel() {
    const { locale, tz: timezone } = useConfig();
    const temperatureUnit = useTemperatureUnit();

    /** "−3 °C – 4 °C · frost": the 24-hour range, with the warning the server sends for it. */
    const forecastText = (log: WeatherLog): string => {
        if (log.forecast_min_c === null || log.forecast_max_c === null) return "-";
        const range = `${formatTemperature(log.forecast_min_c, temperatureUnit)} – ${formatTemperature(log.forecast_max_c, temperatureUnit)}`;
        const warnings = [
            log.forecast_min_c <= FROST_C ? "frost" : null,
            log.forecast_max_c >= HEAT_C ? "heat" : null,
        ].filter(Boolean);
        return warnings.length ? `${range} · ${warnings.join(", ")}` : range;
    };
    const [configs, setConfigs] = useState<WeatherConfig[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [checking, setChecking] = useState(false);
    const [gpsLoading, setGpsLoading] = useState(false);
    const [logs, setLogs] = useState<WeatherLog[]>([]);
    const [logPage, setLogPage] = useState(0);
    const [logTotal, setLogTotal] = useState(0);
    const [waterings, setWaterings] = useState<AutoWatering[]>([]);
    const [wateringPage, setWateringPage] = useState(0);
    const [wateringTotal, setWateringTotal] = useState(0);
    const [weatherPreviews, setWeatherPreviews] = useState<Record<number, WeatherCurrent>>({});

    // New location form
    const [showAddForm, setShowAddForm] = useState(false);
    const [cityName, setCityName] = useState("");
    const [latitude, setLatitude] = useState("");
    const [longitude, setLongitude] = useState("");

    useEffect(() => {
        loadAll();
    }, []);

    const loadAll = async () => {
        try {
            const data = await fetchWeatherConfigs();
            setConfigs(data);

            // Load weather for each config
            const previews: Record<number, WeatherCurrent> = {};
            for (const c of data) {
                if (c.enabled) {
                    try {
                        previews[c.id] = await fetchCurrentWeather(c.id);
                    } catch {
                        /* skip */
                    }
                }
            }
            setWeatherPreviews(previews);

            try {
                const logData = await fetchWeatherLogs(10, 0);
                setLogs(logData.items);
                setLogTotal(logData.total);
                setLogPage(0);
            } catch {
                /* no logs */
            }

            try {
                const wateringData = await fetchAutoWaterings(10, 0);
                setWaterings(wateringData.items);
                setWateringTotal(wateringData.total);
                setWateringPage(0);
            } catch {
                /* no waterings */
            }
        } catch {
            /* no configs */
        } finally {
            setLoading(false);
        }
    };

    const handleAdd = async () => {
        const lat = Number(latitude);
        const lng = Number(longitude);
        if (Number.isNaN(lat) || Number.isNaN(lng)) {
            toast.error("Latitude and longitude must be valid numbers.");
            return;
        }

        setSaving(true);
        try {
            const created = await saveWeatherConfig({
                city_name: cityName.trim() || null,
                latitude: lat,
                longitude: lng,
                enabled: true,
            });
            setConfigs((prev) => [...prev, created]);
            setCityName("");
            setLatitude("");
            setLongitude("");
            setShowAddForm(false);
            toast.success("Location added.");

            // Load weather preview
            try {
                const weather = await fetchCurrentWeather(created.id);
                setWeatherPreviews((prev) => ({ ...prev, [created.id]: weather }));
            } catch {
                /* skip */
            }
        } catch {
            toast.error("Failed to save weather configuration.");
        } finally {
            setSaving(false);
        }
    };

    const handleToggle = async (config: WeatherConfig) => {
        try {
            const updated = await updateWeatherConfig(config.id, { enabled: !config.enabled });
            setConfigs((prev) => prev.map((c) => (c.id === config.id ? updated : c)));
        } catch {
            toast.error("Failed to update configuration.");
        }
    };

    const handleSetDefault = async (config: WeatherConfig) => {
        if (config.is_default) return;
        try {
            await updateWeatherConfig(config.id, { is_default: true });
            // Re-fetch all configs so other rows reflect their cleared is_default flag.
            const fresh = await fetchWeatherConfigs();
            setConfigs(fresh);
            toast.success(`${config.city_name || `Location ${config.id}`} is now the default zone.`);
        } catch {
            toast.error("Failed to set default location.");
        }
    };

    const handleDelete = async (configId: number) => {
        try {
            await deleteWeatherConfig(configId);
            setConfigs((prev) => prev.filter((c) => c.id !== configId));
            setWeatherPreviews((prev) => {
                const next = { ...prev };
                delete next[configId];
                return next;
            });
            toast.success("Location removed.");
        } catch {
            toast.error("Failed to delete configuration.");
        }
    };

    const handleCheck = async () => {
        setChecking(true);
        try {
            const result = await triggerWeatherCheck();
            toast.success(result.message);
            const [logData, wateringData] = await Promise.all([
                fetchWeatherLogs(10, 0),
                fetchAutoWaterings(10, 0),
            ]);
            setLogs(logData.items);
            setLogTotal(logData.total);
            setLogPage(0);
            setWaterings(wateringData.items);
            setWateringTotal(wateringData.total);
            setWateringPage(0);
        } catch {
            toast.error("Weather check failed.");
        } finally {
            setChecking(false);
        }
    };

    const fillFromGps = () => {
        if (!navigator.geolocation) {
            toast.error("Geolocation is not supported by your browser.");
            return;
        }
        setGpsLoading(true);
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setLatitude(pos.coords.latitude.toFixed(6));
                setLongitude(pos.coords.longitude.toFixed(6));
                setGpsLoading(false);
                toast.success("Location detected.");
            },
            (err) => {
                toast.error("Could not get location: " + err.message);
                setGpsLoading(false);
            },
        );
    };

    const loadLogsPage = async (page: number) => {
        try {
            const data = await fetchWeatherLogs(10, page * 10);
            setLogs(data.items);
            setLogTotal(data.total);
            setLogPage(page);
        } catch {
            /* ignore */
        }
    };

    const loadWateringsPage = async (page: number) => {
        try {
            const data = await fetchAutoWaterings(10, page * 10);
            setWaterings(data.items);
            setWateringTotal(data.total);
            setWateringPage(page);
        } catch {
            /* ignore */
        }
    };

    const MAX_PAGES = 10;
    const logTotalPages = Math.min(Math.ceil(logTotal / 10), MAX_PAGES);
    const wateringTotalPages = Math.min(Math.ceil(wateringTotal / 10), MAX_PAGES);

    if (loading) {
        return <div className="weather-panel-empty">Loading weather settings…</div>;
    }

    return (
        <div className="weather-panel">
            <h2>Weather & Auto-Watering</h2>
            <p className="weather-panel-description">
                Configure locations to automatically water outdoor plants when it rains. Plants must be marked as
                "Outdoor" and "Reaches Rain" in their details.
            </p>

            {/* Saved locations */}
            {configs.length > 0 && (
                <div className="weather-locations-list">
                    {configs.map((config, index) => (
                        <div key={config.id} className={`weather-location-card${config.enabled ? "" : " disabled"}`}>
                            <div className="weather-location-header">
                                <div className="weather-location-title">
                                    <label
                                        className="weather-default-radio"
                                        title="Set as default zone for unassigned plants"
                                    >
                                        <input
                                            type="radio"
                                            name="weather-default-config"
                                            checked={config.is_default}
                                            onChange={() => handleSetDefault(config)}
                                        />
                                        <strong>{config.city_name || `Location ${index + 1}`}</strong>
                                        {config.is_default && (
                                            <span className="weather-default-badge">Default</span>
                                        )}
                                    </label>
                                </div>
                                <div className="weather-location-actions">
                                    <label className="weather-toggle-switch" title={config.enabled ? "Disable" : "Enable"}>
                                        <input
                                            type="checkbox"
                                            checked={config.enabled}
                                            onChange={() => handleToggle(config)}
                                        />
                                        <span className="weather-toggle-slider" />
                                    </label>
                                    <button
                                        className="weather-location-delete"
                                        onClick={() => handleDelete(config.id)}
                                        title="Remove location"
                                    >
                                        <FontAwesomeIcon icon={faTrash} />
                                    </button>
                                </div>
                            </div>
                            <div className="weather-location-coords">
                                {config.latitude.toFixed(4)}, {config.longitude.toFixed(4)}
                            </div>
                            {config.enabled && weatherPreviews[config.id] && (
                                <div className="weather-location-preview">
                                    {weatherPreviews[config.id].description} &middot;{" "}
                                    {weatherPreviews[config.id].temperature !== null
                                        ? formatTemperature(weatherPreviews[config.id].temperature!, temperatureUnit)
                                        : ""}{" "}
                                    &middot; {weatherPreviews[config.id].rainfall_mm.toFixed(1)} mm rain
                                    {weatherPreviews[config.id].snowfall_cm > 0 && (
                                        <> &middot; {formatSnow(weatherPreviews[config.id].snowfall_cm)}</>
                                    )}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* Add new location */}
            {!showAddForm ? (
                <button className="weather-add-btn" onClick={() => setShowAddForm(true)}>
                    <FontAwesomeIcon icon={faPlus} /> Add Location
                </button>
            ) : (
                <div className="weather-add-form">
                    <input
                        type="text"
                        placeholder="City Name (optional, e.g. Vienna, Austria)"
                        value={cityName}
                        onChange={(e) => setCityName(e.target.value)}
                    />
                    <div className="weather-coord-row">
                        <div className="weather-coord-inputs">
                            <input
                                type="text"
                                placeholder="Latitude"
                                value={latitude}
                                onChange={(e) => setLatitude(e.target.value)}
                            />
                            <input
                                type="text"
                                placeholder="Longitude"
                                value={longitude}
                                onChange={(e) => setLongitude(e.target.value)}
                            />
                        </div>
                        <button
                            type="button"
                            className="gps-btn"
                            onClick={fillFromGps}
                            disabled={gpsLoading}
                            title="Use my location"
                        >
                            <FontAwesomeIcon icon={faLocationCrosshairs} spin={gpsLoading} />
                        </button>
                    </div>
                    <div className="weather-form-actions">
                        <button className="weather-save-btn" onClick={handleAdd} disabled={saving}>
                            {saving ? "Saving..." : "Save"}
                        </button>
                        <button
                            className="weather-cancel-btn"
                            onClick={() => {
                                setShowAddForm(false);
                                setCityName("");
                                setLatitude("");
                                setLongitude("");
                            }}
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}

            {/* Logs */}
            {(logs.length > 0 || configs.length > 0) && (
                <div className="weather-logs">
                    <div className="weather-section-header">
                        <h3>Recent Weather Checks</h3>
                        {configs.length > 0 && (
                            <button
                                className="weather-check-icon-btn"
                                onClick={handleCheck}
                                disabled={checking}
                                title="Check Now"
                            >
                                <FontAwesomeIcon icon={faRotate} spin={checking} />
                            </button>
                        )}
                    </div>
                    {logs.length > 0 && (
                        <>
                            <div className="weather-table-scroll">
                                <table className="weather-logs-table">
                                    <thead>
                                        <tr>
                                            <th>Time</th>
                                            <th>Location</th>
                                            <th>Condition</th>
                                            <th title="Rain and melted snow, in mm of water">Rain / snow</th>
                                            <th>Temp</th>
                                            <th title="Lowest and highest temperature of the next 24 hours">Next 24 h</th>
                                            <th>Watered</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {logs.map((log) => (
                                            <tr key={log.id}>
                                                <td>
                                                    {new Date(log.checked_at).toLocaleString(
                                                        locale,
                                                        {
                                                            timeZone: timezone,
                                                            month: "short",
                                                            day: "numeric",
                                                            hour: "2-digit",
                                                            minute: "2-digit",
                                                        },
                                                    )}
                                                </td>
                                                <td>{log.city_name || "-"}</td>
                                                <td>{log.weather_condition || "-"}</td>
                                                <td>{formatPrecipitation(log.rainfall_mm, log.snowfall_cm)}</td>
                                                <td>
                                                    {log.temperature !== null
                                                        ? formatTemperature(log.temperature, temperatureUnit)
                                                        : "-"}
                                                </td>
                                                <td>{forecastText(log)}</td>
                                                <td>
                                                    {log.auto_watered_count > 0
                                                        ? `${log.auto_watered_count} plants`
                                                        : "-"}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            {logTotalPages > 1 && (
                                <div className="weather-pagination">
                                    <button
                                        disabled={logPage === 0}
                                        onClick={() => loadLogsPage(logPage - 1)}
                                        title="Previous page"
                                    >
                                        <FontAwesomeIcon icon={faChevronLeft} />
                                    </button>
                                    <span>
                                        {logPage + 1} / {logTotalPages}
                                    </span>
                                    <button
                                        disabled={logPage >= logTotalPages - 1}
                                        onClick={() => loadLogsPage(logPage + 1)}
                                        title="Next page"
                                    >
                                        <FontAwesomeIcon icon={faChevronRight} />
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* Auto-waterings */}
            {waterings.length > 0 && (
                <div className="weather-logs">
                    <h3>Recent Auto-Waterings</h3>
                    <div className="weather-table-scroll">
                        <table className="weather-logs-table">
                            <thead>
                                <tr>
                                    <th>Time</th>
                                    <th>Plant</th>
                                    <th>Rain / snow</th>
                                    <th>Location</th>
                                </tr>
                            </thead>
                            <tbody>
                                {waterings.map((w) => (
                                    <tr key={w.id}>
                                        <td>
                                            {new Date(w.watered_at).toLocaleString(locale, {
                                                timeZone: timezone,
                                                month: "short",
                                                day: "numeric",
                                                hour: "2-digit",
                                                minute: "2-digit",
                                            })}
                                        </td>
                                        <td>
                                            <Link to={`/plant/${w.plant_id}`}>{w.plant_name}</Link>
                                        </td>
                                        <td>{formatPrecipitation(w.rainfall_mm, w.snowfall_cm)}</td>
                                        <td>{w.city_name || "-"}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {wateringTotalPages > 1 && (
                        <div className="weather-pagination">
                            <button
                                disabled={wateringPage === 0}
                                onClick={() => loadWateringsPage(wateringPage - 1)}
                                title="Previous page"
                            >
                                <FontAwesomeIcon icon={faChevronLeft} />
                            </button>
                            <span>
                                {wateringPage + 1} / {wateringTotalPages}
                            </span>
                            <button
                                disabled={wateringPage >= wateringTotalPages - 1}
                                onClick={() => loadWateringsPage(wateringPage + 1)}
                                title="Next page"
                            >
                                <FontAwesomeIcon icon={faChevronRight} />
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
