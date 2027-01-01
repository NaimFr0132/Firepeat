import { useState } from "react";
import { useCan, useSession, useSite, useSiteAction } from "../api";
import { clock, COMMAND_NAME, COMMAND_STATUS, CONNECTION_TEXT, MODE, REASON } from "../format";
import HoldButton from "../reactbits/HoldButton";
import type { Actuator, Command, Device, Page } from "../types";
import { Ago, Button, cn, Empty, Field, FormDialog, Input, Loaded, PageHead, useToast } from "../ui";

const RELAY: Record<string, string> = { ON: "Relay menyala", OFF: "Relay mati", FAULT: "Gangguan", UNKNOWN: "Belum dilaporkan" };

export function WaterPage() {
  const devices = useSite<Page<Device>>("/devices");
  return (
    <>
      <PageHead>Status relay dilaporkan perangkat. Belum ada sensor aliran, jadi relay menyala tidak membuktikan air mengalir.</PageHead>
      <Loaded query={devices}>{({ items }) => {
        const pumps = items.filter((d) => d.active).flatMap((d) => d.actuators.filter((a) => a.kind === "PUMP").map((pump) => ({ d, pump })));
        return pumps.length ? <div className="grid gap-x-12 gap-y-8 lg:grid-cols-2">{pumps.map(({ d, pump }) => <Pump key={pump.id} device={d} pump={pump} />)}</div> : <Empty title="Belum ada pompa terdaftar">Admin dapat menambahkan pompa pada node di halaman Perangkat IoT.</Empty>;
      }}</Loaded>
    </>
  );
}

function Flow({ on, label }: { on: boolean; label: string }) {
  return (
    <svg viewBox="0 0 360 120" role="img" aria-label={label} className="mt-2 w-full max-w-xs">
      <rect x="6" y="34" width="76" height="66" rx="4" fill="var(--water)" fillOpacity=".35" stroke="var(--water)" strokeWidth="3" />
      <path d="M82 84h70M208 84h60v-34h30" fill="none" stroke="var(--control)" strokeWidth="14" strokeLinejoin="round" />
      <path d="M82 84h70M208 84h60v-34h30" fill="none" stroke={on ? "var(--water)" : "var(--line)"} strokeWidth="6" className={on ? "flowing" : undefined} />
      <circle cx="180" cy="80" r="30" fill="var(--raised)" stroke={on ? "var(--water)" : "var(--control)"} strokeWidth="4" />
      <path d="M180 60v40M160 80h40" stroke={on ? "var(--water)" : "var(--control)"} strokeWidth="6" strokeLinecap="round" />
      <path d="M298 62h56v42h-56z" fill="var(--peat-2)" /><path d="M306 62c0-8-3-12-6-15M326 62V44M344 62c0-8 3-12 7-16" stroke="var(--moss)" strokeWidth="3" fill="none" strokeLinecap="round" />
      <g fill="var(--muted)" fontSize="13" textAnchor="middle"><text x="44" y="26">Tandon</text><text x="180" y="40">Pompa</text><text x="326" y="34">Lahan</text></g>
    </svg>
  );
}

