import { useState } from "react";
import { Link } from "react-router";
import { useCan, useSession, useSite, useSiteAction } from "../api";
import { ALERT_STATUS, ALERT_TYPE, clock, SEVERITY_LEVEL, SEVERITY_TEXT } from "../format";
import type { AlertItem, Page } from "../types";
import { Ago, Button, Empty, Field, FormDialog, linkButton, Loaded, PageHead, Select, Tag, useToast } from "../ui";

export function AlertMapLink({ alert }: { alert: AlertItem }) {
  const target = alert.hotspot_id ? `hotspot=${alert.hotspot_id}` : alert.type === "FLAME_INDICATION" && alert.device_id ? `device=${alert.device_id}` : null;
  return target && <Link to={`/gis?response=1&${target}`} className={linkButton("primary")}>Tindakan</Link>;
}

const GROUP: [string, string[]][] = [["Kebakaran", ["FLAME_INDICATION", "HOTSPOT"]], ["Risiko dan ambang sensor", ["RISK", "SENSOR_THRESHOLD"]], ["Perangkat", ["PUMP_FAULT", "DEVICE_OFFLINE"]]];

/** Satu baris, satu langkah berikutnya. Riwayat dan tautan lain dibuka lewat keterangannya. */
function Row({ a }: { a: AlertItem }) {
  const { site } = useSession();
  const action = useSiteAction();
  const can = useCan("OPERATOR");
  const toast = useToast();
  const over = a.recovered || a.status === "RESOLVED";
  return (
    <li className="grid grid-cols-[5.25rem_minmax(0,1fr)] items-start gap-x-3 py-2 md:grid-cols-[5.25rem_minmax(0,1fr)_16rem]">
      <Tag level={over ? "UNKNOWN" : SEVERITY_LEVEL[a.severity]} className="pt-2">{SEVERITY_TEXT[a.severity]}</Tag>
      <div className="min-w-0 pt-1.5">
        <h3 className="leading-snug font-semibold">{a.description}</h3>
        <details><summary className="min-h-11 py-2 text-sm text-muted hover:underline">{ALERT_TYPE[a.type]}, {ALERT_STATUS[a.status].toLowerCase()}, dibuka <Ago at={a.opened_at} /></summary>
          <ol className="grid gap-2 pb-3 text-sm">{a.events?.map((e, i) => <li key={i}><span className="font-semibold">{ALERT_STATUS[e.event_type] ?? e.event_type}</span> oleh {e.actor}, {clock(e.created_at, site.timezone)}{e.note && <span className="block text-muted">{e.note}</span>}</li>)}</ol>
          {a.type === "SENSOR_THRESHOLD" && a.device_id && <Link to={`/gis?response=watch&device=${a.device_id}`} className={`${linkButton()} -ml-4`}>Pantau zona alat ini</Link>}
        </details>
      </div>
      {a.status !== "RESOLVED" && <div className="flex flex-wrap gap-2 max-md:col-start-2 max-md:not-has-[a]:-ml-4 md:justify-end">
        {!over && <AlertMapLink alert={a} />}
        {can && (a.status === "OPEN" && !over
          ? <Button disabled={action.isPending} onClick={() => action.mutate({ path: `/alerts/${a.id}/acknowledge`, body: {} }, { onSuccess: () => toast("Alert ditandai sedang ditangani"), onError: (e) => toast(e.message, true) })}>Tandai ditangani</Button>
          : <FormDialog trigger="Selesaikan" title="Selesaikan alert" description={a.description} submit="Selesaikan alert" fields={[{ name: "note", label: "Hasil pemeriksaan", type: "textarea" }]} onSubmit={(body) => action.mutateAsync({ path: `/alerts/${a.id}/resolve`, body })} />)}
      </div>}
    </li>
  );
}

function Group({ name, list, note, action }: { name: string; list: AlertItem[]; note?: string; action?: React.ReactNode }) {
  return (
    <section aria-label={name} className="panel min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b border-line pb-2">
        <div><h2 className="text-[1.1875rem]">{name} <span className="font-normal text-muted">{list.length}</span></h2>{note && <p className="text-sm text-muted">{note}</p>}</div>
        {action}
      </div>
      <ul className="divide-y divide-line">{list.map((a) => <Row key={a.id} a={a} />)}</ul>
    </section>
  );
}

export function AlertsPage() {
  const [status, setStatus] = useState("active");
  const [severity, setSeverity] = useState("");
  const query = useSite<Page<AlertItem>>(`/alerts${severity ? `?severity=${severity}` : ""}`);
  const action = useSiteAction();
  const can = useCan("OPERATOR");
  return (
    <>
      <PageHead action={
        <div className="flex gap-3">
          <Field label="Status">{(p) => <Select {...p} value={status} onChange={(e) => setStatus(e.target.value)}><option value="active">Aktif</option><option value="RESOLVED">Selesai</option><option value="">Semua</option></Select>}</Field>
          <Field label="Tingkat">{(p) => <Select {...p} value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">Semua</option>{Object.entries(SEVERITY_TEXT).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select>}</Field>
        </div>
      }>Tandai ditangani saat mulai memeriksa, lalu selesaikan dengan catatan. Alert adalah indikasi, bukan konfirmasi kebakaran.</PageHead>
      <Loaded query={query}>{(data) => {
        const items = data.items.filter((a) => !status || (status === "active" ? a.status !== "RESOLVED" : a.status === status));
        if (!items.length) return <Empty title={status === "active" ? "Tidak ada alert aktif" : "Tidak ada alert pada filter ini"} />;
        const past = items.filter((a) => a.recovered), now = items.filter((a) => !a.recovered);
        return (
          <div className="grid gap-(--gap)">
            {status === "active" && !now.length && <p className="text-lg font-semibold text-low">Tidak ada alert yang masih berlangsung</p>}
            {GROUP.map(([name, types]) => [name, now.filter((a) => types.includes(a.type))] as const).filter(([, list]) => list.length).map(([name, list]) => <Group key={name} name={name} list={list} />)}
            {past.length > 0 && <Group name="Sudah normal kembali" list={past} note="Kondisinya sudah pulih. Tinggal diselesaikan dengan catatan."
              action={can && past.length > 1 && <FormDialog trigger={`Selesaikan ${past.length} alert ini`} title={`Selesaikan ${past.length} alert`} description="Satu catatan dipakai untuk semua alert yang kondisinya sudah normal." submit="Selesaikan semuanya" done={`${past.length} alert diselesaikan`}
                fields={[{ name: "note", label: "Catatan", type: "textarea" }]} onSubmit={async (body) => { for (const a of past) await action.mutateAsync({ path: `/alerts/${a.id}/resolve`, body }); }} />} />}
          </div>
        );
      }}</Loaded>
    </>
  );
}
