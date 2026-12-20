import { useEffect, useState } from "react";
import { DateTime } from "luxon";
import { toast } from "react-toastify";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCopy, faShareNodes, faTrash, faUmbrellaBeach } from "@fortawesome/free-solid-svg-icons";
import { useConfig } from "../context/ConfigContext";
import { extractErrorMessage } from "../services/apiClient";
import { relativeDay } from "../services/dates";
import { SitterLink, createSitterLink, deleteSitterLink, fetchSitterLinks, sitterUrl } from "../services/sitter";
import "../styles/sitterPanel.css";

/** Manage → Plant sitter: links for whoever waters the plants while you're away. */
export default function SitterPanel() {
    const { tz: timezone, locale } = useConfig();
    const today = DateTime.now().setZone(timezone);
    const [links, setLinks] = useState<SitterLink[] | null>(null);
    const [name, setName] = useState("");
    const [until, setUntil] = useState(() => today.plus({ days: 7 }).toISODate() ?? "");
    const [message, setMessage] = useState("");
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        fetchSitterLinks()
            .then((data) => !cancelled && setLinks(data))
            .catch(() => !cancelled && setLinks([]));
        return () => {
            cancelled = true;
        };
    }, []);

    const create = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const link = await createSitterLink({ name: name.trim(), until, message: message.trim() || undefined });
            setLinks((current) => [link, ...(current ?? [])]);
            setName("");
            setMessage("");
            await copy(link);
        } catch (err) {
            toast.error(extractErrorMessage(err, "Couldn't create the link."));
        } finally {
            setSaving(false);
        }
    };

    const copy = async (link: SitterLink) => {
        try {
            await navigator.clipboard.writeText(sitterUrl(link.token));
            toast.success(`Link for ${link.name} copied`);
        } catch {
            window.prompt("Copy the link:", sitterUrl(link.token));
        }
    };

    const share = async (link: SitterLink) => {
        try {
            await navigator.share({
                title: "Plants to water",
                text: `Hi ${link.name}, here is what to water while I'm away:`,
                url: sitterUrl(link.token),
            });
        } catch {
            /* cancelled */
        }
    };

    const remove = async (link: SitterLink) => {
        if (!window.confirm(`Delete the link for ${link.name}? It stops working right away.`)) return;
        try {
            await deleteSitterLink(link.id);
            setLinks((current) => (current ?? []).filter((l) => l.id !== link.id));
        } catch (err) {
            toast.error(extractErrorMessage(err, "Couldn't delete the link."));
        }
    };

    const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
    const fmt = (iso: string) => DateTime.fromISO(iso, { zone: timezone }).setLocale(locale || "en");

    return (
        <div className="statistics-panel sitter-panel">
            <h2>
                <FontAwesomeIcon icon={faUmbrellaBeach} aria-hidden="true" /> Plant sitter
            </h2>
            <p>
                Away for a while? Send whoever waters your plants a link. It shows every plant with a watering schedule,
                what is due and how much water, with a photo of each. They can mark plants as watered, say the soil was
                still moist and leave you a note, without an account and nothing else, until the last day you set.
            </p>

            <form className="sitter-form" onSubmit={create}>
                <label>
                    <span>Who looks after them</span>
                    <input
                        value={name}
                        maxLength={100}
                        required
                        placeholder="Anna"
                        onChange={(e) => setName(e.target.value)}
                    />
                </label>
                <label>
                    <span>Last day</span>
                    <input
                        type="date"
                        value={until}
                        required
                        min={today.toISODate() ?? undefined}
                        max={today.plus({ days: 120 }).toISODate() ?? undefined}
                        onChange={(e) => setUntil(e.target.value)}
                    />
                </label>
                <label className="sitter-form-message">
                    <span>Message for them (optional)</span>
                    <textarea
                        value={message}
                        maxLength={2000}
                        rows={3}
                        placeholder="The watering can is under the sink. The orchids get a dip, not a pour."
                        onChange={(e) => setMessage(e.target.value)}
                    />
                </label>
                <button type="submit" className="sitter-create" disabled={saving || !name.trim() || !until}>
                    {saving ? "Creating…" : "Create link and copy it"}
                </button>
            </form>

            <h3>Links</h3>
            {links === null ? (
                <p className="sitter-panel-muted">Loading…</p>
            ) : links.length === 0 ? (
                <p className="sitter-panel-muted">No sitter links yet.</p>
            ) : (
                <ul className="sitter-links">
                    {links.map((link) => {
                        const expired = DateTime.fromISO(link.expires_at) < DateTime.now();
                        return (
                            <li key={link.id} className={expired ? "is-expired" : undefined}>
                                <div className="sitter-link-text">
                                    <strong>{link.name}</strong>
                                    <span>
                                        {expired ? "Expired" : "Until"}{" "}
                                        {fmt(link.expires_at).minus({ minutes: 1 }).toLocaleString(DateTime.DATE_MED)}
                                        {link.last_used_at
                                            ? ` · last opened ${relativeDay(fmt(link.last_used_at).startOf("day"))}`
                                            : " · not opened yet"}
                                    </span>
                                    {link.message && <span className="sitter-link-message">{link.message}</span>}
                                </div>
                                <div className="sitter-link-actions">
                                    {!expired && (
                                        <>
                                            <button type="button" onClick={() => copy(link)} title="Copy link">
                                                <FontAwesomeIcon icon={faCopy} aria-hidden="true" />
                                                <span>Copy</span>
                                            </button>
                                            {canShare && (
                                                <button type="button" onClick={() => share(link)} title="Share">
                                                    <FontAwesomeIcon icon={faShareNodes} aria-hidden="true" />
                                                    <span>Share</span>
                                                </button>
                                            )}
                                        </>
                                    )}
                                    <button
                                        type="button"
                                        className="sitter-link-delete"
                                        onClick={() => remove(link)}
                                        aria-label={`Delete the link for ${link.name}`}
                                        title="Delete"
                                    >
                                        <FontAwesomeIcon icon={faTrash} aria-hidden="true" />
                                    </button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
