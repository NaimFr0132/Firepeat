import { SwipeRow } from "../reactbits/SwipeRow";
import { useEffect, useState, type ReactNode } from "react";
import { ApiFailure, useCan, useSession, useSite, useSiteAction } from "../api";
import { clock, CONNECTION_LEVEL, CONNECTION_TEXT, METRIC, REASON } from "../format";
import type { ConfigList, ConfigSettings, Device, Page, Rule } from "../types";
import { Ago, Button, cn, Empty, Field, FormDialog, Input, Loaded, PageHead, Select, TabList, TabPanel, Tabs, Tag, useToast } from "../ui";

const CONFIG_STATUS: Record<string, string> = { DRAFT: "Draf", PENDING: "Menunggu perangkat", APPLIED: "Terpasang", FAILED: "Gagal", SUPERSEDED: "Digantikan" };
const PROFILE: Record<string, string> = { NORMAL: "Normal", WARNING: "Peringatan", DANGER: "Bahaya", OFFLINE: "Tanpa jaringan" };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

interface Place { id: string; name: string }
const PLACES = [
  ["zones", "Zona", "Zona hilang dari peta, ringkasan, dan skor risiko. Node, titik akses, dan hotspot di dalamnya tetap ada tetapi tidak lagi terikat zona. Riwayat skor tetap tersimpan."],
  ["posts", "Pos", "Pos hilang dari peta dan tidak bisa lagi dipilih untuk rute. Rute lama tetap tercatat."],
  ["access-points", "Titik akses", "Titik akses dihapus permanen dan rute aktif yang menuju ke sana langsung kedaluwarsa."],
] as const;

