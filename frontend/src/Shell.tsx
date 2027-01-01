import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { useCan, useRealtime, useSession, useSite, useSiteAction } from "./api";
import { Clock } from "./Clock";
import { FloatingNav } from "./aceternity/floating-navbar";
import PinCluster from "./reactbits/PinCluster";
import { Icon, Logo, type IconName } from "./Icon";
import { Ago, Button, cn, Field, linkButton, Modal, Select, ThemeButton, useToast } from "./ui";
import type { Overview } from "./types";

const NAV: [string, [string, string, IconName][]][] = [
  ["Pantau", [["/overview", "Ringkasan", "overview"], ["/monitoring", "Sensor langsung", "sensor"], ["/gis", "Peta GIS", "map"]]],
  ["Nilai dan tanggapi", [["/alerts", "Alert", "alert"], ["/prediction", "Skor risiko", "risk"], ["/response", "Rute respons", "route"]]],
  ["Kendalikan", [["/water-control", "Pompa air", "pump"], ["/iot", "Perangkat IoT", "device"]]],
  ["Arsip", [["/reports", "Laporan", "report"], ["/users", "Pengguna", "users"]]],
];
const TITLES = Object.fromEntries(NAV.flatMap(([, items]) => items.map(([to, text]) => [to, text])));

function Nav({ alerts, admin, children }: { alerts: number; admin: boolean; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    const bar = nav.current!;
    const active = bar.querySelector<HTMLElement>("[aria-current]");
    if (!active) return;
    bar.style.setProperty("--active-x", active.offsetLeft + "px");
    bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
  }, [pathname, admin]);
  return (
    <nav ref={nav} aria-label="Utama" className="dock">
      <span className="dock-indicator" aria-hidden="true" />
      {NAV.map(([group, items]) => (
        <ul key={group} aria-label={group}>
          {items.filter(([to]) => to !== "/users" || admin).map(([to, text, icon]) => (
            <li key={to}>
              <NavLink to={to} aria-label={text} title={text}>
                <Icon name={icon} size={23} />
                <span className="dock-label">{text}</span>
                {to === "/alerts" && alerts > 0 && <span className="absolute -top-1 -right-1 min-w-5 rounded-full bg-critical px-1 text-center text-xs leading-5 text-on-status">{alerts}</span>}
              </NavLink>
            </li>
          ))}
        </ul>
      ))}
      {children}
    </nav>
  );
}

function SitePicker() {
  const { me, site, setSite } = useSession();
  const [open, setOpen] = useState(false);
  const pins = me.sites.map((s, i) => ({
    id: s.id, title: s.name, detail: s.data_mode === "LIVE" ? "Live" : "Simulasi",
    color: ["#e4e4e7", "#91ccff", "#ffc179", "#c7adff"][i % 4],
  }));
  function choose(id: string) {
    setOpen(false);
    setSite(id);
  }
  return <>
    <Button className="min-w-0 max-md:order-2 max-md:flex-1 md:max-w-60" aria-label={`Pilih lokasi, ${site.name}`} onClick={() => setOpen(true)}>
      <Icon name="pin" className="text-moss" /><span className="truncate">{site.name}</span>
    </Button>
    <Modal open={open} onOpenChange={setOpen} title="Pilih lokasi" description="Posisi pin hanya ilustrasi.">
      <PinCluster className="mx-auto" defaultOpen pins={pins} value={site.id} onChange={choose} surfaceColor="var(--bg)" inkColor="var(--ink)" />
      <div className="mt-3 grid gap-1">
        {pins.map((pin) => <button key={pin.id} type="button" aria-pressed={pin.id === site.id} onClick={() => choose(pin.id)}
          className="flex min-h-12 items-center gap-3 rounded-md px-3 text-left hover:bg-button aria-pressed:bg-moss-soft">
          <span style={{background: pin.color}} className="size-3 shrink-0 rounded-full" />{pin.title}
          <span className="ml-auto text-sm text-muted">{pin.detail}</span>
        </button>)}
      </div>
    </Modal>
  </>;
}

