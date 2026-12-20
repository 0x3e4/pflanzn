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
    /** In winter (config.winterMonths) this interval instead; null = the same all year. */
    winter_watering_interval_days?: number | null;
    /** "Soil still moist": not due before this local day (YYYY-MM-DD). */
    watering_snoozed_until?: string | null;
    fertilizing_interval_days?: number | null;
    /** Keep fertilizing in winter; by default the schedule pauses then. */
    fertilize_in_winter?: boolean | null;
    /** Toxic when eaten; null = not known. */
    toxic_to_pets?: boolean | null;
    toxic_to_people?: boolean | null;
    /** Soil moisture sensor in the pot (the id it reports with); null = none. */
    sensor_id?: string | null;
    /** With a sensor: water when the soil moisture drops below this %. */
    moisture_min?: number | null;
    /** The sensor's latest reading in % and when (ISO, UTC); ignored when older than a day. */
    moisture?: number | null;
    moisture_at?: string | null;
    /** The latest care event of each kind ("repotted", "pruned", …), ISO in TZ */
    last_care?: Record<string, string>;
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
    activity_type: "watering" | "fertilizing" | "care_event" | "care_advice" | "image_upload" | "note";
    activity_data: any;
    timestamp: string;
}
