import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDrawPolygon, faDroplet, faPen, faTrash, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FloorPlanRoom, FloorPlanRoomInput, RoomPoint } from "../types/FloorPlan";
import { Plant } from "../types/Plant";
import { useModalA11y } from "../hooks/useModalA11y";
import { useTemperatureUnit } from "../hooks/useUiPreferences";
import { createRoom, deleteRoom, updateRoom } from "../services/FloorPlanService";
import { extractErrorMessage } from "../services/apiClient";
import {
    describeRoom,
    HUMIDITY_HINTS,
    HUMIDITY_LABELS,
    humidityLevel,
    LIGHT_LABELS,
    ROOM_PALETTE,
    roomColor,
    TEMPERATURE_LABELS,
    temperatureHints,
    temperatureLevel,
    VENTILATION_LABELS,
} from "../services/floorPlanRooms";
import { getWateringStatus } from "../services/wateringSchedule";
import { formatTemperature, temperatureInputValue, toCelsius, unitSymbol } from "../services/temperature";

const PALETTE_NAMES = ["Blue", "Violet", "Pink", "Gold", "Teal", "Indigo", "Brown", "Slate"];

interface ChoiceGroupProps<T extends string> {
    legend: string;
    value: T | null;
    labels: Record<T, string>;
    hints?: Record<T, string>;
    onChange: (value: T | null) => void;
}

/** A row of pill-shaped radios with a "not set" choice, so a picked value can be cleared again. */
function ChoiceGroup<T extends string>({ legend, value, labels, hints, onChange }: ChoiceGroupProps<T>) {
    const name = useId();
    const options = [null, ...(Object.keys(labels) as T[])];
    return (
        <fieldset className="room-choice">
            <legend>{legend}</legend>
            <div className="room-choice-options">
                {options.map((option) => (
                    <label key={option ?? "unset"} className="room-choice-option">
                        <input type="radio" name={name} checked={value === option} onChange={() => onChange(option)} />
                        <span>
                            {option ? labels[option] : "Not set"}
                            {option && hints && (
                                <>
                                    {" "}
                                    <small>{hints[option]}</small>
                                </>
                            )}
                        </span>
                    </label>
                ))}
            </div>
        </fieldset>
    );
}

const parseMeasurement = (raw: string): number | null | "invalid" => {
    const text = raw.trim().replace(",", ".");
    if (!text) return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : "invalid";
};

interface RoomFormSheetProps {
    planId: number;
    /** The room being edited; null for a new room drawn as `points`. */
    room: FloorPlanRoom | null;
    points: RoomPoint[] | null;
    draftColor: string;
    onClose: () => void;
    onSaved: (room: FloorPlanRoom) => void;
    onDeleted: (roomId: number) => void;
    onRedraw: (roomId: number) => void;
}

