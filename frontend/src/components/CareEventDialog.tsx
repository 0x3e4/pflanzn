import { useState } from "react";
import { DateTime } from "luxon";
import { toast } from "react-toastify";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useModalA11y } from "../hooks/useModalA11y";
import { CARE_EVENT_KINDS, CareEvent, CareEventKind, careEventKind, logCareEvent } from "../services/careEvents";
import { extractErrorMessage } from "../services/apiClient";
import "../styles/careEvents.css";

interface Props {
    plantId: number;
    plantName: string;
    timezone: string;
    onClose: () => void;
    onLogged: (event: CareEvent) => void;
}

/** Repotted, pruned, pests, treated, propagated or other care, with a note and the day it happened. */
export default function CareEventDialog({ plantId, plantName, timezone, onClose, onLogged }: Props) {
    const { modalRef } = useModalA11y({ isOpen: true, onClose });
    const today = DateTime.now().setZone(timezone).toISODate() ?? "";
    const [kind, setKind] = useState<CareEventKind>("repotted");
    const [note, setNote] = useState("");
    const [day, setDay] = useState(today);
    const [saving, setSaving] = useState(false);

    const save = async () => {
        // Today: now. An earlier day: noon of it, so the feed keeps it on that day in any timezone.
        const when = day && day !== today ? DateTime.fromISO(`${day}T12:00`, { zone: timezone }) : DateTime.now();
        if (!when.isValid || when > DateTime.now().plus({ minutes: 1 })) {
            toast.error("Pick a day that isn't in the future.");
            return;
        }
        setSaving(true);
        try {
            const event = await logCareEvent(plantId, {
                kind,
                note: note.trim() || undefined,
                happened_at: when.toUTC().toISO() ?? undefined,
            });
            toast.success(`${careEventKind(kind).title}: logged for ${plantName}`);
            onLogged(event);
            onClose();
        } catch (err) {
            toast.error(extractErrorMessage(err, "Couldn't log that."));
            setSaving(false);
        }
    };

    return (
        <div className="notes-modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div
                className="notes-modal care-event-modal"
                ref={modalRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="care-event-title"
            >
                <h2 id="care-event-title" className="care-event-title">
                    Log care for {plantName}
                </h2>
                <div className="care-event-kinds" role="radiogroup" aria-label="What was done">
                    {CARE_EVENT_KINDS.map((k) => (
                        <button
                            key={k.id}
                            type="button"
                            role="radio"
                            aria-checked={kind === k.id}
                            className={`care-event-kind${kind === k.id ? " is-selected" : ""}`}
                            onClick={() => setKind(k.id)}
                        >
                            <FontAwesomeIcon icon={k.icon} aria-hidden="true" />
                            {k.label}
                        </button>
                    ))}
                </div>
                <label className="care-event-field">
                    <span>Note (optional)</span>
                    <textarea
                        value={note}
                        maxLength={2000}
                        rows={3}
                        placeholder={careEventKind(kind).placeholder}
                        onChange={(e) => setNote(e.target.value)}
                    />
                </label>
                <label className="care-event-field care-event-day">
                    <span>When</span>
                    <input type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
                </label>
                <div className="care-event-actions">
                    <button type="button" className="care-event-cancel" onClick={onClose}>
                        Cancel
                    </button>
                    <button type="button" className="care-event-save" onClick={save} disabled={saving}>
                        {saving ? "Saving…" : "Log it"}
                    </button>
                </div>
            </div>
        </div>
    );
}
