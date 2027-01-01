import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { DirectResponse, SyncHotspots } from "./DirectResponse";
import { useCan, useSession, useSite, useSiteAction } from "../api";
import { clock, CONNECTION_TEXT, METRIC, num, readingText, SOURCE_TEXT, VERIFY_TEXT, unitOf } from "../format";
import { MapCanvas, SYMBOL, type Kind, type Picked } from "../MapCanvas";
import { RegionPicker, type Region } from "../RegionPicker";
import { PeatCore } from "../PeatCore";
import type { AccessProps, HotspotProps, Layers, Overview } from "../types";
import { Ago, Button, cn, Field, FormDialog, linkButton, Loaded, Select, Tag } from "../ui";

import { AddPlace, type Draft, type PlaceKind } from "./AddPlace";
import { LcdScreen } from "./Iot";
import { soil } from "./Overview";

const LAYER: [Kind, string][] = [["zones", "Zona gambut"], ["posts", "Pos pemantau"], ["devices", "Node sensor"], ["hotspots", "Hotspot satelit"], ["access_points", "Titik akses"]];
const Legend = ({ kind }: { kind: Kind }) => kind === "zones"
  // Bidang tak beraturan, bukan kotak, supaya tidak dikira kotak centang kedua.
  ? <svg aria-hidden="true" width="24" height="20" viewBox="0 0 24 20"><path d="M2 8l7-6 8 2 5 6-4 7-9 1-6-3z" fill="var(--low)" fillOpacity="0.3" stroke="var(--low)" strokeWidth="2" strokeLinejoin="round" /></svg>
  : <svg aria-hidden="true" width="20" height="20" viewBox="0 0 22 22" style={{ "--c": kind === "devices" ? "var(--water)" : kind === "hotspots" ? "var(--high)" : "var(--low)" } as object} dangerouslySetInnerHTML={{ __html: SYMBOL[kind] }} />;

