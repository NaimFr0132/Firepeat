import { useEffect, useState } from "react";
import type { Connection, Level, Metric, Reading } from "./types";

export const LEVEL_TEXT: Record<Level, string> = { LOW: "Rendah", MODERATE: "Sedang", HIGH: "Tinggi", CRITICAL: "Kritis", UNKNOWN: "Tidak diketahui" };
export const SEVERITY_LEVEL: Record<string, Level> = { INFO: "UNKNOWN", WARNING: "MODERATE", HIGH: "HIGH", CRITICAL: "CRITICAL" };
export const SEVERITY_TEXT: Record<string, string> = { INFO: "Info", WARNING: "Waspada", HIGH: "Tinggi", CRITICAL: "Kritis" };
export const CONNECTION_TEXT: Record<Connection, string> = { ONLINE: "Online", STALE: "Terlambat", OFFLINE: "Offline", NEVER: "Belum terhubung" };
export const CONNECTION_LEVEL: Record<Connection, Level> = { ONLINE: "LOW", STALE: "MODERATE", OFFLINE: "UNKNOWN", NEVER: "UNKNOWN" };
export const METRIC: Record<Metric, { name: string; unit: string; digits: number }> = {
  SOIL_MOISTURE_INDEX: { name: "Kelembapan tanah", unit: "% relatif", digits: 0 },
  SMOKE_INDEX: { name: "Indeks asap", unit: "% relatif", digits: 0 },
  TEMPERATURE: { name: "Suhu", unit: "°C", digits: 1 },
  AIR_HUMIDITY: { name: "Kelembapan udara", unit: "% RH", digits: 0 },
  FLAME_DETECTED: { name: "Indikasi api", unit: "", digits: 0 },
  FLAME_INDEX: { name: "Indeks api", unit: "% relatif", digits: 0 },
};
export const QUALITY_TEXT: Record<string, string> = { VALID: "Valid", STALE: "Usang", MISSING: "Tidak ada data", INVALID: "Tidak valid", WARMUP: "Pemanasan" };
export const ALERT_TYPE: Record<string, string> = {
  SENSOR_THRESHOLD: "Ambang sensor", FLAME_INDICATION: "Indikasi api", HOTSPOT: "Hotspot satelit", RISK: "Skor risiko",
  DEVICE_OFFLINE: "Perangkat diam", PUMP_FAULT: "Gangguan pompa",
};
export const ALERT_STATUS: Record<string, string> = { OPEN: "Terbuka", ACKNOWLEDGED: "Ditangani", RESOLVED: "Selesai", OPENED: "Dibuka", UPDATED: "Diperbarui" };
export const COMMAND_STATUS: Record<string, string> = {
  QUEUED: "Antre", SENT: "Menunggu perangkat", APPLIED: "Dijalankan perangkat", REJECTED: "Ditolak perangkat", EXPIRED: "Tidak ada jawaban", FAILED: "Dibatalkan",
};
export const COMMAND_NAME: Record<string, string> = { PUMP_START: "Nyalakan pompa", PUMP_STOP: "Hentikan pompa", PUMP_SET_MODE: "Ganti mode", APPLY_CONFIG: "Terapkan konfigurasi", SIM_SCENARIO: "Skenario demo" };
export const MODE: Record<string, string> = { OFF: "Mati", MANUAL: "Manual", AUTO: "Otomatis" };
export const ROUTE_STATUS: Record<string, string> = { ROAD_ROUTE_OK: "Rute tersedia", NO_ACCESS: "Akses tidak dapat dipakai", NO_ROUTE: "Tidak ada rute jalan", PROVIDER_ERROR: "Layanan rute gagal", EXPIRED: "Rute kedaluwarsa, hitung ulang" };
export const REASON: Record<string, string> = {
  NO_ACK: "perangkat tidak menjawab", INTERLOCK: "pengaman lokal aktif", EXPIRED: "perintah terlambat tiba", SUPERSEDED: "digantikan versi baru",
  CANCELLED_BY_STOP: "dibatalkan oleh perintah berhenti", STALE_VERSION: "versi lama", UNSUPPORTED: "tidak didukung perangkat", INVALID_DURATION: "durasi tidak diizinkan",
};
export const VERIFY_TEXT: Record<string, string> = { UNVERIFIED: "Belum diverifikasi", CONFIRMED: "Dikonfirmasi", DISMISSED: "Bukan kebakaran", VERIFIED: "Terverifikasi", BLOCKED: "Terblokir" };
export const SOURCE_TEXT: Record<string, string> = { FIXTURE: "Data contoh", FIRMS_VIIRS: "NASA FIRMS VIIRS", FIRMS_MODIS: "NASA FIRMS MODIS" };

/** Satuan persen menempel pada angka (58% RH), satuan lain diberi spasi (34,6 °C). */
export const unitOf = (m: Metric) => (METRIC[m].unit && !METRIC[m].unit.startsWith("%") ? "\u00a0" : "") + METRIC[m].unit;

export function num(value: number, digits = 0) {
  return value.toLocaleString("id-ID", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function readingText(r: Pick<Reading, "metric" | "value">) {
  if (r.value === null) return "Tidak ada";
  if (typeof r.value === "boolean") return r.value ? "Terdeteksi" : "Tidak terdeteksi";
  return num(r.value, METRIC[r.metric].digits);
}
export function distance(m: number | null) {
  return m === null ? "Tidak ada" : m < 1000 ? `${num(m)} m` : `${num(m / 1000, 1)} km`;
}
export function minutes(s: number | null) {
  return s === null ? "Tidak ada" : s < 90 ? `${num(s)} detik` : `${num(s / 60)} menit`;
}
export function clock(iso: string | null, tz: string, withDate = true) {
  if (!iso) return "Belum ada";
  return new Date(iso).toLocaleString("id-ID", {
    timeZone: tz, ...(withDate ? { day: "numeric", month: "short" } : {}), hour: "2-digit", minute: "2-digit", second: withDate ? undefined : "2-digit", timeZoneName: "short",
  });
}
export function ago(iso: string | null, now = Date.now()) {
  if (!iso) return "belum pernah";
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 5) return "baru saja";
  if (s < 60) return `${Math.floor(s)} detik lalu`;
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
}
export function useNow(ms = 1000) {
  const [now, set] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
