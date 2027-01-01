import { useState } from "react";
import { Link } from "react-router";
import { useSession, useSite } from "../api";
import { METRIC, num, readingText, SEVERITY_LEVEL, SEVERITY_TEXT, unitOf } from "../format";
import { TimeChart, type Point } from "../Chart";
import { Icon, type IconName } from "../Icon";
import { MapCanvas } from "../MapCanvas";
import { PeatCore } from "../PeatCore";
import CountUp from "../reactbits/CountUp";
import { AlertMapLink } from "./Alerts";
import type { Layers, Metric, Overview, Reading, ZoneSummary } from "../types";
import { Ago, cn, Empty, linkButton, Loaded, Modal, Tag } from "../ui";

const ORDER = { CRITICAL: 4, HIGH: 3, UNKNOWN: 2, MODERATE: 1, LOW: 0 };
const SHOWN: Metric[] = ["SOIL_MOISTURE_INDEX", "TEMPERATURE", "AIR_HUMIDITY", "SMOKE_INDEX"];
export const soil = (readings: Reading[]) => {
  const r = readings.find((x) => x.metric === "SOIL_MOISTURE_INDEX" && x.quality === "VALID");
  return typeof r?.value === "number" ? r.value : null;
};
export function reasonText(zone: Pick<ZoneSummary, "explanation" | "level">) {
  const { factors, missing } = zone.explanation;
  if (missing.length) return `Belum bisa dinilai: ${missing.map((m) => METRIC[m].name.toLowerCase()).join(", ")} tidak punya data baru.`;
  const top = factors.filter((f) => f.points >= 5).slice(0, 2).map((f) => `${METRIC[f.metric].name.toLowerCase()} ${num(f.value, METRIC[f.metric].digits)}${unitOf(f.metric)}`);
  return top.length ? `Penyumbang terbesar: ${top.join(" dan ")}.` : "Semua indikator berada dekat kondisi aman.";
}

const ICON: Partial<Record<Metric, IconName>> = { SOIL_MOISTURE_INDEX: "soil", TEMPERATURE: "temperature", AIR_HUMIDITY: "humidity", SMOKE_INDEX: "smoke" };
/** Warna hanya menandai yang melewati batas alert; teksnya tetap terbaca tanpa warna. */
export function limitOf(r?: Reading) {
  if (!r?.limit || r.limit.threshold === null || typeof r.value !== "number" || r.quality !== "VALID") return null;
  const low = r.limit.direction === "LOW", over = low ? r.value <= r.limit.threshold : r.value >= r.limit.threshold;
  return { over, text: `${over ? (low ? "Di bawah batas" : "Di atas batas") : (low ? "Aman, batas bawah" : "Aman, batas atas")} ${num(r.limit.threshold)}` };
}
const find = (z: ZoneSummary, m: Metric) => z.readings.find((r) => r.metric === m);

function Value({ r, metric, className }: { r?: Reading; metric: Metric; className?: string }) {
  if (r?.quality !== "VALID") return <span className="font-medium text-unknown">{r?.quality === "STALE" ? "Data usang" : "Tidak ada data"}</span>;
  return <span className="whitespace-nowrap"><span className={className ?? "font-semibold"}>{readingText(r)}</span> <span className="text-[0.8125rem] text-muted">{METRIC[metric].unit}</span></span>;
}

