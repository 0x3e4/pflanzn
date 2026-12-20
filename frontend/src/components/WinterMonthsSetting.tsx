import { useState } from "react";
import { toast } from "react-toastify";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faSnowflake } from "@fortawesome/free-solid-svg-icons";
import { useConfig, useUpdateConfig } from "../context/ConfigContext";
import { updateAppSettings } from "../services/FloorPlanService";
import { extractErrorMessage } from "../services/apiClient";
import { winterLabel } from "../services/wateringSchedule";

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** Instance setting: which months count as winter for the schedules (swap them south of the equator). */
export default function WinterMonthsSetting() {
    const { winterMonths, locale } = useConfig();
    const updateConfig = useUpdateConfig();
    const [saving, setSaving] = useState(false);
    const monthName = (m: number) =>
        new Date(Date.UTC(2026, m - 1, 15)).toLocaleString(locale || "en", { month: "long", timeZone: "UTC" });

    const save = async (start: number, end: number) => {
        setSaving(true);
        try {
            const saved = await updateAppSettings({ winter_start_month: start, winter_end_month: end });
            const months: [number, number] = [saved.winter_start_month, saved.winter_end_month];
            updateConfig({ winterMonths: months });
            toast.success(`Winter: ${winterLabel(months)}`);
        } catch (err) {
            toast.error(extractErrorMessage(err, "Couldn't save the winter months."));
        } finally {
            setSaving(false);
        }
    };

    const select = (value: number, label: string, onChange: (m: number) => void) => (
        <label className="winter-months-field">
            <span>{label}</span>
            <select
                value={value}
                disabled={saving}
                onChange={(e) => onChange(Number(e.target.value))}
                aria-label={`Winter ${label.toLowerCase()} month`}
            >
                {MONTHS.map((m) => (
                    <option key={m} value={m}>
                        {monthName(m)}
                    </option>
                ))}
            </select>
        </label>
    );

    return (
        <section className="winter-months" aria-labelledby="winter-months-heading">
            <h3 id="winter-months-heading">
                <FontAwesomeIcon icon={faSnowflake} aria-hidden="true" /> Winter months
            </h3>
            <p>
                In these months plants with a winter interval are watered on that one, and fertilizing schedules pause
                unless a plant keeps going. South of the equator, pick June to August.
            </p>
            <div className="winter-months-row">
                {select(winterMonths[0], "From", (m) => save(m, winterMonths[1]))}
                {select(winterMonths[1], "To", (m) => save(winterMonths[0], m))}
            </div>
        </section>
    );
}
