import { useState } from "react";
import { useCan, useSession, useSite } from "../api";
import { clock, COMMAND_NAME, COMMAND_STATUS, MODE, REASON, ROUTE_STATUS, VERIFY_TEXT } from "../format";
import type { Page } from "../types";
import { Button, Empty, Field, Input, Loaded, Panel, Select, useToast } from "../ui";

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function ReportsPage() {
  const { site } = useSession();
  const zones = useSite<Page<{ id: string; name: string }>>("/zones");
  const [from, setFrom] = useState(() => local(new Date(Date.now() - 86400_000)));
  const [to, setTo] = useState(() => local(new Date()));
  const [zone, setZone] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const span = Date.parse(to) - Date.parse(from);
  const error = !(span > 0) ? "Waktu akhir harus setelah waktu awal" : span > 31 * 86400_000 ? "Rentang maksimal 31 hari" : "";
  async function download() {
    setBusy(true);
    try {
      const q = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), ...(zone && { zone_id: zone }) });
      const r = await fetch(`/api/v1/sites/${site.id}/reports/readings.csv?${q}`);
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? "Laporan gagal dibuat");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob());
      a.download = r.headers.get("Content-Disposition")?.match(/filename="(.+)"/)?.[1] ?? "firepeat.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      toast("File CSV diunduh");
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="grid gap-(--gap)">
        <Panel title="Bacaan sensor" note="CSV berisi satuan, mutu data, sumber, serta waktu pengamatan dan penerimaan dalam UTC.">
          <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
            <Field label="Dari">{(p) => <Input {...p} type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
            <Field label="Sampai" error={error || undefined}>{(p) => <Input {...p} type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
            <Field label="Zona">{(p) => <Select {...p} value={zone} onChange={(e) => setZone(e.target.value)}><option value="">Semua zona</option>{zones.data?.items.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</Select>}</Field>
            <Button kind="primary" className="lg:mt-7" busy={busy} disabled={!!error} onClick={download}>Unduh CSV</Button>
          </div>
        </Panel>
        {useCan("ADMIN") && <Audit />}
      </div>
    </>
  );
}

const ACTION: Record<string, string> = {
  ALERT_ACKNOWLEDGED: "Alert ditangani", ALERT_RESOLVED: "Alert diselesaikan", MEMBER_CREATED: "Pengguna ditambahkan", MEMBER_REMOVED: "Pengguna dihapus", ROLE_CHANGED: "Peran diubah",
  CONFIG_DRAFTED: "Draf konfigurasi dibuat", CONFIG_PUBLISHED: "Konfigurasi dikirim", HOTSPOT_SYNC: "Hotspot dimuat", HOTSPOT_REVIEWED: "Hotspot diverifikasi",
  ACCESS_DELETED: "Titik akses dihapus", ZONE_DELETED: "Zona dihapus", POST_DELETED: "Pos dihapus", DEVICE_DELETED: "Node dihapus", ACCESS_CREATED: "Titik akses ditambahkan", ACCESS_UPDATED: "Titik akses diubah", ACCESS_VERIFICATION: "Titik akses diverifikasi", ROUTE_CALCULATED: "Rute dihitung",
  ZONE_CREATED: "Zona ditambahkan", ZONE_UPDATED: "Zona diubah", POST_CREATED: "Pos ditambahkan", POST_UPDATED: "Pos diubah", DEVICE_CREATED: "Node ditambahkan", DEVICE_UPDATED: "Node diubah",
  SENSOR_CREATED: "Sensor ditambahkan", SENSOR_UPDATED: "Sensor diubah", ACTUATOR_CREATED: "Aktuator ditambahkan",
};
const DETAIL: Record<string, string> = {
  note: "catatan", reason: "alasan", version: "versi", before: "sebelum", after: "sesudah", role: "peran", code: "kode", name: "nama", received: "data diterima", moved: "dipindahkan", active: "aktif",
  mode: "mode", duration_seconds: "durasi (detik)", scenario: "skenario", zone_id: "zona", calibration: "kalibrasi",
};
const ORDER = Object.keys(DETAIL); // JSONB tidak menjaga urutan kunci
const VALUE: Record<string, string> = { ...VERIFY_TEXT, ...ROUTE_STATUS, ...REASON, ...MODE, VIEWER: "Viewer", OPERATOR: "Operator", ADMIN: "Admin", normal: "normal", dry_soil: "tanah mengering", flame_alert: "indikasi api", offline: "node mati" };
function actionText(action: string) {
  if (action.startsWith("COMMAND_")) return COMMAND_NAME[action.slice(8)] ?? action;
  if (action.startsWith("DEVICE_ACK_")) return `Jawaban perangkat: ${COMMAND_STATUS[action.slice(11)] ?? action.slice(11)}`;
  return ACTION[action] ?? action;
}
function detailText(details: Record<string, unknown>): string {
  return Object.entries(details).filter(([, v]) => v !== null && v !== "").sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b)).map(([k, v]) =>
    k === "payload" ? detailText(v as Record<string, unknown>)
      : `${DETAIL[k] ?? k}: ${typeof v === "boolean" ? (v ? "ya" : "tidak") : typeof v === "object" ? JSON.stringify(v) : VALUE[String(v)] ?? v}`).filter(Boolean).join(", ");
}

function Audit() {
  const { site } = useSession();
  const [pages, setPages] = useState<string[]>([]);
  const before = pages.at(-1);
  const query = useSite<Page<{ id: string; action: string; actor: string; created_at: string; details: Record<string, unknown> }>>(`/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`);
  return (
    <Panel title="Log tindakan" note="Setiap perubahan pengaturan, peran, verifikasi, dan perintah. Tidak dapat diedit.">
      <Loaded query={query}>{(data) => data.items.length === 0 ? <Empty title="Belum ada tindakan tercatat" /> : (
        <>
          <div className="overflow-x-auto"><table className="w-full min-w-[44rem] text-left"><thead className="text-sm text-muted"><tr>{["Waktu", "Pelaku", "Tindakan", "Rincian"].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((a) => <tr key={a.id}><td className="py-2 pr-4 align-top whitespace-nowrap">{clock(a.created_at, site.timezone)}</td><td className="py-2 pr-4 align-top whitespace-nowrap">{a.actor}</td><td className="py-2 pr-4 align-top font-medium">{actionText(a.action)}</td><td className="py-2 align-top text-sm leading-6 break-words text-muted">{detailText(a.details)}</td></tr>)}</tbody></table></div>
          <div className="mt-4 flex gap-2"><Button disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>Lebih baru</Button><Button disabled={!data.next_cursor} onClick={() => setPages([...pages, data.next_cursor!])}>Lebih lama</Button></div>
        </>
      )}</Loaded>
    </Panel>
  );
}