/** Grafik kecil: 24 rata-rata berurutan, bagian kosong memutus garis. Rentang minimal 6 satuan supaya derau kecil tidak tampak seperti lonjakan. */
function Spark({ points: raw, color }: { points: Point[]; color: string }) {
  const size = Math.max(1, Math.ceil(raw.length / 24));
  const points = Array.from({ length: Math.ceil(raw.length / size) }, (_, i) => {
    const part = raw.slice(i * size, (i + 1) * size).flatMap((p) => p.avg === null ? [] : [p.avg]);
    return { avg: part.length ? part.reduce((a, b) => a + b, 0) / part.length : null };
  });
  const values = points.flatMap((p) => p.avg === null ? [] : [p.avg]);
  if (values.length < 2) return null;
  const mid = (Math.min(...values) + Math.max(...values)) / 2, span = Math.max(6, Math.max(...values) - Math.min(...values));
  let pen = "M";
  const d = points.map((p, i) => {
    if (p.avg === null) { pen = "M"; return ""; }
    const at = `${pen}${(i / (points.length - 1) * 96).toFixed(1)} ${(20 - (p.avg - mid) / span * 32).toFixed(1)}`;
    pen = "L";
    return at;
  }).join("");
  return <svg aria-hidden="true" viewBox="0 0 96 40" className="h-10 w-24 min-w-0 shrink"><path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function SensorReading({ zone, metric }: { zone: ZoneSummary; metric: Metric }) {
  const { site } = useSession();
  const [open, setOpen] = useState(false);
  const r = find(zone, metric), limit = limitOf(r), { name, unit } = METRIC[metric];
  const history = useSite<{ points: Point[] }>(r ? `/devices/${r.device_id}/readings?channel_id=${r.channel_id}&hours=0.5` : null);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="group -mx-2 flex min-w-0 flex-col gap-2 rounded-md p-2 text-left transition-colors hover:bg-button active:bg-moss-soft">
        <span className="flex items-center gap-2 text-sm text-muted group-hover:text-ink"><Icon name={ICON[metric]!} />{name}</span>
        <span className="flex w-full flex-wrap items-end justify-between gap-x-2"><Value r={r} metric={metric} className="text-[25px] leading-tight font-semibold tracking-[-0.03em] sm:text-[clamp(27px,2.3vw,42px)]" /><Spark points={history.data?.points ?? []} color={limit?.over ? "var(--critical)" : "var(--muted)"} /></span>
        {limit && <span className={cn("text-sm", limit.over ? "font-semibold text-critical" : "text-muted")}>{limit.text}</span>}
      </button>
      <Modal open={open} onOpenChange={setOpen} title={`${name}, ${zone.name}`} description="30 menit terakhir. Garis yang terputus berarti tidak ada data valid.">
        <p className="mb-3"><Value r={r} metric={metric} className="text-3xl font-semibold" />{r?.observed_at && <span className="block text-[0.8125rem] text-muted">Diukur <Ago at={r.observed_at} />, {r.sensor_label}</span>}</p>
        {r ? <Loaded query={history}>{(h) => h.points.some((p) => p.avg !== null) ? <TimeChart points={h.points} unit={unit} tz={site.timezone} height={220} label={`Grafik ${name} 30 menit terakhir`} /> : <Empty title="Tidak ada data valid 30 menit terakhir" />}</Loaded> : <Empty title="Zona ini belum memiliki sensor tersebut" />}
        <Link to="/monitoring" className={`${linkButton()} mt-4`}>Buka riwayat lengkap</Link>
      </Modal>
    </>
  );
}

function RiskSummary({ zone }: { zone: ZoneSummary }) {
  const [info, setInfo] = useState(false);
  return (
    <section aria-labelledby="fokus" className="panel grid min-w-0 content-center">
      <div className="grid grid-cols-[minmax(0,1fr)_38%] gap-3">
        <div className="min-w-0">
          <p className="-mt-2.5 flex items-center text-sm text-muted">{zone.level === "UNKNOWN" ? "Perlu diperiksa lebih dulu" : "Risiko tertinggi"}
            <button type="button" aria-label="Tentang skor ini" title="Tentang skor ini" onClick={() => setInfo(true)} className="grid size-11 place-items-center rounded-md hover:text-ink"><Icon name="info" /></button></p>
          <h2 id="fokus" className="text-[22px] sm:text-[clamp(23px,2vw,36px)]">{zone.name}</h2>
          {zone.score !== null && <p className="mt-2 text-[clamp(56px,5.15vw,87px)] leading-none font-semibold tracking-[-0.065em]"><CountUp key={zone.id} to={Math.round(zone.score)} from={Math.round(zone.score)} duration={0.8} /><span className="ml-2 text-base font-normal tracking-normal text-muted">/ 100</span></p>}
          <Tag level={zone.level} className="mt-2 text-lg" />
        </div>
        <PeatCore value={soil(zone.readings)} className="max-h-60 w-full self-center" />
      </div>
      {zone.level === "UNKNOWN" && <p className="mt-5">{reasonText(zone)}</p>}
      <Modal open={info} onOpenChange={setInfo} title="Tentang skor ini">
        <div className="mt-3 grid gap-3">
          <p>Skor dihitung dari aturan berbobot, bukan machine learning, dan bukan ramalan. Terakhir dinilai <Ago at={zone.assessed_at} />.</p>
          <p>{reasonText(zone)} Skor memakai nilai saat dihitung, jadi bisa sedikit berbeda dari Sensor langsung.</p>
          <p>Ketinggian cairan pada indikator menunjukkan indeks kelembapan tanah relatif, bukan tinggi muka air.</p>
          <Link to="/prediction" className={`${linkButton()} justify-self-start`}>Lihat cara penilaian</Link>
        </div>
      </Modal>
    </section>
  );
}

