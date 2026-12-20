import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { faBug, faClipboardCheck, faLeaf, faScissors, faSprayCan, faTrowel } from "@fortawesome/free-solid-svg-icons";
import apiClient from "./apiClient";

/** Care besides watering and fertilizing (backend: CARE_EVENT_KINDS). */
export type CareEventKind = "repotted" | "pruned" | "pests" | "treated" | "propagated" | "other";

export interface CareEventKindInfo {
    id: CareEventKind;
    /** The choice in the dialog */
    label: string;
    /** In the feed: "Repotted" */
    title: string;
    icon: IconDefinition;
    placeholder: string;
}

export const CARE_EVENT_KINDS: CareEventKindInfo[] = [
    { id: "repotted", label: "Repotted", title: "Repotted", icon: faTrowel, placeholder: "New pot size, soil mix…" },
    { id: "pruned", label: "Pruned", title: "Pruned", icon: faScissors, placeholder: "What was cut back…" },
    { id: "pests", label: "Pests found", title: "Pests found", icon: faBug, placeholder: "Which pest, where…" },
    { id: "treated", label: "Treated", title: "Treated", icon: faSprayCan, placeholder: "Against what, with what…" },
    { id: "propagated", label: "Propagated", title: "Propagated", icon: faLeaf, placeholder: "Cuttings, division…" },
    { id: "other", label: "Other care", title: "Care", icon: faClipboardCheck, placeholder: "What was done…" },
];

export const careEventKind = (id: string | null | undefined): CareEventKindInfo =>
    CARE_EVENT_KINDS.find((k) => k.id === id) ?? CARE_EVENT_KINDS[CARE_EVENT_KINDS.length - 1];

export interface CareEvent {
    id: number;
    kind: CareEventKind;
    note: string | null;
    happened_at: string;
}

export const logCareEvent = async (
    plantId: number,
    data: { kind: CareEventKind; note?: string; happened_at?: string },
): Promise<CareEvent> => {
    const response = await apiClient.post(`/plants/${plantId}/care_events`, data);
    return response.data;
};

export const deleteCareEvent = async (plantId: number, eventId: number): Promise<void> => {
    await apiClient.delete(`/plants/${plantId}/care_events/${eventId}`);
};