function Pump({ device, pump }: { device: Device; pump: Actuator }) {
  const { site } = useSession();
  const can = useCan("OPERATOR");
  const action = useSiteAction<Command>();
  const toast = useToast();
  const commands = useSite<Page<Command>>(`/devices/${device.id}/commands`);
  const [seconds, setSeconds] = useState(10);
  const [reason, setReason] = useState("");
  const history = (commands.data?.items ?? []).filter((c) => c.actuator_id === pump.id);
  const last = history[0];
  const waiting = last && ["QUEUED", "SENT"].includes(last.status);
  const on = pump.reported_state === "ON", online = device.connection === "ONLINE";
  const send = (command_type: string, extra: object = {}) => action.mutateAsync({ path: `/devices/${device.id}/commands`, body: { command_type, actuator_id: pump.id, ...extra } });
  const blocked = !online ? `Node ${CONNECTION_TEXT[device.connection].toLowerCase()}. Menunggu kabar perangkat.` : on ? "Pompa sedang menyala." : pump.reported_state !== "OFF" ? "Status relay belum aman untuk dinyalakan." : waiting ? "Menunggu jawaban perangkat." : reason.trim().length < 3 ? "Isi alasan terlebih dahulu." : "";

  return (
    <section aria-label={`Pompa ${device.name}`} className="panel grid min-w-0 content-start gap-5">
      <div>
        <h2 className="text-[1.1875rem]">Pompa {device.name}</h2>
        <Flow on={on && online} label={`Ilustrasi: ${RELAY[pump.reported_state]}`} />
        <dl className="mt-3 grid gap-4 sm:grid-cols-2">
          <div><dt className="text-sm text-muted">Relay pompa</dt><dd className={cn("text-3xl font-semibold", on ? "text-water" : pump.reported_state === "FAULT" ? "text-critical" : !online && "text-unknown")}>{RELAY[pump.reported_state]}</dd><dd className="text-sm text-muted">{!can && `Mode ${MODE[pump.runtime_mode]}, `}{can ? "Dilaporkan" : "dilaporkan"} <Ago at={pump.reported_at} />{!online && ", mungkin sudah berubah"}{pump.reported_details.fault && `, ${pump.reported_details.fault}`}</dd></div>
          <div aria-live="polite"><dt className="text-sm text-muted">Permintaan terakhir</dt>{last ? <><dd className="text-lg font-semibold">{COMMAND_NAME[last.command_type]}{last.payload?.mode && ` ke ${MODE[last.payload.mode]}`}</dd><dd className={cn("text-sm", waiting ? "waiting" : last.status === "APPLIED" ? "text-muted" : "font-semibold text-high")}>{COMMAND_STATUS[last.status]}{last.error_reason && `: ${REASON[last.error_reason] ?? last.error_reason}`}</dd></> : <dd className="text-muted">Belum ada</dd>}</div>
        </dl>
      </div>

      <div className="grid content-start gap-5">
        {can ? (
          <>
            <div>
              <p className="font-medium">Mode {MODE[pump.runtime_mode]}</p>
              <div className="-ml-4 flex flex-wrap gap-x-2">
                {Object.keys(MODE).filter((m) => m !== pump.runtime_mode).map((mode) => (
                  <FormDialog key={mode} trigger={`Ganti ke ${MODE[mode]}`} title={`Mode ${MODE[mode]}`} submit={`Kirim mode ${MODE[mode]}`}
                    description={{ OFF: "Pompa berhenti dan menolak perintah menyala.", MANUAL: "Pompa hanya menyala atas perintah operator, dengan batas durasi.", AUTO: "Perangkat menyalakan pompa sendiri saat tanah melewati batas kering, dengan batas waktu dan jeda lokal." }[mode]}
                    fields={[{ name: "reason", label: "Alasan", hint: "Minimal 3 karakter, tercatat di audit" }]} onSubmit={(v) => send("PUMP_SET_MODE", { mode, reason: v.reason })} />
                ))}
              </div>
            </div>
            {pump.runtime_mode === "MANUAL" ? <>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
                <Field label="Alasan menyalakan">{(p) => <Input {...p} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field>
                <Field label="Durasi (detik)" hint={`Maksimal ${device.pump_max_seconds}`}>{(p) => <Input {...p} type="number" min={1} max={device.pump_max_seconds} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />}</Field>
              </div>
              <div>
                <HoldButton disabled={!!blocked || action.isPending || !(seconds >= 1 && seconds <= device.pump_max_seconds)} holdTime={1200} glow={false} radius={11} size="lg" backgroundColor="var(--moss)" textColor="var(--moss-ink)" fillColor="var(--water)" fillTextColor="var(--on-status)" doneLabel="Perintah dikirim"
                  onHold={() => send("PUMP_START", { reason, duration_seconds: seconds }).then(() => setReason(""), (e) => toast(e.message, true))}>Tahan untuk menyalakan</HoldButton>
                <p className="mt-2 text-sm text-muted">{blocked || `Pompa berhenti sendiri setelah ${seconds} detik.`}</p>
              </div>
            </> : <p className="text-sm text-muted">{pump.runtime_mode === "AUTO" ? "Perangkat menyalakan pompa sendiri saat tanah kering." : "Pompa mati dan menolak perintah menyala."} Ganti ke mode Manual untuk menyalakannya sendiri.</p>}
            {/* Selalu bisa ditekan: laporan relay bisa terlambat. Merah penuh hanya saat pompa dilaporkan menyala atau gangguan. */}
            <Button kind={pump.reported_state === "OFF" ? "plain" : "danger"} className={cn("w-full", pump.reported_state === "OFF" ? "border border-control text-ink" : "min-h-16 text-2xl")} disabled={action.isPending} onClick={() => send("PUMP_STOP", { reason: "Dihentikan dari dashboard" }).then(() => toast("Perintah berhenti dikirim, menunggu perangkat"), (e) => toast(e.message, true))}>Hentikan pompa</Button>
          </>
        ) : <p className="text-muted">Mengendalikan pompa membutuhkan peran Operator.</p>}
      </div>

      <details className="min-w-0 border-t border-line pt-2">
        <summary className="min-h-11 py-2 font-semibold hover:underline">Riwayat perintah ({history.length})</summary>
        {history.length === 0 ? <p className="text-muted">Belum ada perintah.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[40rem] text-left"><thead className="text-sm text-muted"><tr>{["Waktu", "Perintah", "Hasil", "Oleh", "Alasan"].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">{history.slice(0, 12).map((c) => <tr key={c.id}><td className="py-2 pr-4 whitespace-nowrap">{clock(c.created_at, site.timezone)}</td><td className="pr-4">{COMMAND_NAME[c.command_type]}{c.payload?.mode && ` ke ${MODE[c.payload.mode]}`}{c.payload?.duration_seconds && `, ${c.payload.duration_seconds} detik`}</td><td className="pr-4">{COMMAND_STATUS[c.status]}{c.error_reason && ` (${REASON[c.error_reason] ?? c.error_reason})`}</td><td className="pr-4">{c.requested_by_name}</td><td>{c.reason}</td></tr>)}</tbody></table></div>
        )}
      </details>
    </section>
  );
}
