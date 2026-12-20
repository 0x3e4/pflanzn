import apiClient from "./apiClient";

export interface SensorPlantRef {
    id: number;
    name: string;
}

/** A sensor that has reported, with its latest values (backend: GET /api/sensors). */
export interface SensorInfo {
    sensor_id: string;
    moisture: number | null;
    temperature: number | null;
    conductivity: number | null;
    battery: number | null;
    /** ISO, UTC */
    at: string;
    plants: SensorPlantRef[];
}

export interface SensorList {
    /** SENSOR_TOKEN is set, so readings can come in */
    enabled: boolean;
    sensors: SensorInfo[];
}

export interface SensorReading {
    at: string;
    moisture: number | null;
    temperature: number | null;
    conductivity: number | null;
    battery: number | null;
}

export const fetchSensors = async (): Promise<SensorList> => (await apiClient.get("/sensors")).data;

export const fetchSensorReadings = async (sensorId: string, days = 7): Promise<SensorReading[]> =>
    (await apiClient.get(`/sensors/${encodeURIComponent(sensorId)}/readings`, { params: { days } })).data;
