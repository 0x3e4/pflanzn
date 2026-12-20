import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faFileZipper } from "@fortawesome/free-solid-svg-icons";
import "../styles/exportPanel.css";

const CONTENTS: [string, string][] = [
    ["plants.json", "Every plant with its schedules, tags, waterings, fertilizing, care events, notes and care advice"],
    ["plants.csv", "One row per plant, for a spreadsheet"],
    ["waterings.csv · fertilizings.csv", "Every watering (by hand or by rain and snow) and fertilizing"],
    ["care_events.csv · notes.csv", "Repotting, pruning, pests and treatments; notes and reminders"],
    ["photos/", "The photos in their largest stored size, a folder per plant"],
];

/** Download the whole collection as a ZIP (admin-only). A plain link: the browser streams it to disk. */
export default function ExportPanel() {
    const [photos, setPhotos] = useState(true);
    return (
        <div className="statistics-panel export-panel">
            <h2>Export</h2>
            <p>
                Everything in Pflanzn as one ZIP file: as a backup next to your database dumps, to look at in a
                spreadsheet, or to take your plants elsewhere. Times in it are UTC.
            </p>

            <ul className="export-contents">
                {CONTENTS.map(([file, what]) => (
                    <li key={file}>
                        <code>{file}</code>
                        <span>{what}</span>
                    </li>
                ))}
            </ul>

            <div className="export-actions">
                <label className="export-photos">
                    <input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} />
                    Include photos <span className="export-hint">(can make the file large)</span>
                </label>
                <a className="export-download" href={`/api/export?photos=${photos}`} download>
                    <FontAwesomeIcon icon={faFileZipper} aria-hidden="true" /> Download ZIP
                </a>
            </div>
            <p className="export-hint">
                Each export is noted in the audit log. It is not a restore file: for that, back up the database and the
                uploads folder (see the docs).
            </p>
        </div>
    );
}