export function RoomFormSheet({
    planId,
    room,
    points,
    draftColor,
    onClose,
    onSaved,
    onDeleted,
    onRedraw,
}: RoomFormSheetProps) {
    const { modalRef } = useModalA11y({ isOpen: true, onClose });
    const ids = useId();
    // Typed and shown in the person's unit, stored in °C.
    const unit = useTemperatureUnit();
    const [name, setName] = useState(room?.name ?? "");
    const [color, setColor] = useState<string | null>(room?.color ?? null);
    const [light, setLight] = useState(room?.light ?? null);
    const [temperature, setTemperature] = useState(room?.temperature ?? null);
    const [temperatureC, setTemperatureC] = useState(temperatureInputValue(room?.temperature_c, unit));
    const [humidity, setHumidity] = useState(room?.humidity ?? null);
    const [humidityPct, setHumidityPct] = useState(room?.humidity_pct != null ? String(room.humidity_pct) : "");
    const [ventilation, setVentilation] = useState(room?.ventilation ?? null);
    const [errors, setErrors] = useState<{ temperature?: string; humidity?: string }>({});
    const [saving, setSaving] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);

    // A measured value decides the category (the server does the same), so the radios follow it.
    const tempValue = parseMeasurement(temperatureC);
    const tempCelsius = typeof tempValue === "number" ? toCelsius(tempValue, unit) : null;
    const humidityValue = parseMeasurement(humidityPct);
    const shownTemperature = tempCelsius !== null ? temperatureLevel(tempCelsius) : temperature;
    const shownHumidity = typeof humidityValue === "number" ? humidityLevel(humidityValue) : humidity;
    const autoColor = room ? roomColor({ id: room.id, color: null }) : draftColor;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const nextErrors: typeof errors = {};
        if (tempValue === "invalid" || (tempCelsius !== null && (tempCelsius < -20 || tempCelsius > 50))) {
            const [low, high] = [formatTemperature(-20, unit, 0), formatTemperature(50, unit, 0)];
            nextErrors.temperature = `Enter a temperature between ${low.split(" ")[0]} and ${high}, or leave it empty.`;
        }
        if (
            humidityValue === "invalid" ||
            (typeof humidityValue === "number" && (humidityValue < 0 || humidityValue > 100))
        ) {
            nextErrors.humidity = "Enter a humidity between 0 and 100 %, or leave it empty.";
        }
        setErrors(nextErrors);
        if (nextErrors.temperature || nextErrors.humidity) {
            document.getElementById(nextErrors.temperature ? `${ids}-temp` : `${ids}-humidity`)?.focus();
            return;
        }
        const input: FloorPlanRoomInput = {
            name: name.trim(),
            color,
            light,
            temperature: shownTemperature,
            temperature_c: tempCelsius,
            humidity: shownHumidity,
            humidity_pct: typeof humidityValue === "number" ? humidityValue : null,
            ventilation,
            ...(points ? { points } : {}),
        };
        setSaving(true);
        try {
            onSaved(room ? await updateRoom(planId, room.id, input) : await createRoom(planId, input));
        } catch (error) {
            toast.error(extractErrorMessage(error, "Could not save the room."));
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!room) return;
        setSaving(true);
        try {
            await deleteRoom(planId, room.id);
            onDeleted(room.id);
        } catch (error) {
            toast.error(extractErrorMessage(error, "Could not delete the room."));
            setSaving(false);
        }
    };

    return (
        <div className="plan-sheet-overlay" onClick={onClose}>
            <div
                className="plan-sheet room-sheet"
                ref={modalRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={`${ids}-title`}
                onClick={(e) => e.stopPropagation()}
            >
                <button type="button" className="plan-sheet-close" onClick={onClose} aria-label="Close">
                    <FontAwesomeIcon icon={faXmark} />
                </button>
                <h3 id={`${ids}-title`} className="room-sheet-title">
                    <span className="room-swatch" style={{ background: color ?? autoColor }} aria-hidden="true" />
                    {room ? "Edit room" : "New room"}
                </h3>
                <form onSubmit={handleSubmit} aria-labelledby={`${ids}-title`}>
                    <div className="room-field">
                        <label htmlFor={`${ids}-name`}>Name</label>
                        <input
                            id={`${ids}-name`}
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            maxLength={60}
                            required
                            placeholder="Bathroom"
                            enterKeyHint="done"
                        />
                    </div>

                    <fieldset className="room-choice">
                        <legend>Colour</legend>
                        <div className="room-choice-options room-colors">
                            {[null, ...ROOM_PALETTE].map((swatch, index) => (
                                <label key={swatch ?? "auto"} className="room-choice-option room-color-option">
                                    <input
                                        type="radio"
                                        name={`${ids}-color`}
                                        checked={color === swatch}
                                        onChange={() => setColor(swatch)}
                                    />
                                    <span>
                                        <span
                                            className="room-swatch"
                                            style={{ background: swatch ?? autoColor }}
                                            aria-hidden="true"
                                        />
                                        <span className={swatch ? "visually-hidden" : undefined}>
                                            {swatch ? PALETTE_NAMES[index - 1] : "Auto"}
                                        </span>
                                    </span>
                                </label>
                            ))}
                        </div>
                    </fieldset>

                    <ChoiceGroup legend="Light" value={light} labels={LIGHT_LABELS} onChange={setLight} />

                    <ChoiceGroup
                        legend="Temperature"
                        value={shownTemperature}
                        labels={TEMPERATURE_LABELS}
                        hints={temperatureHints(unit)}
                        onChange={(value) => {
                            setTemperature(value);
                            setTemperatureC("");
                        }}
                    />
                    <div className="room-field room-field--inline">
                        <label htmlFor={`${ids}-temp`}>Measured ({unitSymbol(unit)}, optional)</label>
                        <input
                            id={`${ids}-temp`}
                            type="text"
                            inputMode="decimal"
                            value={temperatureC}
                            onChange={(e) => {
                                setTemperatureC(e.target.value);
                                setErrors((prev) => ({ ...prev, temperature: undefined }));
                            }}
                            aria-invalid={errors.temperature ? true : undefined}
                            aria-describedby={errors.temperature ? `${ids}-temp-error` : undefined}
                        />
                        {errors.temperature && (
                            <span id={`${ids}-temp-error`} className="room-field-error" role="alert">
                                {errors.temperature}
                            </span>
                        )}
                    </div>

                    <ChoiceGroup
                        legend="Humidity"
                        value={shownHumidity}
                        labels={HUMIDITY_LABELS}
                        hints={HUMIDITY_HINTS}
                        onChange={(value) => {
                            setHumidity(value);
                            setHumidityPct("");
                        }}
                    />
                    <div className="room-field room-field--inline">
                        <label htmlFor={`${ids}-humidity`}>Measured (%, optional)</label>
                        <input
                            id={`${ids}-humidity`}
                            type="text"
                            inputMode="decimal"
                            value={humidityPct}
                            onChange={(e) => {
                                setHumidityPct(e.target.value);
                                setErrors((prev) => ({ ...prev, humidity: undefined }));
                            }}
                            aria-invalid={errors.humidity ? true : undefined}
                            aria-describedby={errors.humidity ? `${ids}-humidity-error` : undefined}
                        />
                        {errors.humidity && (
                            <span id={`${ids}-humidity-error`} className="room-field-error" role="alert">
                                {errors.humidity}
                            </span>
                        )}
                    </div>

                    <ChoiceGroup
                        legend="Windows opened"
                        value={ventilation}
                        labels={VENTILATION_LABELS}
                        onChange={setVentilation}
                    />

                    <div className="plan-sheet-actions">
                        <button type="submit" className="plan-sheet-water" disabled={saving}>
                            {room ? "Save room" : "Add room"}
                        </button>
                        {room && (
                            <button type="button" onClick={() => onRedraw(room.id)} disabled={saving}>
                                <FontAwesomeIcon icon={faDrawPolygon} /> Redraw
                            </button>
                        )}
                        {room &&
                            (confirmDelete ? (
                                <button
                                    type="button"
                                    className="plan-sheet-remove"
                                    onClick={handleDelete}
                                    disabled={saving}
                                >
                                    <FontAwesomeIcon icon={faTrash} /> Really delete?
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className="plan-sheet-remove"
                                    onClick={() => setConfirmDelete(true)}
                                    disabled={saving}
                                >
                                    <FontAwesomeIcon icon={faTrash} /> Delete
                                </button>
                            ))}
                    </div>
                </form>
            </div>
        </div>
    );
}