const SCENARIO: [string, string, string][] = [
  ["normal", "Normal", "Nilai kembali ke kondisi dasar node."],
  ["dry_soil", "Tanah mengering", "Tanah turun di bawah batas, suhu naik."],
  ["flame_alert", "Indikasi api", "Titik api muncul di zona virtual 5 km, asap naik, dan sensor api aktif."],
  ["offline", "Node mati", "Node berhenti mengirim kabar."],
];
function ScenarioDialog({ devices }: { devices: Overview["devices"] }) {
  const [open, setOpen] = useState(false);
  const [device, setDevice] = useState("");
  const action = useSiteAction();
  const toast = useToast();
  if (!devices.length) return null;
  return (
    <>
      <Button className="max-[910px]:size-11 max-[910px]:px-0 max-md:order-2" onClick={() => setOpen(true)}><Icon name="scenario" /><span className="max-[910px]:sr-only">Skenario demo</span></Button>
      <Modal open={open} onOpenChange={setOpen} title="Skenario demo" description="Mengubah perangkat simulasi. Perangkat nyata tidak terpengaruh.">
        <Field label="Node">{(p) => <Select {...p} value={device || devices[0].id} onChange={(e) => setDevice(e.target.value)}>{devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}</Field>
        <ul className="mt-4 divide-y divide-line">
          {SCENARIO.map(([id, name, text]) => (
            <li key={id} className="flex items-center justify-between gap-4 py-3">
              <span><span className="block font-semibold">{name}</span><span className="text-sm text-muted">{text}</span></span>
              <Button aria-label={`Jalankan ${name}`} disabled={action.isPending} onClick={() => action.mutate({ path: "/simulation/scenario", body: { device_id: device || devices[0].id, scenario: id } }, {
                onSuccess: () => { toast(`Skenario ${name} dikirim. Perubahan terlihat dalam sekitar 20 detik.`); setOpen(false); },
                onError: (e) => toast(e.message, true),
              })}>Jalankan</Button>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}

export function Shell({ children, onLogout }: { children: ReactNode; onLogout: () => Promise<void> }) {
  const { me, site } = useSession();
  const link = useRealtime(site.id);
  const { pathname } = useLocation();
  const [showDock, setShowDock] = useState(true);
  const overview = useSite<Overview>("/overview");
  const main = useRef<HTMLElement>(null);
  const alerts = Object.values(overview.data?.alerts.active ?? {}).reduce((a, b) => a + b, 0);
  const simulated = site.data_mode === "SIMULATION";
  const canAct = useCan("OPERATOR"), admin = useCan("ADMIN");
  const toast = useToast();
  const title = TITLES[pathname] ?? "Ringkasan";
  const logout = () => onLogout().catch(() => toast("Gagal keluar. Coba lagi.", true));

  useEffect(() => { setShowDock(true); document.title = `${title} | FIREPEAT`; main.current?.scrollTo(0, 0); }, [pathname]);

  const exit = <button type="button" onClick={logout} aria-label={`Keluar dari ${me.display_name}`} title={`Keluar (${me.email})`}><Icon name="logout" size={22} /><span className="dock-label">Keluar</span></button>;

  return (
    <>
      <a href="#isi" className="sr-only z-50 rounded-md bg-ink px-4 py-3 text-bg focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Lewati ke isi</a>
      <div className="window flex h-dvh">
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="glass-toolbar bg-side px-4 pb-3 md:px-(--pad)">
            <div className="flex flex-wrap items-center gap-x-2 py-2 md:min-h-20">
              <span className="hidden sm:block" title="FIREPEAT"><Logo /></span>
              <h1 className="mr-auto min-w-0 text-xl tracking-[-0.03em] md:text-[clamp(22px,2vw,32px)] md:tracking-[-0.045em]">{title}</h1>
              <span aria-hidden="true" className="order-1 basis-full md:hidden" />
              <p className="flex items-center gap-2 text-[0.8125rem] leading-tight text-muted max-md:order-2" role="status">
                <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", link === "open" ? "bg-low" : "bg-high")} />
                <span><span className={cn("block font-semibold", link === "open" ? "text-ink max-xl:sr-only" : "text-high")}>{link === "open" ? "Terhubung ke server" : link === "connecting" ? "Menghubungkan…" : "Terputus, mencoba lagi"}</span>
                  <span className="block">Data <Ago at={overview.data?.last_telemetry_at ?? null} /></span></span>
              </p>
              <SitePicker />
              {simulated && canAct && <ScenarioDialog devices={overview.data?.devices ?? []} />}
              <div className="glass-selection flex rounded-full text-ink">
                <ThemeButton className="rounded-full text-ink" />
                <Link to="/alerts" aria-label={`Buka alert, ${alerts} aktif`} title="Buka alert" className={cn(linkButton(), "relative size-11 rounded-full px-0 text-ink")}><Icon name="alert" size={20} />{alerts > 0 && <span aria-hidden="true" className="absolute -top-1 -right-1 min-w-5 rounded-full bg-critical px-1 text-center text-xs leading-5 font-semibold text-on-status">{alerts}</span>}</Link>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 text-[0.8125rem]">
              <span><span className={cn("mr-2 font-semibold", simulated ? "text-moderate" : "text-low")}>{simulated ? "Simulasi" : "Live"}</span><span className="text-muted">{simulated ? "Data simulasi tidak mencerminkan kondisi lapangan" : "Data berasal dari perangkat lapangan"}</span></span>
              <Clock />
            </div>
          </header>
          <main id="isi" ref={main} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none md:p-(--pad)">
            {children}
            <footer className="pt-8 text-[0.8125rem] text-muted">Prototipe IYSE UMS 2027.</footer>
          </main>
          <FloatingNav container={main} dock={{ visible: showDock, onChange: setShowDock }} className="dock-bar">
            <Nav alerts={alerts} admin={admin}>{exit}</Nav>
          </FloatingNav>
        </div>
      </div>
    </>
  );
}
