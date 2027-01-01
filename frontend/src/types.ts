export type Role = "VIEWER" | "OPERATOR" | "ADMIN";
export type Level = "LOW" | "MODERATE" | "HIGH" | "CRITICAL" | "UNKNOWN";
export type Connection = "ONLINE" | "STALE" | "OFFLINE" | "NEVER";
export interface Site { id: string; code: string; name: string; data_mode: "LIVE" | "SIMULATION"; timezone: string; role: Role }
export interface Me { id: string; email: string; display_name: string; sites: Site[] }
export interface Page<T> { items: T[]; next_cursor: string | null }

export interface Reading {
  device_id: string; zone_id: string | null; sensor_code: string; sensor_label: string; channel_id: string;
  metric: Metric; value_type: string; value: number | boolean | null; quality: string;
  observed_at: string | null; received_at: string | null;
  /** Hanya dikirim oleh /overview. */
  limit?: Pick<Rule, "direction" | "threshold"> | null;
}
export type Metric = "SMOKE_INDEX" | "TEMPERATURE" | "AIR_HUMIDITY" | "SOIL_MOISTURE_INDEX" | "FLAME_DETECTED" | "FLAME_INDEX";
export interface Factor { metric: Metric; value: number; severity: number; weight: number; points: number }
export interface Explanation { factors: Factor[]; missing: Metric[] }
export interface ZoneSummary {
  id: string; code: string; name: string; level: Level; score: number | null; assessed_at: string | null;
  explanation: Explanation; readings: Reading[];
}
export interface Channel {
  id: string; channel_code: string; metric: Metric; unit: string; value_type: "NUMERIC" | "BOOLEAN";
  calibration: { version?: number; raw_low?: number; raw_high?: number; note?: string };
}
export interface Sensor { id: string; sensor_code: string; model: string; label: string; active: boolean; channels: Channel[] }
export interface Actuator {
  id: string; actuator_code: string; kind: "PUMP" | "LCD"; runtime_mode: string; reported_state: string;
  reported_details: { displayed_lines?: string[]; fault?: string; feedback?: string }; reported_at: string | null;
}
export interface Device {
  id: string; device_code: string; name: string; zone_id: string | null; active: boolean; connection: Connection;
  last_seen_at: string | null; firmware_version: string | null; rssi_dbm: number | null;
  applied_config_version: number | null; desired_config_version: number; pump_max_seconds: number;
  capabilities: { lcd?: { columns: number; rows: number } }; sensors: Sensor[]; actuators: Actuator[];
}
export interface AlertItem {
  id: string; type: string; severity: string; status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED"; description: string;
  opened_at: string; resolved_at: string | null; hotspot_id: string | null; device_id: string | null; recovered?: boolean;
  events?: { event_type: string; note: string; created_at: string; actor: string }[];
}
export interface Overview {
  data_mode: string; generated_at: string; last_telemetry_at: string | null; zones: ZoneSummary[]; devices: Device[];
  alerts: { active: Record<string, number>; fires: AlertItem[]; recent: AlertItem[]; recovered: number }; hotspots: Record<string, number>;
}
export interface Rule { channel_id: string; direction: "HIGH" | "LOW" | "TRUE"; threshold: number | null; hysteresis: number | null; dwell_seconds: number }
export interface ConfigSettings {
  report_interval_seconds: number; heartbeat_interval_seconds: number; sensor_rules: Rule[];
  lcd: { mode: "AUTO" | "CUSTOM"; profiles: Record<string, string[]>; custom_lines: string[]; custom_expire_seconds: number };
}
export interface ConfigVersion {
  id: string; version: number; status: string; settings: ConfigSettings; author: string; created_at: string;
  acknowledged_at: string | null; error_reason: string | null;
}
export interface ConfigList { desired_version: number; applied_version: number | null; items: ConfigVersion[] }
export interface Command {
  id: string; device_id: string; actuator_id: string | null; command_type: string; status: string; reason: string;
  payload?: { mode?: string; duration_seconds?: number; scenario?: string }; created_at: string;
  error_reason: string | null; requested_by_name: string;
}
export interface Feature<P = Record<string, unknown>> { type: "Feature"; geometry: { type: string; coordinates: any }; properties: P }
export interface Collection<P = Record<string, unknown>> { type: "FeatureCollection"; features: Feature<P>[] }
export interface HotspotProps {
  id: string; source: string; observed_at: string; ingested_at: string; confidence_raw: string | null; frp_mw: number | null;
  verification_status: string; verification_note: string | null; stale: boolean; active: boolean; zone_id: string | null;
}
export interface AccessProps {
  id: string; name: string; verification_status: string; usable: boolean; expired: boolean; note: string;
  verified_at: string | null; expires_at: string | null;
}
export interface Layers {
  basemap: Collection; zones: Collection<{ id: string; code: string; name: string; level: Level; score: number | null; source: string }>;
  posts: Collection<{ id: string; code: string; name: string }>;
  devices: Collection<{ id: string; name: string; connection: Connection; last_seen_at: string | null; flame: boolean }>;
  hotspots: Collection<HotspotProps>; access_points: Collection<AccessProps>;
}
export interface RoutePlan {
  id: string; status: string; straight_distance_m: number; route_distance_m: number | null; duration_s: number | null;
  access_to_hotspot_m: number | null; provider: string | null; route_geometry: { type: string; coordinates: [number, number][] } | null;
  calculated_at: string; expires_at: string; error_reason: string | null; warning: string;
}
export interface Candidate { post_id: string; name: string; straight_distance_m: number; location: { coordinates: [number, number] } }
