import { useState } from "react";
import { useSession, useSite } from "../api";
import { TimeChart, type Point } from "../Chart";
import { clock, CONNECTION_LEVEL, CONNECTION_TEXT, METRIC, num, QUALITY_TEXT, readingText } from "../format";
import { limitOf } from "./Overview";
import type { ConfigList, Connection, Device, Page, Reading } from "../types";
import { Ago, cn, Empty, Field, Loaded, Select, Tag } from "../ui";

const RANGE: Partial<Record<string, [number, number]>> = { SOIL_MOISTURE_INDEX: [0, 100], AIR_HUMIDITY: [0, 100], SMOKE_INDEX: [0, 100], FLAME_DETECTED: [0, 1] };
const HOURS: [string, string][] = [["0.25", "15 menit"], ["1", "1 jam"], ["6", "6 jam"], ["24", "24 jam"], ["168", "7 hari"]];

export function MonitoringPage() {
  const devices = useSite<Page<Device>>("/devices");
  return (
    <>
      <Loaded query={devices}>{({ items }) => items.length ? <Node devices={items} /> : <Empty title="Belum ada node">Admin dapat mendaftarkan node di halaman Perangkat IoT.</Empty>}</Loaded>
    </>
  );
}

function Node({ devices }: { devices: Device[] }) {
  const { site } = useSession();
  const [id, setId] = useState(devices[0].id);
  const [channel, setChannel] = useState("");
  const [hours, setHours] = useState("1");
  const device = devices.find((d) => d.id === id) ?? devices[0];
  const latest = useSite<{ connection: Connection; last_seen_at: string | null; readings: Reading[] }>(`/devices/${device.id}/readings/latest`);
  const channels = device.sensors.flatMap((s) => s.channels.map((c) => ({ ...c, sensor: s })));
  const current = channels.find((c) => c.id === channel) ?? channels.find((c) => c.metric === "SOIL_MOISTURE_INDEX") ?? channels[0];
  const history = useSite<{ points: Point[]; bucket_seconds: number }>(current ? `/devices/${device.id}/readings?channel_id=${current.id}&hours=${hours}` : null);
  const configs = useSite<ConfigList>(`/devices/${device.id}/configs`);
  const rules = configs.data?.items.find((c) => c.version === configs.data.applied_version)?.settings.sensor_rules ?? [];
  const rule = rules.find((r) => r.channel_id === current?.id);
  const meta = current && METRIC[current.metric];

  return (
    <div className="grid gap-(--gap) lg:grid-cols-[21rem_minmax(0,1fr)]">
      <div className="grid content-start gap-4">
        <Field label="Node">{(p) => <Select {...p} value={device.id} onChange={(e) => { setId(e.target.value); setChannel(""); }}>{devices.map((d) => <option key={d.id} value={d.id}>{d.name}{d.active ? "" : " (nonaktif)"}</option>)}</Select>}</Field>
        <Loaded query={latest}>{(data) => (
          <>
            <p className="flex flex-wrap items-center gap-2"><Tag level={CONNECTION_LEVEL[data.connection]}>{CONNECTION_TEXT[data.connection]}</Tag><span className="text-sm text-muted">Kabar terakhir <Ago at={data.last_seen_at} /></span></p>
            {data.readings.length === 0 ? <Empty title="Node ini belum memiliki sensor" /> : (
              <ul>
                {data.readings.map((r) => ({ ...r, limit: rules.find((x) => x.channel_id === r.channel_id) })).map((r) => [r, limitOf(r)] as const).map(([r, limit]) => (
                  <li key={r.channel_id}>
                    <button type="button" aria-pressed={r.channel_id === current?.id} onClick={() => setChannel(r.channel_id)}
                      className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-3 py-3 text-left hover:bg-moss-soft active:bg-line", r.channel_id === current?.id && "bg-moss-soft")}>
                      <span className={r.channel_id === current?.id ? "font-semibold underline underline-offset-4" : "font-medium"}>{METRIC[r.metric].name}</span>
                      <span className={cn("text-right font-semibold", typeof r.value === "number" ? "text-2xl" : "text-base", r.quality !== "VALID" && "text-unknown", (r.value === true || limit?.over) && "text-critical")}>{readingText(r)} {r.value !== null && <span className="text-sm font-normal text-muted">{METRIC[r.metric].unit}</span>}</span>
                      <span className="text-sm text-muted">{r.sensor_label}</span>
                      <span className={cn("text-right text-sm", limit?.over ? "font-semibold text-critical" : "text-muted")}>{r.quality !== "VALID" ? <>{QUALITY_TEXT[r.quality]}, <Ago at={r.observed_at} /></> : limit?.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}</Loaded>
      </div>

      {current && meta && (
        <section aria-labelledby="riwayat" className="panel min-w-0">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div><h2 id="riwayat" className="text-2xl">{meta.name}</h2><p className="text-muted">{current.sensor.label}, {device.name}{meta.unit && `, satuan ${meta.unit}`}</p></div>
            <Field label="Rentang">{(p) => <Select {...p} value={hours} onChange={(e) => setHours(e.target.value)}>{HOURS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select>}</Field>
          </div>
          <div className="mt-4">
            <Loaded query={history}>{(h) => {
              const valid = h.points.filter((p) => p.avg !== null);
              if (!valid.length) return <Empty title="Tidak ada data valid pada rentang ini">Pilih rentang lebih panjang, atau periksa koneksi node.</Empty>;
              const low = Math.min(...valid.map((p) => p.min ?? p.avg!)), high = Math.max(...valid.map((p) => p.max ?? p.avg!));
              const gaps = h.points.length - valid.length;
              return (
                <>
                  <TimeChart points={h.points} unit={meta.unit} tz={site.timezone} limit={rule?.threshold} range={RANGE[current.metric]} binary={current.value_type === "BOOLEAN"} height={380}
                    label={`Grafik ${meta.name}, terendah ${num(low, 1)}, tertinggi ${num(high, 1)} ${meta.unit}`} />
                  <p className="mt-3 text-sm text-muted">
                    {current.value_type === "NUMERIC" && `Terendah ${num(low, 1)}, tertinggi ${num(high, 1)} ${meta.unit}. `}
                    {gaps > 0 && `${gaps} dari ${h.points.length} titik kosong.`}
                  </p>
                  <details className="text-sm text-muted"><summary className="min-h-11 py-2.5 hover:underline">Cara membaca grafik ini</summary>
                    <p className="max-w-[80ch]">Setiap titik merangkum {h.bucket_seconds < 120 ? `${h.bucket_seconds} detik` : `${num(h.bucket_seconds / 60)} menit`}; area di sekitar garis adalah nilai minimum dan maksimum. Garis yang terputus berarti tidak ada data valid.
                      {current.calibration.version && ` Kalibrasi versi ${current.calibration.version}: ${current.calibration.note}. Angka ini relatif, bukan konsentrasi gas atau kadar air volumetrik.`} Diterima server {clock(latest.data?.readings.find((r) => r.channel_id === current.id)?.received_at ?? null, site.timezone)}.</p>
                  </details>
                </>
              );
            }}</Loaded>
          </div>
        </section>
      )}
    </div>
  );
}