function ZoneTable({ zones }: { zones: ZoneSummary[] }) {
  const [id, setId] = useState("");
  const zone = zones.find((z) => z.id === id);
  return (
    <div>
      <table aria-labelledby="zona" className="w-full text-left">
        <thead className="text-[0.8125rem] text-muted"><tr>{["Zona", "Risiko", "Skor"].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-medium last:pr-0 last:text-right">{h}</th>)}</tr></thead>
        <tbody>{zones.map((z) => (
          <tr key={z.id} className="border-t border-line">
            <th scope="row" className="h-[53px] pr-3 font-semibold"><button type="button" aria-haspopup="dialog" onClick={() => setId(z.id)} className="min-h-11 text-left wrap-anywhere underline decoration-control underline-offset-4 hover:text-moss">{z.name}</button></th>
            <td className="pr-3"><Tag level={z.level} /></td>
            <td className="text-right font-semibold">{z.score === null ? <span className="font-medium text-unknown">Tidak ada</span> : num(z.score)}</td>
          </tr>
        ))}</tbody>
      </table>
      <Modal open={!!zone} onOpenChange={() => setId("")} title={zone?.name ?? ""}>
        {zone && <>
          <div className="mt-3 grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-5">
            <PeatCore compact value={soil(zone.readings)} className="w-full" />
            <div><p className="text-5xl font-semibold tracking-[-0.05em]">{zone.score === null ? "" : num(zone.score)}{zone.score !== null && <span className="ml-1 text-base font-normal tracking-normal text-muted">/ 100</span>}</p><Tag level={zone.level} className="mt-2" /><p className="mt-3 text-sm">{reasonText(zone)}</p></div>
          </div>
          <dl className="mt-4 divide-y divide-line">{SHOWN.map((m) => <div key={m} className="flex justify-between gap-3 py-2.5"><dt className="text-muted">{METRIC[m].name}</dt><dd><Value metric={m} r={find(zone, m)} /></dd></div>)}</dl>
          <Link to="/prediction" className={`${linkButton()} mt-4`}>Lihat skor risiko</Link>
        </>}
      </Modal>
    </div>
  );
}

/** Pertanyaan pertama operator: apakah ada kebakaran, dan apa yang harus dilakukan. */
function FireStatus({ data }: { data: Overview }) {
  const { fires } = data.alerts, [fire] = fires;
  const online = data.devices.filter((d) => d.connection === "ONLINE").length, total = data.devices.length;
  const nodes = <Link to="/iot" className={linkButton()}>{online} dari {total} node online</Link>;
  if (fire) return (
    <section aria-label="Status kebakaran" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md bg-[color-mix(in_srgb,var(--critical)_11%,var(--raised))] px-5 py-4">
      <div className="min-w-0 basis-80 grow">
        <h2 className="text-xl text-critical">{fires.length > 1 ? `${fires.length} indikasi kebakaran aktif` : "Indikasi kebakaran aktif"}</h2>
        <p className="mt-1">{fire.description} <span className="text-sm text-muted">Dibuka <Ago at={fire.opened_at} />.</span></p>
      </div>
      <div className="flex flex-wrap items-center gap-2"><AlertMapLink alert={fire} />{fires.length > 1 && <Link to="/alerts" className={linkButton()}>Lihat semua</Link>}{nodes}</div>
    </section>
  );
  return (
    <section aria-label="Status kebakaran" className="panel flex flex-wrap items-center justify-between gap-x-6">
      <p className="text-lg font-semibold">{online ? <span className="text-low">Tidak ada kebakaran aktif</span> : <span className="text-unknown">Status api tidak diketahui, tidak ada node online</span>}</p>
      {nodes}
    </section>
  );
}

export function OverviewPage() {
  const { site } = useSession();
  const overview = useSite<Overview>("/overview");
  const layers = useSite<Layers>("/gis/layers");
  return (
    <>
      <Loaded query={overview}>{(data) => {
        const zones = [...data.zones].sort((a, b) => ORDER[b.level] - ORDER[a.level] || (b.score ?? 0) - (a.score ?? 0));
        const focus = zones[0];
        const newest = focus?.readings.map((r) => r.observed_at).filter((t): t is string => !!t).sort().at(-1) ?? null;
        if (!focus) return (
          <Empty title={`${site.name} belum memiliki zona`}>
            <p>Tambahkan zona, pos, dan node. Setelah node mengirim data, kondisinya muncul di sini.</p>
            <Link to="/iot" className={`${linkButton("primary")} mt-4`}>Buka perangkat IoT</Link>
          </Empty>
        );
        const active = Object.values(data.alerts.active).reduce((a, b) => a + b, 0);
        const spots = (data.hotspots.UNVERIFIED ?? 0) + (data.hotspots.CONFIRMED ?? 0);
        return (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-(--gap)">
            <FireStatus data={data} />
            <div className="grid grid-cols-1 gap-(--gap) md:grid-cols-2 min-[911px]:grid-cols-[0.9fr_1.1fr]">
              <RiskSummary zone={focus} />
              <section aria-label="Peta ringkas" className="panel flex min-w-0 flex-col">
                <Loaded query={layers}>{(l) => <MapCanvas layers={l} visible={{ access_points: false }} interactive={false} label="Peta ringkas zona, pos, node, dan hotspot" className="min-h-52 flex-1 rounded-md md:min-h-[clamp(240px,18vw,320px)]" />}</Loaded>
                <p className="flex flex-wrap items-center justify-between gap-x-3 text-sm"><span className="text-muted">{spots ? `${spots} hotspot, ${data.hotspots.UNVERIFIED ?? 0} belum diverifikasi` : "Tidak ada hotspot tercatat"}</span><Link to="/gis" className="flex min-h-11 items-center font-semibold text-moss underline-offset-4 hover:underline">Buka peta lengkap</Link></p>
              </section>
            </div>

            <section aria-labelledby="sensor" className="panel min-w-0">
              <div className="mb-3 flex flex-col gap-y-1 sm:flex-row sm:items-baseline sm:justify-between"><h2 id="sensor" className="text-[1.1875rem]">Sensor langsung</h2><p className="text-[0.8125rem] text-muted">{focus.name}, diukur <Ago at={newest} /></p></div>
              <div className="grid grid-cols-2 gap-x-5 gap-y-2 sm:gap-x-(--gap) min-[911px]:grid-cols-4">{SHOWN.map((m) => <SensorReading key={m} zone={focus} metric={m} />)}</div>
            </section>

            <div className="grid grid-cols-[minmax(0,1fr)] gap-(--gap) min-[911px]:grid-cols-2">
              <section aria-labelledby="zona" className="panel min-w-0">
                <div className="mb-1 flex items-center justify-between gap-3"><h2 id="zona" className="text-[1.1875rem]">Semua zona</h2><Link to="/prediction" className={cn(linkButton(), "-mr-4")}>Lihat skor</Link></div>
                <ZoneTable zones={zones} />
              </section>
              <section aria-labelledby="lain" className="panel min-w-0">
                <div className="mb-1 flex items-center justify-between gap-3"><h2 id="lain" className="text-[1.1875rem]">Alert lain</h2>
                <Link to="/alerts" className={cn(linkButton(), "-mr-4")}>Lihat semua{active > 0 && ` (${active})`}</Link></div>
                {data.alerts.recent.length === 0 ? <p className="border-t border-line py-3 mt-10">Tidak ada alert lain yang masih berlangsung.</p> : (
                  <table aria-labelledby="lain" className="w-full table-fixed text-left">
                    <thead className="text-[0.8125rem] text-muted"><tr><th scope="col" className="w-20 py-2 font-medium">Tingkat</th><th scope="col" className="py-2 pr-3 font-medium">Kejadian</th><th scope="col" className="w-28 py-2 text-right font-medium">Dibuka</th></tr></thead>
                    <tbody>{data.alerts.recent.map((a) => (
                      <tr key={a.id} className="border-t border-line">
                        <td className="h-[53px]"><Tag level={SEVERITY_LEVEL[a.severity]}>{SEVERITY_TEXT[a.severity]}</Tag></td>
                        <td className="pr-3"><span className="line-clamp-2 text-[0.9375rem] leading-tight" title={a.description}>{a.description}</span></td>
                        <td className="text-right text-sm text-muted"><Ago at={a.opened_at} /></td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
                {data.alerts.recovered > 0 && <p className="border-t border-line pt-3 text-sm text-muted">{data.alerts.recovered} alert lama sudah normal, tinggal diselesaikan.</p>}
              </section>
            </div>
          </div>
        );
      }}</Loaded>
    </>
  );
}
