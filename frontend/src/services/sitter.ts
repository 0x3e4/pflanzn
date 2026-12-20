import axios from "axios";
import apiClient from "./apiClient";
import { WateringAmount } from "./wateringAmount";

// ── Managing links (members) ────────────────────────────────────────────────

export interface SitterLink {
    id: number;
    token: string;
    name: string;
    message: string | null;
    /** UTC ISO */
    expires_at: string;
    created_at: string;
    last_used_at: string | null;
    created_by: string | null;
}

export const fetchSitterLinks = async (): Promise<SitterLink[]> => (await apiClient.get("/sitter-links")).data;

export const createSitterLink = async (data: {
    name: string;
    /** YYYY-MM-DD, the last day it works */
    until: string;
    message?: string;
}): Promise<SitterLink> => (await apiClient.post("/sitter-links", data)).data;

export const deleteSitterLink = async (id: number): Promise<void> => {
    await apiClient.delete(`/sitter-links/${id}`);
};

export const sitterUrl = (token: string) => `${window.location.origin}/sitter/${token}`;

// ── The sitter's page: no account, no app session, so plain axios ───────────

export interface SitterPlant {
    id: number;
    name: string;
    species: string | null;
    amount: WateringAmount | null;
    interval_days: number | null;
    days_until_due: number;
    needs_water: boolean;
    postponed: boolean;
    last_watered: string | null;
    outdoor: boolean;
    room: string | null;
    floor_plan: string | null;
    toxic_to_pets: boolean | null;
    has_photo: boolean;
}

export interface SitterView {
    name: string;
    message: string | null;
    expires_at: string;
    timezone: string;
    plants: SitterPlant[];
}

const sitterApi = axios.create({ baseURL: "/api/sitter", timeout: 20000 });

export const fetchSitterView = async (token: string): Promise<SitterView> =>
    (await sitterApi.get(`/${encodeURIComponent(token)}`)).data;

export const sitterPhotoUrl = (token: string, plantId: number) =>
    `/api/sitter/${encodeURIComponent(token)}/photo/${plantId}`;

export const sitterWater = async (token: string, plantIds: number[]): Promise<void> => {
    await sitterApi.post(`/${encodeURIComponent(token)}/water`, { plant_ids: plantIds });
};

export const sitterPostpone = async (token: string, plantId: number): Promise<void> => {
    await sitterApi.post(`/${encodeURIComponent(token)}/postpone`, { plant_id: plantId });
};

export const sitterNote = async (token: string, plantId: number, text: string): Promise<void> => {
    await sitterApi.post(`/${encodeURIComponent(token)}/note`, { plant_id: plantId, text });
};

/** The server's message ("This sitter link has expired.") or a fallback. */
export const sitterError = (err: unknown, fallback: string): string =>
    (axios.isAxiosError(err) && typeof err.response?.data?.detail === "string" && err.response.data.detail) || fallback;