function Places({ lists, add }: { lists: Record<(typeof PLACES)[number][0], Place[] | undefined>; add: Record<(typeof PLACES)[number][0], ReactNode> }) {
  const action = useSiteAction();
  return (
    <section className="mt-(--gap) border-t border-line pt-6">
      <h2 className="text-[1.1875rem]">Lokasi terdaftar</h2>
      <div className="mt-3 grid items-start gap-6 md:grid-cols-3">
        {PLACES.map(([path, kind, effect]) => (
          <div key={path}>
            <div className="flex min-h-11 items-center justify-between gap-2"><h3 className="text-base">{kind}</h3>{add[path]}</div>
            {lists[path]?.length === 0 && <p className="mt-2 text-muted">Belum ada.</p>}
            <ul className="mt-2 grid gap-2 empty:hidden">
              {lists[path]?.map((p) => (
                <SwipeRow key={p.id} name={p.name} action={
                  <FormDialog trigger="Hapus" label={`Hapus ${p.name}`} title={`Hapus ${p.name}?`} description={effect} submit={`Hapus ${kind.toLowerCase()}`} danger done={`${p.name} dihapus`}
                    onSubmit={() => action.mutateAsync({ path: `/${path}/${p.id}`, method: "DELETE" })} />
                }>
                  <span className="min-w-0 font-medium break-words">{p.name}</span>
                </SwipeRow>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

export function IotPage() {
  const devices = useSite<Page<Device>>("/devices");
  const zones = useSite<Page<{ id: string; name: string }>>("/zones");
  const admin = useCan("ADMIN");
  const posts = useSite<Page<Place>>("/posts");
  const access = useSite<Page<Place>>("/access-points");
  const action = useSiteAction();
  const [id, setId] = useState("");
  const zoneOptions: [string, string][] = [["", "Belum ditentukan"], ...(zones.data?.items ?? []).map((z) => [z.id, z.name] as [string, string])];
  return (
    <>
      <PageHead action={admin && (
        <FormDialog trigger="Tambah node" kind="primary" title="Tambah node" submit="Daftarkan node" fields={[{ name: "name", label: "Nama node" }, { name: "device_code", label: "Kode perangkat", hint: "Harus sama dengan kode di firmware" }, { name: "zone_id", label: "Zona", options: zoneOptions }, { name: "latitude", label: "Lintang", type: "number", required: false }, { name: "longitude", label: "Bujur", type: "number", required: false }]}
          onSubmit={(v) => action.mutateAsync({ path: "/devices", body: { ...v, zone_id: v.zone_id || null, latitude: v.latitude ? Number(v.latitude) : null, longitude: v.longitude ? Number(v.longitude) : null } })} />
      )}>Perubahan dikirim sebagai versi baru dan baru berlaku setelah perangkat mengonfirmasi.</PageHead>
      <Loaded query={devices}>{({ items }) => {
        if (!items.length) return <Empty title="Belum ada node terdaftar">{admin ? "Tambahkan zona lebih dulu, lalu daftarkan node." : "Minta Admin untuk mendaftarkan node."}</Empty>;
        const device = items.find((d) => d.id === id) ?? items[0];
        return (
          <div className="grid gap-(--gap) lg:grid-cols-[16rem_minmax(0,1fr)]">
            <ul className="-m-1 flex gap-2 overflow-x-auto p-1 lg:grid lg:content-start">
              {items.map((d) => (
                <li key={d.id} className="shrink-0"><button type="button" aria-pressed={d === device} onClick={() => setId(d.id)} className="group w-full rounded-md border border-line bg-raised px-4 py-3 text-left hover:bg-button active:bg-line aria-pressed:bg-moss-soft">
                  <span className="block text-lg font-semibold underline-offset-4 group-aria-pressed:underline">{d.name}</span><span className="text-sm text-muted">{d.active ? CONNECTION_TEXT[d.connection] : "Nonaktif"}, konfigurasi v{d.applied_config_version ?? "belum ada"}</span>
                </button></li>
              ))}
            </ul>
            <DeviceEditor key={device.id} device={device} zones={zoneOptions} admin={admin} />
          </div>
        );
      }}</Loaded>
      {admin && <Places add={{
        "zones": <FormDialog trigger="Tambah zona" title="Tambah zona" submit="Simpan zona" fields={[{ name: "name", label: "Nama zona" }, { name: "code", label: "Kode", hint: "Huruf kecil, angka, tanda hubung" }, { name: "source", label: "Sumber batas", hint: "Misalnya digitasi tim, tanggal" }, { name: "boundary", label: "Geometri GeoJSON", type: "textarea", hint: 'Polygon WGS84, contoh {"type":"Polygon","coordinates":[…]}' }]}
            onSubmit={(v) => { let boundary; try { boundary = JSON.parse(v.boundary); } catch { throw new Error("GeoJSON tidak dapat dibaca"); } return action.mutateAsync({ path: "/zones", body: { ...v, boundary: boundary.geometry ?? boundary } }); }} />,
        "posts": <FormDialog trigger="Tambah pos" title="Tambah pos" submit="Simpan pos" fields={[{ name: "name", label: "Nama pos" }, { name: "code", label: "Kode" }, { name: "latitude", label: "Lintang", type: "number" }, { name: "longitude", label: "Bujur", type: "number" }]}
            onSubmit={(v) => action.mutateAsync({ path: "/posts", body: { ...v, latitude: Number(v.latitude), longitude: Number(v.longitude) } })} />,
        "access-points": <FormDialog trigger="Tambah titik akses" title="Tambah titik akses" submit="Simpan titik akses" fields={[{ name: "name", label: "Nama" }, { name: "latitude", label: "Lintang", type: "number" }, { name: "longitude", label: "Bujur", type: "number" }, { name: "zone_id", label: "Zona", options: zoneOptions }]}
            onSubmit={(v) => action.mutateAsync({ path: "/access-points", body: { ...v, zone_id: v.zone_id || null, latitude: Number(v.latitude), longitude: Number(v.longitude) } })} />,
      }} lists={{ zones: zones.data?.items, posts: posts.data?.items, "access-points": access.data?.items }} />}
    </>
  );
}

function Seconds({ label, hint, min, max, value, onChange }: {
  label: string; hint?: string; min: number; max: number; value: number; onChange: (seconds: number) => void;
}) {
  const props = { min, max, value, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(Number(e.target.value)) };
  return (
    <Field label={label} hint={hint}>{(p) => <>
      <Input {...p} {...props} type="number" />
      <input {...props} aria-label={`Geser durasi, ${label}`} type="range" className="seconds"
        style={{ "--fill": `${100 * (value - min) / (max - min)}%`, "--accent": value === max ? "#905bff" : "var(--moss)" } as React.CSSProperties} />
    </>}</Field>
  );
}

function starter(device: Device): ConfigSettings {
  const { columns = 16, rows = 2 } = device.capabilities.lcd ?? {};
  const lines = (...t: string[]) => Array.from({ length: rows }, (_, i) => (t[i] ?? "").slice(0, columns));
  return { report_interval_seconds: 5, heartbeat_interval_seconds: 5, sensor_rules: [], lcd: { mode: "AUTO", profiles: { NORMAL: lines("FIREPEAT ONLINE", "SYSTEM NORMAL"), WARNING: lines("WARNING", "CHECK SENSOR"), DANGER: lines("EMERGENCY", "FIRE INDICATION"), OFFLINE: lines("OFFLINE", "CHECK NETWORK") }, custom_lines: lines("FIREPEAT"), custom_expire_seconds: 60 } };
}

function DeviceEditor({ device, zones, admin }: { device: Device; zones: [string, string][]; admin: boolean }) {
  const configs = useSite<ConfigList>(`/devices/${device.id}/configs`);
  return <Loaded query={configs}>{(data) => <Editor device={device} zones={zones} admin={admin} configs={data} />}</Loaded>;
}

function Editor({ device, zones, admin, configs }: { device: Device; zones: [string, string][]; admin: boolean; configs: ConfigList }) {
  const { site } = useSession();
  const desired = configs.items.find((c) => c.version === configs.desired_version);
  const source = desired?.settings ?? starter(device);
  // Draf memegang versi asalnya, sehingga perubahan pengguna lain terdeteksi saat diterbitkan.
  const [draft, setDraft] = useState<{ base: number; settings: ConfigSettings } | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const action = useSiteAction<{ config_id: string; version: number }>();
  const toast = useToast();
  const settings = draft?.settings ?? source;
  const dirty = draft !== null && (JSON.stringify(draft.settings) !== JSON.stringify(source) || !desired);
  const edit = (change: (s: ConfigSettings) => void) => { const next = clone(settings); change(next); setDraft({ base: draft?.base ?? configs.desired_version, settings: next }); setFailure(null); };
  const field = failure?.details?.field as string | undefined;
  const errorFor = (name: string) => (field === name ? failure!.message : undefined);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function publish() {
    try {
      const made = await action.mutateAsync({ path: `/devices/${device.id}/configs`, body: { base_version: draft!.base, settings: draft!.settings } });
      await action.mutateAsync({ path: `/devices/${device.id}/configs/${made.config_id}/publish` });
      setDraft(null);
      toast(`Versi ${made.version} dikirim, menunggu perangkat`);
    } catch (e) { setFailure(e as ApiFailure); }
  }

  return (
    <div className="panel min-w-0">
      <div aria-live="polite" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Tag level={CONNECTION_LEVEL[device.connection]}>{CONNECTION_TEXT[device.connection]}</Tag>
        <p>Terpasang: <strong>{configs.applied_version ? `versi ${configs.applied_version}` : "belum ada"}</strong></p>
        {desired && desired.status !== "APPLIED" && <p className={cn("font-semibold", desired.status === "PENDING" ? "waiting" : "text-high")}>Versi {desired.version}: {CONFIG_STATUS[desired.status].toLowerCase()}{desired.error_reason && `, ${REASON[desired.error_reason] ?? desired.error_reason}`}</p>}
      </div>

      <Tabs defaultValue="rules">
        <TabList label="Pengaturan perangkat" items={[["rules", "Ambang sensor"], ["lcd", "Layar LCD"], ["hardware", "Sensor dan kalibrasi"], ["history", "Riwayat versi"]]} />
        <TabPanel value="rules">
          <fieldset disabled={!admin} className="grid gap-4">
            <p className="max-w-[76ch] text-sm text-muted">Alert muncul bila nilai melewati batas selama waktu tunggu. Histeresis mencegah status berubah bolak-balik di sekitar batas. Angka awal hanya nilai uji.</p>
            {device.sensors.filter((s) => s.active).flatMap((s) => s.channels.map((c) => {
              const rule = settings.sensor_rules.find((r) => r.channel_id === c.id);
              const update = (patch: Partial<Rule>) => edit((n) => Object.assign(n.sensor_rules.find((r) => r.channel_id === c.id)!, patch));
              const digital = c.value_type === "BOOLEAN", low = c.metric === "SOIL_MOISTURE_INDEX" || c.metric === "AIR_HUMIDITY";
              const name = METRIC[c.metric].name;
              return (
                <div key={c.id} className="grid items-start gap-4 border-t border-line pt-4 md:grid-cols-[14rem_minmax(0,1fr)]">
                  <label className="flex min-h-11 cursor-pointer items-start gap-3">
                    <input type="checkbox" className="mt-1 size-5 accent-moss" checked={!!rule} onChange={(e) => edit((n) => { n.sensor_rules = e.target.checked ? [...n.sensor_rules, { channel_id: c.id, direction: digital ? "TRUE" : low ? "LOW" : "HIGH", threshold: digital ? null : low ? 25 : 60, hysteresis: digital ? null : 5, dwell_seconds: digital ? 2 : 15 }] : n.sensor_rules.filter((r) => r.channel_id !== c.id); })} />
                    <span><span className="block font-semibold">{name}</span><span className="text-sm text-muted">{s.label}</span></span>
                  </label>
                  {rule ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {!digital && <>
                        <Field label="Alert bila">{(p) => <Select {...p} value={rule.direction} onChange={(e) => update({ direction: e.target.value as Rule["direction"] })}><option value="HIGH">Di atas</option><option value="LOW">Di bawah</option></Select>}</Field>
                        <Field label={`Batas (${METRIC[c.metric].unit})`}>{(p) => <Input {...p} type="number" value={rule.threshold ?? ""} onChange={(e) => update({ threshold: e.target.value === "" ? null : Number(e.target.value) })} />}</Field>
                        <Field label="Histeresis">{(p) => <Input {...p} type="number" min={0} value={rule.hysteresis ?? ""} onChange={(e) => update({ hysteresis: e.target.value === "" ? null : Number(e.target.value) })} />}</Field>
                      </>}
                      <Seconds label="Tunggu (detik)" min={0} max={600} value={rule.dwell_seconds} onChange={(seconds) => update({ dwell_seconds: seconds })} />
                      {digital && <p className="col-span-full text-sm text-muted">Sensor ini hanya mengirim ya atau tidak. Kepekaannya diatur lewat potensiometer pada modul.</p>}
                      {errorFor(`rule:${c.id}`) && <p role="alert" className="col-span-full font-medium text-critical">{failure!.message}</p>}
                    </div>
                  ) : <p className="self-center text-muted">Tanpa alert ambang.</p>}
                </div>
              );
            }))}
            <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <Seconds label="Kirim data setiap (detik)" hint="Minimal 2, batas pembacaan DHT22" min={2} max={3600} value={settings.report_interval_seconds} onChange={(seconds) => edit((n) => { n.report_interval_seconds = seconds; })} />
              <Seconds label="Kirim kabar setiap (detik)" hint="Dianggap terlambat setelah tiga kali terlewat" min={5} max={3600} value={settings.heartbeat_interval_seconds} onChange={(seconds) => edit((n) => { n.heartbeat_interval_seconds = seconds; })} />
            </div>
          </fieldset>
        </TabPanel>
        <TabPanel value="lcd"><LcdEditor device={device} settings={settings} edit={edit} admin={admin} errorFor={errorFor} /></TabPanel>
        <TabPanel value="hardware"><Hardware device={device} zones={zones} admin={admin} /></TabPanel>
        <TabPanel value="history">
          {configs.items.length === 0 ? <Empty title="Belum ada versi konfigurasi" /> : (
            <ul className="divide-y divide-line">
              {configs.items.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div><p className="font-semibold">Versi {c.version}: {CONFIG_STATUS[c.status]}</p><p className="text-sm text-muted">{c.author}, {clock(c.created_at, site.timezone)}{c.error_reason && `. ${REASON[c.error_reason] ?? c.error_reason}`}</p></div>
                  {admin && c.version !== configs.desired_version && <Button onClick={() => { setDraft({ base: configs.desired_version, settings: clone(c.settings) }); setFailure(null); toast(`Isi versi ${c.version} dimuat sebagai draf`); }}>Pakai isi versi {c.version}</Button>}
                </li>
              ))}
            </ul>
          )}
        </TabPanel>
      </Tabs>

      {dirty && (
        <div className="sticky bottom-0 z-10 mt-5 flex flex-wrap items-center justify-between gap-3 border-t-2 border-moss bg-raised p-4">
          <div className="min-w-0"><p className="font-semibold">Perubahan belum dikirim ke {device.name}</p>{failure && <p role="alert" className="font-medium text-critical">{failure.message}</p>}</div>
          <div className="flex flex-wrap gap-2"><Button onClick={() => { setDraft(null); setFailure(null); }}>Buang perubahan</Button><Button kind="primary" busy={action.isPending} onClick={publish}>Kirim ke perangkat</Button></div>
        </div>
      )}
    </div>
  );
}

export function LcdScreen({ lines, columns, rows, dim }: { lines: string[]; columns: number; rows: number; dim?: boolean }) {
  return (
    <div role="img" aria-label={`Layar LCD: ${lines.join(", ")}`} className={cn("inline-block rounded-md border-4 border-[#20261f] bg-[#b9cf62] px-3 py-2 font-mono text-[clamp(0.8rem,3.6vw,1.15rem)] leading-relaxed text-[#1c2410]", dim && "opacity-60")}>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="whitespace-pre">{(lines[i] ?? "").slice(0, columns).padEnd(columns)}</div>)}
    </div>
  );
}

function LcdEditor({ device, settings, edit, admin, errorFor }: { device: Device; settings: ConfigSettings; edit: (f: (s: ConfigSettings) => void) => void; admin: boolean; errorFor: (n: string) => string | undefined }) {
  const { columns, rows } = device.capabilities.lcd ?? { columns: 16, rows: 2 };
  const lcd = device.actuators.find((a) => a.kind === "LCD");
  const [shown, setShown] = useState("NORMAL");
  const custom = shown === "CUSTOM";
  const lines = custom ? settings.lcd.custom_lines : settings.lcd.profiles[shown];
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_auto]">
      <fieldset disabled={!admin} className="grid content-start gap-4">
        <Field label="Pesan yang diedit" hint={`Layar ${columns} kolom, ${rows} baris. Bahaya dan peringatan lokal selalu tampil lebih dulu daripada pesan khusus.`}>{(p) => <Select {...p} value={shown} onChange={(e) => setShown(e.target.value)}>{Object.entries(PROFILE).map(([v, t]) => <option key={v} value={v}>{t}</option>)}<option value="CUSTOM">Pesan khusus</option></Select>}</Field>
        {lines.map((line, i) => (
          <Field key={i} label={`Baris ${i + 1}`} hint={`${line.length} dari ${columns} karakter`} error={line.length > columns ? `${line.length - columns} karakter terlalu panjang` : /[^\x20-\x7e]/.test(line) ? "Memuat karakter yang tidak didukung LCD" : undefined}>
            {(p) => <Input {...p} className="font-mono" value={line} onChange={(e) => edit((n) => { (custom ? n.lcd.custom_lines : n.lcd.profiles[shown])[i] = e.target.value; })} />}
          </Field>
        ))}
        {errorFor(`lcd:${shown}`) && <p role="alert" className="font-medium text-critical">{errorFor(`lcd:${shown}`)}</p>}
        {custom && <Seconds label="Tampil selama (detik)" hint="Setelah itu layar kembali otomatis" min={10} max={3600} value={settings.lcd.custom_expire_seconds} onChange={(seconds) => edit((n) => { n.lcd.custom_expire_seconds = seconds; })} />}
        <label className="flex min-h-11 cursor-pointer items-center gap-3"><input type="checkbox" className="size-5 accent-moss" checked={settings.lcd.mode === "CUSTOM"} onChange={(e) => edit((n) => { n.lcd.mode = e.target.checked ? "CUSTOM" : "AUTO"; })} />Tampilkan pesan khusus setelah dikirim</label>
      </fieldset>
      <div className="grid content-start gap-5">
        <div><p className="mb-1 font-medium">Pratinjau</p><LcdScreen lines={lines} columns={columns} rows={rows} /></div>
        <div><p className="mb-1 font-medium">Dilaporkan perangkat</p>{lcd?.reported_details.displayed_lines ? <><LcdScreen lines={lcd.reported_details.displayed_lines} columns={columns} rows={rows} dim={device.connection !== "ONLINE"} /><p className="mt-1 text-sm text-muted"><Ago at={lcd.reported_at} /></p></> : <p className="text-muted">Belum ada laporan layar.</p>}</div>
      </div>
    </div>
  );
}

function Hardware({ device, zones, admin }: { device: Device; zones: [string, string][]; admin: boolean }) {
  const action = useSiteAction();
  const toast = useToast();
  const base = `/devices/${device.id}`;
  return (
    <div className="grid gap-5">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {([["Kode", device.device_code], ["Firmware", device.firmware_version ?? "Belum dilaporkan"], ["Sinyal", device.rssi_dbm === null ? "Belum ada" : `${device.rssi_dbm} dBm`], ["Zona", zones.find(([v]) => v === device.zone_id)?.[1] ?? "Belum ditentukan"]] as const).map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="font-semibold break-words">{v}</dd></div>)}
      </dl>
      {admin && (
        <div className="flex flex-wrap gap-2">
          <FormDialog trigger="Ubah data node" title="Ubah data node" submit="Simpan perubahan" fields={[{ name: "name", label: "Nama", value: device.name }, { name: "zone_id", label: "Zona", options: zones, value: device.zone_id ?? "" }, { name: "latitude", label: "Lintang baru", type: "number", required: false }, { name: "longitude", label: "Bujur baru", type: "number", required: false }]}
            onSubmit={(v) => action.mutateAsync({ path: base, method: "PATCH", body: { name: v.name, zone_id: v.zone_id || null, latitude: v.latitude ? Number(v.latitude) : null, longitude: v.longitude ? Number(v.longitude) : null } })} />
          <FormDialog trigger="Tambah sensor" title="Tambah sensor" submit="Simpan sensor" fields={[{ name: "model", label: "Model", options: [["SOIL_MOISTURE", "Kelembapan tanah"], ["MQ2", "MQ-2"], ["DHT22", "DHT22"], ["FLAME", "Sensor api"]] }, { name: "sensor_code", label: "Kode sensor", hint: "Harus sama dengan firmware, contoh soil-2" }, { name: "label", label: "Label" }]} onSubmit={(body) => action.mutateAsync({ path: `${base}/sensors`, body })} />
          <FormDialog trigger="Tambah aktuator" title="Tambah aktuator" submit="Simpan aktuator" fields={[{ name: "kind", label: "Jenis", options: [["PUMP", "Pompa"], ["LCD", "LCD"]] }, { name: "actuator_code", label: "Kode", hint: "Contoh pump-1" }]} onSubmit={(body) => action.mutateAsync({ path: `${base}/actuators`, body })} />
          <Button onClick={() => action.mutate({ path: base, method: "PATCH", body: { active: !device.active } }, { onSuccess: () => toast(device.active ? "Node dinonaktifkan, riwayat tetap tersimpan" : "Node diaktifkan"), onError: (e) => toast(e.message, true) })}>{device.active ? "Nonaktifkan node" : "Aktifkan node"}</Button>
          <FormDialog trigger="Hapus node" title={`Hapus ${device.name}?`} description="Hanya node yang belum pernah mengirim data yang bisa dihapus, misalnya karena salah daftar. Node yang sudah punya riwayat cukup dinonaktifkan." submit="Hapus node ini" danger done={`${device.name} dihapus`}
            onSubmit={() => action.mutateAsync({ path: base, method: "DELETE" })} />
        </div>
      )}
      <ul className="divide-y divide-line">
        {device.sensors.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div><p className="font-semibold">{s.label}{!s.active && " (nonaktif)"}</p><p className="text-sm text-muted">{s.model}, kode {s.sensor_code}. {s.channels.map((c) => `${METRIC[c.metric].name}${c.calibration.version ? ` (kalibrasi v${c.calibration.version}, ADC ${c.calibration.raw_low} ke ${c.calibration.raw_high})` : ""}`).join(", ")}</p></div>
            {admin && <div className="flex flex-wrap gap-2">
              {s.channels.filter((c) => c.unit === "percent_relative").map((c) => (
                <FormDialog key={c.id} trigger="Kalibrasi" title={`Kalibrasi ${s.label}`} description="Masukkan nilai ADC pada dua kondisi acuan. Berlaku di perangkat setelah konfigurasi berikutnya dikirim." submit="Simpan kalibrasi"
                  fields={[{ name: "raw_low", label: "ADC pada 0% relatif", type: "number", value: String(c.calibration.raw_low ?? ""), hint: "0 sampai 4095" }, { name: "raw_high", label: "ADC pada 100% relatif", type: "number", value: String(c.calibration.raw_high ?? "") }, { name: "note", label: "Metode dan kondisi acuan", type: "textarea" }]}
                  onSubmit={(v) => action.mutateAsync({ path: `${base}/sensors/${s.id}`, method: "PATCH", body: { calibration: { channel_id: c.id, raw_low: Number(v.raw_low), raw_high: Number(v.raw_high), note: v.note } } })} />
              ))}
              <Button aria-label={`${s.active ? "Nonaktifkan" : "Aktifkan"} ${s.label}`} onClick={() => action.mutate({ path: `${base}/sensors/${s.id}`, method: "PATCH", body: { active: !s.active } }, { onError: (e) => toast(e.message, true) })}>{s.active ? "Nonaktifkan" : "Aktifkan"}</Button>
            </div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
