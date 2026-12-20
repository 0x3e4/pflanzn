import { useCallback, useEffect, useState } from "react";
import { DateTime } from "luxon";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faCheck,
    faClock,
    faDroplet,
    faPaw,
    faPenToSquare,
    faSeedling,
    faSun,
} from "@fortawesome/free-solid-svg-icons";
import WaterAmount from "../components/WaterAmount";
import { relativeDay } from "../services/dates";
import {
    SitterPlant,
    SitterView,
    fetchSitterView,
    sitterError,
    sitterNote,
    sitterPhotoUrl,
    sitterPostpone,
    sitterWater,
} from "../services/sitter";
import "../styles/sitter.css";

const LOAD_FAILED = "This page couldn't be loaded. Check your connection and try again.";

const dueText = (plant: SitterPlant) => {
    if (plant.days_until_due < 0) {
        const days = -plant.days_until_due;
        return `${days} day${days === 1 ? "" : "s"} overdue`;
    }
    if (plant.days_until_due === 0) return "Water today";
    if (plant.days_until_due === 1) return plant.postponed ? "Check again tomorrow" : "Tomorrow";
    return `In ${plant.days_until_due} days`;
};

/** The page behind a sitter link: no account, no navigation, just the plants and what to do. */
export default function SitterPage({ token }: { token: string }) {
    const [view, setView] = useState<SitterView | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<Set<number>>(() => new Set());
    const [done, setDone] = useState<Record<number, string>>({});
    const [noteFor, setNoteFor] = useState<number | null>(null);
    const [noteText, setNoteText] = useState("");
    const [flash, setFlash] = useState<string | null>(null);

    // Again after every action, so a watered plant moves to "Later".
    const load = useCallback(async () => {
        try {
            setView(await fetchSitterView(token));
            setError(null);
        } catch (err) {
            setError(sitterError(err, LOAD_FAILED));
        }
    }, [token]);

    useEffect(() => {
        let cancelled = false;
        fetchSitterView(token)
            .then((data) => !cancelled && setView(data))
            .catch((err) => !cancelled && setError(sitterError(err, LOAD_FAILED)));
        return () => {
            cancelled = true;
        };
    }, [token]);

    useEffect(() => {
        if (!flash) return;
        const timer = setTimeout(() => setFlash(null), 3500);
        return () => clearTimeout(timer);
    }, [flash]);

    const act = async (ids: number[], action: () => Promise<void>, label: string) => {
        setBusy((current) => new Set([...current, ...ids]));
        try {
            await action();
            setDone((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, label])) }));
            await load();
        } catch (err) {
            setFlash(sitterError(err, "That didn't work. Try again."));
        } finally {
            setBusy((current) => new Set([...current].filter((id) => !ids.includes(id))));
        }
    };

    if (error) {
        return (
            <div className="sitter-page">
                <div className="sitter-gone">
                    <FontAwesomeIcon icon={faSeedling} aria-hidden="true" />
                    <h1>{error}</h1>
                    <p>Ask the owner of the plants for a new link if you still need one.</p>
                </div>
            </div>
        );
    }
    if (!view) {
        return (
            <div className="sitter-page">
                <p className="sitter-loading">Loading the plants…</p>
            </div>
        );
    }

    const zone = view.timezone || "UTC";
    const until = DateTime.fromISO(view.expires_at, { zone }).minus({ minutes: 1 });
    const due = view.plants.filter((p) => p.needs_water);
    const later = view.plants.filter((p) => !p.needs_water);

    const card = (plant: SitterPlant, prominent: boolean) => {
        const isBusy = busy.has(plant.id);
        const watered = plant.last_watered ? DateTime.fromISO(plant.last_watered, { zone }) : null;
        return (
            <li key={plant.id} className={`sitter-plant${prominent ? " is-due" : ""}`}>
                <div className="sitter-plant-main">
                    {plant.has_photo ? (
                        <img
                            className="sitter-photo"
                            src={sitterPhotoUrl(token, plant.id)}
                            alt={`Photo of ${plant.name}`}
                            loading="lazy"
                        />
                    ) : (
                        <span className="sitter-photo sitter-initial" aria-hidden="true">
                            {plant.name.charAt(0)}
                        </span>
                    )}
                    <div className="sitter-plant-text">
                        <h3>{plant.name}</h3>
                        {plant.species && <p className="sitter-species">{plant.species}</p>}
                        <p className="sitter-where">
                            {plant.outdoor ? (
                                <>
                                    <FontAwesomeIcon icon={faSun} aria-hidden="true" /> Outside
                                </>
                            ) : (
                                [plant.room, plant.floor_plan].filter(Boolean).join(", ")
                            )}
                        </p>
                        <div className="sitter-tags">
                            <span className={`sitter-due${plant.days_until_due < 0 ? " is-overdue" : ""}`}>
                                {dueText(plant)}
                            </span>
                            <WaterAmount amount={plant.amount} />
                            {plant.toxic_to_pets && (
                                <span className="sitter-toxic">
                                    <FontAwesomeIcon icon={faPaw} aria-hidden="true" /> Toxic to pets
                                </span>
                            )}
                        </div>
                        {watered && (
                            <p className="sitter-last">
                                Last watered {relativeDay(watered.startOf("day"))}
                                {plant.interval_days ? ` · every ${plant.interval_days} days` : ""}
                            </p>
                        )}
                    </div>
                </div>

                {done[plant.id] && (
                    <p className="sitter-done" role="status">
                        <FontAwesomeIcon icon={faCheck} aria-hidden="true" /> {done[plant.id]}
                    </p>
                )}

                <div className="sitter-actions">
                    <button
                        type="button"
                        className="sitter-water"
                        disabled={isBusy}
                        onClick={() => act([plant.id], () => sitterWater(token, [plant.id]), "Watered, thank you!")}
                    >
                        <FontAwesomeIcon icon={faDroplet} aria-hidden="true" /> Watered
                    </button>
                    {plant.needs_water && (
                        <button
                            type="button"
                            className="sitter-secondary"
                            disabled={isBusy}
                            onClick={() =>
                                act(
                                    [plant.id],
                                    () => sitterPostpone(token, plant.id),
                                    "OK, it shows up again tomorrow.",
                                )
                            }
                        >
                            <FontAwesomeIcon icon={faClock} aria-hidden="true" /> Soil still moist
                        </button>
                    )}
                    <button
                        type="button"
                        className="sitter-secondary"
                        aria-expanded={noteFor === plant.id}
                        onClick={() => {
                            setNoteFor(noteFor === plant.id ? null : plant.id);
                            setNoteText("");
                        }}
                    >
                        <FontAwesomeIcon icon={faPenToSquare} aria-hidden="true" /> Note
                    </button>
                </div>

                {noteFor === plant.id && (
                    <form
                        className="sitter-note"
                        onSubmit={(e) => {
                            e.preventDefault();
                            const text = noteText.trim();
                            if (!text) return;
                            act([plant.id], () => sitterNote(token, plant.id, text), "Note sent to the owner.").then(
                                () => setNoteFor(null),
                            );
                        }}
                    >
                        <label htmlFor={`note-${plant.id}`}>Something the owner should know?</label>
                        <textarea
                            id={`note-${plant.id}`}
                            rows={3}
                            maxLength={2000}
                            value={noteText}
                            placeholder="Yellow leaves, a broken stem, pests…"
                            onChange={(e) => setNoteText(e.target.value)}
                        />
                        <button type="submit" className="sitter-secondary" disabled={!noteText.trim() || isBusy}>
                            Send note
                        </button>
                    </form>
                )}
            </li>
        );
    };

    return (
        <div className="sitter-page">
            <header className="sitter-header">
                <p className="sitter-brand">
                    <FontAwesomeIcon icon={faSeedling} aria-hidden="true" /> Pflanzn
                </p>
                <h1>Hi {view.name}, thanks for looking after the plants!</h1>
                <p className="sitter-until">
                    This page works until {until.setLocale("en").toLocaleString(DateTime.DATE_HUGE)}.
                </p>
            </header>

            {view.message && (
                <section className="sitter-message" aria-label="From the owner">
                    <p>{view.message}</p>
                </section>
            )}

            <section aria-labelledby="sitter-due">
                <div className="sitter-section-head">
                    <h2 id="sitter-due">{due.length > 0 ? `Water today (${due.length})` : "Nothing to water today"}</h2>
                    {due.length > 1 && (
                        <button
                            type="button"
                            className="sitter-water sitter-water-all"
                            disabled={busy.size > 0}
                            onClick={() =>
                                act(
                                    due.map((p) => p.id),
                                    () =>
                                        sitterWater(
                                            token,
                                            due.map((p) => p.id),
                                        ),
                                    "Watered, thank you!",
                                )
                            }
                        >
                            <FontAwesomeIcon icon={faDroplet} aria-hidden="true" /> Watered all {due.length}
                        </button>
                    )}
                </div>
                {due.length > 0 ? (
                    <ul className="sitter-list">{due.map((p) => card(p, true))}</ul>
                ) : (
                    <p className="sitter-empty">All plants are fine for today. Check back tomorrow.</p>
                )}
            </section>

            {later.length > 0 && (
                <section aria-labelledby="sitter-later">
                    <h2 id="sitter-later">Later</h2>
                    <ul className="sitter-list">{later.map((p) => card(p, false))}</ul>
                </section>
            )}

            {flash && (
                <div className="sitter-flash" role="alert">
                    {flash}
                </div>
            )}
        </div>
    );
}
