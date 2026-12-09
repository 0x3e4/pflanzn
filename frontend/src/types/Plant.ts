import { WateringAmount } from "../services/wateringAmount";
import { Tag } from "./Tag";

export interface Plant {
    id: number;
    name: string;
    species: string;
    description: string | null;
    last_watered: Date;
    last_fertilized: Date;
    waterings: PlantWatering[];
    fertilizings: PlantFertilizing[];
    care_advice: PlantCareAdvice[];
    notes: PlantNote[];
    tags: Tag[];
    images: PlantImage[];
    is_archived: boolean;
    archive_reason: string;
    is_outdoor: boolean;
    reaches_rain: boolean;
    weather_config_id: number | null;
    watering_interval_days: number | null;
    /** How much it usually gets per watering; null = not set. */
    watering_amount: WateringAmount | null;
    /** Only in list responses (GET /plants/?summary=true), where the history lists are empty. */
    watering_count?: number;
    fertilizing_count?: number;
}

export interface PlantImage {
    id: number;
    image_path: string;
    uploaded_at: string;
}

export interface PlantWatering {
    id: number;
    watered_at: string;
    /** By hand: how much was given. */
    amount?: WateringAmount | null;
    /** By the weather check: all precipitation in mm of water, and the snow part in cm. */
    rainfall_mm?: number | null;
    snowfall_cm?: number | null;
}

export interface PlantFertilizing {
    id: number;
    fertilized_at: string;
}

export interface PlantCareAdvice {
    id: number;
    advice_text: string;
    generated_at: string;
}

export interface PlantNote {
    id: number;
    note_text: string;
    created_at: string;
    // Set: the note is a reminder for that moment (UTC ISO); reminded_at once it was sent.
    remind_at?: string | null;
    reminded_at?: string | null;
}

export interface PlantActivity {
    id: string;
    plant_id: number;
    plant_name: string;
    activity_type: "watering" | "fertilizing" | "care_advice" | "image_upload" | "note";
    activity_data: any;
    timestamp: string;
}