interface RoomInfoSheetProps {
    room: FloorPlanRoom;
    plants: Plant[];
    timezone: string;
    canEdit: boolean;
    watering: boolean;
    onClose: () => void;
    onWater: (plantIds: number[]) => void;
    onEdit: () => void;
}

/** What tapping a room's label shows outside edit mode: its conditions and the plants in it. */
export function RoomInfoSheet({
    room,
    plants,
    timezone,
    canEdit,
    watering,
    onClose,
    onWater,
    onEdit,
}: RoomInfoSheetProps) {
    const { modalRef } = useModalA11y({ isOpen: true, onClose });
    const titleId = useId();
    const unit = useTemperatureUnit();
    const due = plants.filter((p) => getWateringStatus(p, timezone)?.needsWater);
    const conditions = describeRoom(room, unit);

    return (
        <div className="plan-sheet-overlay" onClick={onClose}>
            <div
                className="plan-sheet room-sheet"
                ref={modalRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                onClick={(e) => e.stopPropagation()}
            >
                <button type="button" className="plan-sheet-close" onClick={onClose} aria-label="Close">
                    <FontAwesomeIcon icon={faXmark} />
                </button>
                <h3 id={titleId} className="room-sheet-title">
                    <span className="room-swatch" style={{ background: roomColor(room) }} aria-hidden="true" />
                    {room.name}
                </h3>
                <p className="room-sheet-conditions">{conditions || "No conditions noted yet."}</p>
                <p className="room-sheet-count">
                    {plants.length === 1 ? "1 plant" : `${plants.length} plants`}
                    {due.length > 0 && ` · ${due.length} need${due.length === 1 ? "s" : ""} water`}
                </p>
                {plants.length > 0 && (
                    <ul className="room-sheet-plants">
                        {plants.map((p) => (
                            <li key={p.id}>
                                <Link to={`/plant/${p.id}`}>{p.name}</Link>
                                {due.includes(p) && (
                                    <FontAwesomeIcon icon={faDroplet} className="room-sheet-due" title="Needs water" />
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                <div className="plan-sheet-actions">
                    {canEdit && due.length > 0 && (
                        <button
                            type="button"
                            className="plan-sheet-water"
                            onClick={() => onWater(due.map((p) => p.id))}
                            disabled={watering}
                        >
                            <FontAwesomeIcon icon={faDroplet} /> Water {due.length} due
                        </button>
                    )}
                    {canEdit && (
                        <button type="button" onClick={onEdit}>
                            <FontAwesomeIcon icon={faPen} /> Edit room
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