export function GisPage() {
  const [params] = useSearchParams();
  const query = useSite<Layers>("/gis/layers");
  const [visible, setVisible] = useState<Partial<Record<Kind, boolean>>>({});
  const [period, setPeriod] = useState("all");
  const [source, setSource] = useState("");
  const [picked, setPicked] = useState<Picked | null>(null);
  const [tilt, setTilt] = useState(false);
  const [adding, setAdding] = useState<PlaceKind | null>(null);
  const [draft, setDraft] = useState<Draft>([]);
  const [region, setRegion] = useState<Region | null>(null);
  const admin = useCan("ADMIN");
  if (params.has("response")) return <Loaded query={query}>{(all) => <DirectResponse layers={all} />}</Loaded>;
  return (
    <Loaded query={query}>{(all) => {
      const limit = period === "all" ? 0 : Date.now() - Number(period) * 3600_000;
      const layers = { ...all, hotspots: { ...all.hotspots, features: all.hotspots.features.filter((f) => Date.parse(f.properties.observed_at) >= limit && (!source || f.properties.source === source)) } };
      return (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="min-w-0 grow basis-52 md:max-w-sm"><RegionPicker value={region} onChange={setRegion} /></div>
            <div role="group" aria-label="Tampilan peta" className="flex">
              {([[false, "2D"], [true, "3D"]] as const).map(([v, t]) => <Button key={t} aria-pressed={tilt === v} onClick={() => setTilt(v)} className={cn(tilt === v && "bg-moss-soft underline underline-offset-4")}>{t}</Button>)}
            </div>
            {admin && <Button kind="primary" className="md:ml-auto" disabled={adding !== null} onClick={() => { setAdding("posts"); setDraft([]); }}>Tambah lokasi</Button>}
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-x-7">
            <div className="min-w-0">
              <div className="relative">
                {region && <Button className="absolute top-3 left-3 z-10 bg-raised shadow-lg" onClick={() => setRegion(null)}>Kembali ke lokasi perangkat</Button>}
                <MapCanvas country region={region} tilt={tilt} draft={draft} onDraw={adding ? (at) => setDraft((d) => adding === "zones" ? [...d, at] : [at]) : undefined} layers={layers} visible={visible} picked={picked} onPick={setPicked} label="Peta interaktif" className="h-[52dvh] min-h-80 rounded-md lg:h-[calc(100dvh-15.5rem)]" />
              </div>
              {tilt && <p className="mt-3 text-sm text-muted">Seret dengan tombol kanan mouse, atau seret kompas, untuk memutar. Bentuk gunung hanya tersedia di sekitar Gunung Lawu, tingginya dilebihkan 1,4 kali.</p>}
              <details className="mt-1 text-sm text-muted"><summary className="min-h-11 py-2.5 hover:underline">Sumber data peta</summary>
                <p className="max-w-[80ch] pb-2">Garis batas daerah disederhanakan, hanya untuk orientasi. Sumber: OpenStreetMap 2017 dan BPS 2020 melalui geoBoundaries (CC BY 3.0 IGO). Daftar berisi 34 provinsi, sebelum pemekaran Papua 2022. Elevasi: Terrain Tiles (Mapzen), antara lain dari SRTM.</p>
              </details>
            </div>
            <aside className="grid min-w-0 gap-6">
              <div aria-live="polite">{adding
                ? <AddPlace kind={adding} setKind={setAdding} draft={draft} setDraft={setDraft} onClose={(saved) => { setAdding(null); setDraft([]); if (saved) setPicked(saved); }} />
                : <Detail layers={layers} picked={picked} setPicked={setPicked} filter={all.hotspots.features.length > 0 && <div className="mb-2 grid grid-cols-2 gap-3">
                    <Field label="Hotspot teramati">{(p) => <Select {...p} value={period} onChange={(e) => setPeriod(e.target.value)}><option value="all">Semua waktu</option><option value="6">6 jam terakhir</option><option value="24">24 jam terakhir</option><option value="168">7 hari terakhir</option></Select>}</Field>
                    <Field label="Sumber hotspot">{(p) => <Select {...p} value={source} onChange={(e) => setSource(e.target.value)}><option value="">Semua sumber</option>{Object.entries(SOURCE_TEXT).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select>}</Field>
                  </div>} />}</div>
              {!adding && <fieldset className="border-t border-line pt-4">
                <legend className="sr-only">Lapisan peta</legend>
                <h2 aria-hidden="true" className="text-[1.1875rem]">Lapisan peta</h2>
                <div className="mt-1 grid grid-cols-2 lg:grid-cols-1">{LAYER.map(([k, t]) => (
                  <label key={k} className="flex min-h-11 cursor-pointer items-center gap-2.5 hover:underline">
                    <input type="checkbox" className="size-5 shrink-0 accent-moss" checked={visible[k] !== false} onChange={(e) => setVisible({ ...visible, [k]: e.target.checked })} /><span className="grid w-6 shrink-0 place-items-center"><Legend kind={k} /></span>{t}<span aria-hidden="true" className="ml-auto text-sm text-muted max-lg:hidden">{layers[k].features.length}</span>
                  </label>
                ))}</div>
              </fieldset>}
            </aside>
          </div>
        </>
      );
    }}</Loaded>
  );
}

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 py-2"><dt className="text-muted">{k}</dt><dd className="font-medium break-words">{children}</dd></div>;
const coordinates = (c: number[]) => `${num(c[1], 4)}, ${num(c[0], 4)}`;

function ZoneLive({ id }: { id: string }) {
  const zone = useSite<Overview>("/overview").data?.zones.find((z) => z.id === id);
  if (!zone) return null;
  return (
    <div className="mt-4 grid grid-cols-[5rem_minmax(0,1fr)] gap-4">
      <PeatCore compact value={soil(zone.readings)} className="w-full" />
      {zone.readings.length === 0 ? <p className="text-muted">Belum ada sensor di zona ini.</p> : <dl className="grid content-start gap-1">{zone.readings.map((r) => <div key={r.channel_id} className="flex justify-between gap-3"><dt className="text-muted">{METRIC[r.metric].name}</dt><dd className="font-semibold">{r.quality === "VALID" ? `${readingText(r)}${unitOf(r.metric)}` : "Tidak ada data baru"}</dd></div>)}</dl>}
    </div>
  );
}
function DeviceLive({ id }: { id: string }) {
  const device = useSite<Overview>("/overview").data?.devices.find((d) => d.id === id);
  if (!device) return null;
  const lcd = device.actuators.find((a) => a.kind === "LCD"), pump = device.actuators.find((a) => a.kind === "PUMP");
  const relay = { ON: "menyala", OFF: "mati" }[pump?.reported_state ?? ""] ?? "belum diketahui";
  return (
    <div className="mt-4 grid justify-items-start gap-3">
      {pump && <p>Relay pompa: {device.connection === "ONLINE" ? relay : `terakhir ${relay}, node tidak online`}</p>}
      {lcd?.reported_details.displayed_lines ? <LcdScreen lines={lcd.reported_details.displayed_lines} {...device.capabilities.lcd ?? { columns: 16, rows: 2 }} dim={device.connection !== "ONLINE"} /> : <p className="text-muted">Isi LCD belum dilaporkan.</p>}
    </div>
  );
}

function Detail({ layers, picked, setPicked, filter }: { layers: Layers; picked: Picked | null; setPicked: (p: Picked | null) => void; filter: React.ReactNode }) {
  const { site } = useSession();
  const tz = site.timezone;
  const feature = picked && (layers[picked.kind].features as { geometry: any; properties: any }[]).find((f) => f.properties.id === picked.id);
  if (!picked || !feature) return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-2"><h2 className="text-[1.1875rem]">Hotspot</h2><SyncHotspots /></div>
      <p className="mb-3 text-sm text-muted">Anomali panas dari satelit, bisa terlambat beberapa jam. Pilih titik apa pun di peta untuk rinciannya.</p>
      {filter}
      {layers.hotspots.features.length === 0 ? <p className="font-semibold">{filter ? "Tidak ada hotspot pada filter ini" : "Tidak ada hotspot"}</p> : (
        <ul className="divide-y divide-line">
          {layers.hotspots.features.map((f) => (
            <li key={f.properties.id}><button type="button" onClick={() => setPicked({ kind: "hotspots", id: f.properties.id })} className="w-full px-2 py-3 text-left hover:bg-moss-soft active:bg-line">
              <span className="block font-semibold">{layers.zones.features.find((z) => z.properties.id === f.properties.zone_id)?.properties.name ?? "Di luar zona"}</span>
              <span className="text-sm text-muted">{VERIFY_TEXT[f.properties.verification_status]}, teramati <Ago at={f.properties.observed_at} />{f.properties.stale && ", data lama"}</span>
            </button></li>
          ))}
        </ul>
      )}
    </>
  );
  const p = feature.properties;
  const back = <Button className="-mt-2 -ml-4" onClick={() => setPicked(null)}>Kembali ke daftar</Button>;
  if (picked.kind === "hotspots") return <>{back}<HotspotDetail p={p} at={feature.geometry.coordinates} /></>;
  if (picked.kind === "access_points") return <>{back}<AccessDetail p={p} at={feature.geometry.coordinates} /></>;
  return (
    <div>
      {back}
      <h2 className="text-[1.1875rem]">{p.name}</h2>
      <dl className="mt-2 divide-y divide-line">
        {picked.kind === "zones" && <><Row k="Risiko"><Tag level={p.level} /> {p.score !== null && `${num(p.score)} dari 100`}</Row><Row k="Sumber batas">{p.source}</Row></>}
        {picked.kind === "devices" && <><Row k="Koneksi">{CONNECTION_TEXT[p.connection as keyof typeof CONNECTION_TEXT]}</Row><Row k="Kabar terakhir"><Ago at={p.last_seen_at} /></Row></>}
        {picked.kind !== "zones" && <Row k="Koordinat">{coordinates(feature.geometry.coordinates)}</Row>}
      </dl>
      {picked.kind === "zones" && <ZoneLive id={p.id} />}
      {picked.kind === "devices" && <DeviceLive id={p.id} />}
      {picked.kind === "devices" && <div className="mt-4 flex flex-wrap">
        <Link to={`/gis?response=watch&device=${p.id}`} className={linkButton("primary")}>Pantau zona 5 km</Link>
        <Link to="/monitoring" className={linkButton()}>Lihat data sensor</Link>
      </div>}
      {picked.kind === "zones" && <Link to="/prediction" className={`${linkButton()} mt-4`}>Lihat skor risiko</Link>}
    </div>
  );

  function HotspotDetail({ p, at }: { p: HotspotProps; at: number[] }) {
    const action = useSiteAction();
    const can = useCan("OPERATOR");
    return (
      <div>
        <h2 className="text-[1.1875rem]">Hotspot</h2>
        <p className="mt-1 font-semibold">{VERIFY_TEXT[p.verification_status]}{p.stale && ", data lama"}</p>
        <dl className="mt-2 divide-y divide-line">
          <Row k="Sumber">{SOURCE_TEXT[p.source]}</Row><Row k="Teramati">{clock(p.observed_at, tz)} (<Ago at={p.observed_at} />)</Row><Row k="Masuk sistem">{clock(p.ingested_at, tz)}</Row>
          <Row k="Keyakinan asli">{p.confidence_raw ?? "Tidak ada"}</Row><Row k="Daya radiasi">{p.frp_mw === null ? "Tidak ada" : `${num(p.frp_mw, 1)} MW`}</Row><Row k="Koordinat">{coordinates(at)}</Row>
          {p.verification_note && <Row k="Catatan">{p.verification_note}</Row>}
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          {p.active && <Link to={`/gis?response=1&hotspot=${p.id}`} className={linkButton("primary")}>Rencanakan rute</Link>}
          {can && <FormDialog trigger="Catat verifikasi" title="Verifikasi hotspot" submit="Simpan verifikasi"
            fields={[{ name: "status", label: "Hasil pemeriksaan", options: [["CONFIRMED", "Kebakaran dikonfirmasi"], ["DISMISSED", "Bukan kebakaran"], ["UNVERIFIED", "Kembalikan ke belum diverifikasi"]] }, { name: "note", label: "Bukti atau catatan", type: "textarea" }]}
            onSubmit={(body) => action.mutateAsync({ path: `/hotspots/${p.id}/verification`, method: "PATCH", body })} />}
        </div>
      </div>
    );
  }
  function AccessDetail({ p, at }: { p: AccessProps; at: number[] }) {
    const action = useSiteAction();
    const can = useCan("OPERATOR"), admin = useCan("ADMIN");
    return (
      <div>
        <h2 className="text-[1.1875rem]">{p.name}</h2>
        <p className="mt-1 font-semibold">{p.expired ? "Verifikasi kedaluwarsa" : VERIFY_TEXT[p.verification_status]}</p>
        <dl className="mt-2 divide-y divide-line"><Row k="Diperiksa">{clock(p.verified_at, tz)}</Row><Row k="Berlaku sampai">{p.expires_at ? clock(p.expires_at, tz) : "Tidak berlaku"}</Row><Row k="Koordinat">{coordinates(at)}</Row>{p.note && <Row k="Catatan">{p.note}</Row>}</dl>
        <div className="mt-4 flex flex-wrap gap-2">
          {can && <FormDialog trigger="Perbarui status" kind="primary" title="Status titik akses" description="Hanya akses terverifikasi yang dapat menjadi tujuan rute." submit="Simpan status"
            fields={[{ name: "status", label: "Status", value: p.verification_status, options: [["VERIFIED", "Terverifikasi"], ["BLOCKED", "Terblokir"], ["UNVERIFIED", "Belum diverifikasi"]] }, { name: "valid_days", label: "Berlaku berapa hari", type: "number", value: "7", step: "1", hint: "1 sampai 30, dipakai bila terverifikasi" }, { name: "note", label: "Catatan pemeriksaan", type: "textarea" }]}
            onSubmit={(v) => action.mutateAsync({ path: `/access-points/${p.id}/verify`, body: { ...v, valid_days: Number(v.valid_days) } })} />}
          {admin && <FormDialog trigger="Pindahkan titik" title="Pindahkan titik akses" description="Mengubah lokasi membatalkan verifikasi yang ada." submit="Pindahkan"
            fields={[{ name: "latitude", label: "Lintang", type: "number", value: String(at[1]) }, { name: "longitude", label: "Bujur", type: "number", value: String(at[0]) }]}
            onSubmit={(v) => action.mutateAsync({ path: `/access-points/${p.id}`, method: "PATCH", body: { latitude: Number(v.latitude), longitude: Number(v.longitude) } })} />}
        </div>
      </div>
    );
  }
}
