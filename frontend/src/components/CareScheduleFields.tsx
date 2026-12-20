import { useState } from "react";
import { toast } from "react-toastify";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPaw, faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";
import { Plant } from "../types/Plant";
import { updatePlant } from "../services/PlantService";
import { formatFertilizingDue, getFertilizingStatus, winterLabel } from "../services/wateringSchedule";
import { useConfig } from "../context/ConfigContext";

type PlantChange = Partial<Plant>;

interface FieldProps {
    plant: Plant;
    disabled: boolean;
    /** Called with the saved fields, so the page can merge them into its plant. */
    onSaved: (changes: PlantChange) => void;
}

const save = async (plant: Plant, changes: PlantChange, onSaved: FieldProps["onSaved"], message: string) => {
    try {
        await updatePlant(plant.id, changes);
        onSaved(changes);
        toast.success(message);
        return true;
    } catch (err) {
        toast.error((err as Error).message);
        return false;
    }
};

const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** A number of days, saved on blur or Enter; empty removes it. Keyed on the value, so a
 *  saved change from elsewhere resets the draft. */
const DaysInput = (props: DaysInputProps) => <DaysDraft key={props.value ?? ""} {...props} />;

interface DaysInputProps {
    value: number | null | undefined;
    disabled: boolean;
    label: string;
    onCommit: (days: number | null) => Promise<boolean>;
}

const DaysDraft = ({ value, disabled, label, onCommit }: DaysInputProps) => {
    const [draft, setDraft] = useState(value ? String(value) : "");

    const commit = async () => {
        const trimmed = draft.trim();
        const days = trimmed === "" ? null : Number(trimmed);
        if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) {
            toast.error("Enter a whole number of days between 1 and 365.");
            setDraft(value ? String(value) : "");
            return;
        }
        if (days === (value ?? null)) return;
        if (!(await onCommit(days))) setDraft(value ? String(value) : "");
    };

    return (
        <input
            type="number"
            inputMode="numeric"
            min={1}
            max={365}
            placeholder="–"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
            }}
            disabled={disabled}
            aria-label={label}
        />
    );
};

/** Inside the watering schedule: a second interval for the winter months. */
export const WinterIntervalRow = ({ plant, disabled, onSaved }: FieldProps) => {
    const { winterMonths } = useConfig();
    const months = winterLabel(winterMonths);
    return (
        <>
            <label className="plant-interval-row">
                <span>In winter ({months}) every</span>
                <DaysInput
                    value={plant.winter_watering_interval_days}
                    disabled={disabled}
                    label={`Watering interval in winter (${months}) in days`}
                    onCommit={(days) =>
                        save(
                            plant,
                            { winter_watering_interval_days: days },
                            onSaved,
                            days ? `In winter: every ${plural(days)}` : "Same interval all year",
                        )
                    }
                />
                <span>days</span>
            </label>
            {!plant.winter_watering_interval_days && plant.watering_interval_days ? (
                <small className="plant-interval-hint">
                    Most houseplants drink less in winter. Leave empty to keep the same interval all year.
                </small>
            ) : null}
        </>
    );
};

export const FertilizingSchedule = ({ plant, disabled, onSaved }: FieldProps) => {
    const { winterMonths, tz } = useConfig();
    const months = winterLabel(winterMonths);
    const status = getFertilizingStatus(plant, tz);
    return (
        <div className="plant-outdoor-section">
            <h4>Fertilizing schedule</h4>
            <label className="plant-interval-row">
                <span>Fertilize every</span>
                <DaysInput
                    value={plant.fertilizing_interval_days}
                    disabled={disabled}
                    label="Fertilizing interval in days"
                    onCommit={(days) =>
                        save(
                            plant,
                            { fertilizing_interval_days: days },
                            onSaved,
                            days ? `Fertilizing every ${plural(days)}` : "Fertilizing schedule removed",
                        )
                    }
                />
                <span>days</span>
            </label>
            {plant.fertilizing_interval_days ? (
                <>
                    <label className="plant-toggle-row">
                        <input
                            type="checkbox"
                            checked={Boolean(plant.fertilize_in_winter)}
                            disabled={disabled}
                            onChange={(e) =>
                                save(
                                    plant,
                                    { fertilize_in_winter: e.target.checked },
                                    onSaved,
                                    e.target.checked ? `Fertilizing in winter too` : `Fertilizer pauses ${months}`,
                                )
                            }
                        />
                        Also in winter ({months})
                    </label>
                    {status && (
                        <span
                            className={`watering-badge plant-interval-badge watering-badge--${
                                status.needsFertilizer ? "due" : status.daysUntilDue === 1 ? "soon" : "ok"
                            }`}
                        >
                            {formatFertilizingDue(status)}
                        </span>
                    )}
                </>
            ) : (
                <small className="plant-interval-hint">
                    Set an interval to see this plant under “Fertilizer due” and in the reminders. It pauses in winter
                    unless you say otherwise.
                </small>
            )}
        </div>
    );
};

type Toxicity = "unknown" | "toxic" | "safe";
const toxicity = (value: boolean | null | undefined): Toxicity =>
    value === true ? "toxic" : value === false ? "safe" : "unknown";
const fromToxicity = (value: string): boolean | null => (value === "toxic" ? true : value === "safe" ? false : null);

export const ToxicitySection = ({ plant, disabled, onSaved }: FieldProps) => {
    const row = (field: "toxic_to_pets" | "toxic_to_people", who: string) => (
        <label className="plant-interval-row">
            <span className="plant-toxicity-label">{who}</span>
            <select
                value={toxicity(plant[field])}
                disabled={disabled}
                aria-label={`Toxic to ${who.toLowerCase()}`}
                onChange={(e) => {
                    const value = fromToxicity(e.target.value);
                    save(
                        plant,
                        { [field]: value },
                        onSaved,
                        value === null
                            ? `Toxicity to ${who.toLowerCase()} not known`
                            : `${value ? "Toxic" : "Safe"} for ${who.toLowerCase()}`,
                    );
                }}
            >
                <option value="unknown">Not known</option>
                <option value="toxic">Toxic</option>
                <option value="safe">Safe</option>
            </select>
        </label>
    );
    return (
        <div className="plant-outdoor-section">
            <h4>Toxicity</h4>
            {row("toxic_to_pets", "Pets")}
            {row("toxic_to_people", "People")}
            <small className="plant-interval-hint">
                When eaten or chewed. Generating the description fills in what is not set yet; check it for your plant.
            </small>
        </div>
    );
};

/** Badges for the status line: shown only when the plant is known to be toxic. */
export const ToxicityBadges = ({ plant }: { plant: Pick<Plant, "toxic_to_pets" | "toxic_to_people"> }) => {
    if (!plant.toxic_to_pets && !plant.toxic_to_people) return null;
    const label =
        plant.toxic_to_pets && plant.toxic_to_people
            ? "Toxic to pets and people"
            : plant.toxic_to_pets
              ? "Toxic to pets"
              : "Toxic to people";
    return (
        <span className="toxicity-badge" title={`${label} when eaten`}>
            <FontAwesomeIcon icon={plant.toxic_to_pets ? faPaw : faTriangleExclamation} aria-hidden="true" />
            {label}
        </span>
    );
};
