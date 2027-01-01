import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router";
import { call, useCan, useSession, useSiteAction } from "../api";
import { clock, distance, minutes, num, SOURCE_TEXT, VERIFY_TEXT } from "../format";
import { MapCanvas } from "../MapCanvas";
import { demoRoad, meters, slopeText, terrain, WATCH_M, type Coord, type Road } from "../responseRoute";
import type { Layers } from "../types";
import { Button, Empty, Field, Input, linkButton, Select, useToast } from "../ui";

export function SyncHotspots() {
  const { site } = useSession();
  const action = useSiteAction<{ received: number; added: number }>();
  const toast = useToast();
  if (!useCan("ADMIN")) return null;
  return <Button busy={action.isPending} onClick={() => action.mutate({ path: "/gis/hotspots/sync" }, {
    onSuccess: (r) => toast(r.added ? `${r.added} hotspot baru ditambahkan` : `Tidak ada hotspot baru dari ${r.received} data`),
    onError: (e) => toast(e.message, true),
  })}>{site.data_mode === "LIVE" ? "Ambil data NASA FIRMS" : "Muat hotspot contoh"}</Button>;
}

// Asumsi jalan kaki membawa alat di luar jalan, dihitung dari jarak lurus.
const WALK_MS = 3 / 3.6;

export function DirectResponse({ layers }: { layers: Layers }) {
  const [params] = useSearchParams();
  const devices = layers.devices.features, fires = layers.hotspots.features.filter((f) => f.properties.active);
  const asked = devices.find((f) => f.properties.id === params.get("device"));
  const watch = params.get("response") === "watch";
  const spot = params.has("hotspot") ? fires.find((f) => f.properties.id === params.get("hotspot")) : params.has("device") ? undefined : fires[0];
  // Sensor api tanpa titik terpisah: api berada di sekitar alat, jadi koordinat alat adalah tujuannya.
  const flame = spot || watch ? undefined : asked ?? (params.has("hotspot") || params.has("device") ? undefined : devices.find((f) => f.properties.flame));
  const target = spot ?? (flame?.properties.flame ? flame : undefined);
  const nearest = spot && [...devices].sort((a, b) => meters(a.geometry.coordinates, spot.geometry.coordinates) - meters(b.geometry.coordinates, spot.geometry.coordinates))[0];
  const device = asked ?? nearest ?? flame ?? devices[0];
  if ((params.has("device") && !asked) || (!device && !target)) {
    return <Empty title="Tidak ada lokasi untuk dipantau">Periksa lokasi perangkat pada site ini. <Link className={linkButton()} to="/gis">Buka peta</Link></Empty>;
  }
  return target ? <Directions key={target.properties.id} layers={layers} spot={spot} at={target.geometry.coordinates} device={device} />
    : <Watch layers={layers} device={device} ended={params.has("hotspot")} />;
}

const inZone = (layers: Layers, center: Coord) => layers.hotspots.features.filter((f) => f.properties.active && meters(center, f.geometry.coordinates) <= WATCH_M);

/** Zona virtual tanpa tujuan: titik hanya tergambar bila ada kebakaran aktif di dalamnya. */
function Watch({ layers, device, ended }: { layers: Layers; device: Layers["devices"]["features"][number]; ended: boolean }) {
  const { site } = useSession();
  const navigate = useNavigate();
  const [tilt, setTilt] = useState(false);
  const center = device.geometry.coordinates as Coord;
  const near = inZone(layers, center);
  const response = useMemo(() => ({ device: center, view: "watch" as const }), [center[0], center[1]]);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-x-7">
      <div className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-3"><label className="flex min-w-0 items-center gap-3 font-medium"><span className="max-sm:sr-only">Pusat zona virtual 5 km</span><Select className="w-auto" value={device.properties.id} onChange={(e) => navigate(`/gis?response=watch&device=${e.target.value}`)}>{layers.devices.features.map((d) => <option key={d.properties.id} value={d.properties.id}>{d.properties.name}</option>)}</Select></label><Button aria-pressed={tilt} className="aria-pressed:bg-moss-soft" onClick={() => setTilt(!tilt)}>3D</Button></div>
        <MapCanvas country tilt={tilt} layers={{ ...layers, hotspots: { ...layers.hotspots, features: near } }} response={response} visible={{ zones: false, access_points: false }}
          onPick={(p) => {
            if (p.kind === "devices") navigate(`/gis?response=watch&device=${p.id}`);
            if (p.kind === "hotspots") navigate(`/gis?response=1&hotspot=${p.id}`);
          }} label="Peta zona virtual" className="h-[40dvh] min-h-72 rounded-md md:h-[58dvh]" />
      </div>
      <aside className="grid min-w-0 gap-4">
        <div>
          <h2 className="text-xl">{near.length ? `${near.length} titik api di zona ini` : "Tidak ada kebakaran di zona ini"}</h2>
          <p className="mt-1 text-sm text-muted">{ended && "Titik api yang Anda buka sudah selesai ditangani atau tidak aktif lagi. "}{near.length ? "Pilih titik untuk melihat rute dari posko." : "Titik api dan rutenya muncul di sini saat ada kebakaran."}</p>
        </div>
        {near.length > 0 && <ul className="divide-y divide-line">{near.map((f) => <li key={f.properties.id}>
          <Link className="flex min-h-11 items-center justify-between gap-2 font-semibold text-moss hover:underline" to={`/gis?response=1&hotspot=${f.properties.id}`}>
            <span>{clock(f.properties.observed_at, site.timezone)}</span><span>{distance(meters(center, f.geometry.coordinates))} dari alat</span>
          </Link></li>)}</ul>}
        <div className="-ml-4 flex flex-wrap"><SyncHotspots /><Link to="/gis" className={linkButton()}>Peta semua lokasi</Link></div>
      </aside>
    </div>
  );
}

const Fact = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="flex items-baseline justify-between gap-3 py-2.5"><dt className="text-muted">{k}</dt><dd className="text-right font-semibold">{children}</dd></div>;

function Directions({ layers, spot, at, device }: {
  layers: Layers; spot?: Layers["hotspots"]["features"][number]; at: Coord; device?: Layers["devices"]["features"][number];
}) {
  const { site } = useSession();
  const can = useCan("OPERATOR");
  const [postId, setPost] = useState("");
  const [pin, setPin] = useState<Coord>();
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<"road" | "watch">("road");
  const [tilt, setTilt] = useState(false);
  const center: Coord | undefined = device?.geometry.coordinates;
  const target = pin ?? at;
  const posts = [...layers.posts.features].sort((a, b) => meters(a.geometry.coordinates, target) - meters(b.geometry.coordinates, target));
  const post = posts.find((f) => f.properties.id === postId) ?? posts[0];
  const origin: Coord | undefined = post?.geometry.coordinates;
  const demo = site.data_mode === "SIMULATION";
  const enabled = !!origin && can;
  const road = useQuery({
    queryKey: ["directions", site.id, site.data_mode, post?.properties.id, origin, target],
    enabled, retry: false, refetchInterval: false, staleTime: 60_000,
    queryFn: () => demo ? demoRoad(layers.basemap, origin!, target) :
      call<Road | null>(`/sites/${site.id}/gis/directions`, { method: "POST", body: { post_id: post.properties.id, longitude: target[0], latitude: target[1] } }),
  });
  const path = enabled && !road.isError ? road.data : null;
  const profile = useQuery({
    queryKey: ["elevation", path?.line], enabled: !!path, retry: false, refetchInterval: false, staleTime: Infinity,
    queryFn: () => terrain(path!.line),
  });
  const heights = profile.data;
  const key = JSON.stringify([origin, target, center, view]);
  const response = useMemo(() => ({ origin, target, device: center, view }), [key]);
  const move = (to: Coord) => { setPin(to); setEditing(false); setView("road"); };
  const fromDevice = center ? meters(center, target) : null;
  const walk = path ? meters(path.line.at(-1)!, target) : 0;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-x-7">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-1">
          <Button aria-pressed={view === "road"} className="aria-pressed:bg-moss-soft" onClick={() => setView("road")}>Rute</Button>
          {device && <Button aria-pressed={view === "watch"} className="aria-pressed:bg-moss-soft" onClick={() => setView("watch")}>Zona 5 km</Button>}
          <Button aria-pressed={tilt} className="ml-auto aria-pressed:bg-moss-soft" onClick={() => setTilt(!tilt)}>3D</Button>
        </div>
        <MapCanvas country tilt={tilt} layers={layers} response={response} route={path?.line} visible={{ zones: false, access_points: false, hotspots: false }}
          onPick={(p) => { if (p.kind === "posts") { setPost(p.id); setView("road"); } }}
          onDraw={editing ? move : undefined} label="Peta rute respons" className="h-[40dvh] min-h-72 rounded-md md:h-[58dvh]" />
        <p className="mt-3 text-sm text-muted">{editing ? "Ketuk lokasi api yang benar pada peta." : "Garis biru: jalan kendaraan. Garis putus-putus: sisa jarak lurus di luar jalan, jalurnya perlu dicek di lapangan."}</p>
      </div>
      <aside className="grid min-w-0 gap-5">
        <div>
          <h2 className="text-xl">{pin ? "Titik api (dipindahkan)" : spot ? "Titik api" : `Api di dekat ${device!.properties.name}`}</h2>
          <p className="mt-1 text-lg font-medium">{target[1].toFixed(5)}, {target[0].toFixed(5)}</p>
          {device && fromDevice !== null && (spot || pin) && <p className="mt-1 font-medium">{distance(fromDevice)} dari {device.properties.name}{fromDevice > WATCH_M && ", di luar zona 5 km"}</p>}
          <p className="mt-1 text-sm text-muted">{pin ? "Posisi sementara dari Anda. Data asli tidak berubah." : spot
            ? `${SOURCE_TEXT[spot.properties.source]}, ${clock(spot.properties.observed_at, site.timezone)}. ${VERIFY_TEXT[spot.properties.verification_status]}.`
            : "Terdeteksi langsung oleh sensor api, jadi koordinat alat dipakai sebagai tujuan."}</p>
        </div>
        <div aria-live="polite">
          {!post ? <Empty title="Belum ada pos aktif" /> : !can ? <p>Penghitungan rute memerlukan peran Operator.</p> : road.isPending ? <p role="status">Menghitung rute…</p> : road.isError ? <p role="alert">{road.error.message} <Button onClick={() => road.refetch()}>Coba lagi</Button></p> : !path ?
            <p className="text-high">Rute jalan tidak tersedia. Pilih posko lain atau periksa titik tujuan.</p> :
            <>
              <h3 className="text-sm text-muted">Perkiraan sampai titik api</h3>
              <p className="mt-1 text-3xl font-semibold text-moss">{minutes(path.seconds + walk / WALK_MS)} <span className="text-xl text-ink">({distance(path.meters + walk)})</span></p>
              <dl className="mt-2 divide-y divide-line">
                <Fact k="Berkendara">{minutes(path.seconds)}, {distance(path.meters)}</Fact>
                {walk >= 1 && <Fact k="Lanjut jalan kaki">{minutes(walk / WALK_MS)}, {distance(walk)}</Fact>}
                <Fact k="Medan jalan">{heights ? `${slopeText(heights.slope)}, menanjak ${num(heights.climb)} m` : profile.isPending ? "Membaca…" : "Tidak ada data"}</Fact>
              </dl>
              {heights && <>
                <svg role="img" aria-label={`Profil elevasi jalan dari posko, ${heights.low} sampai ${heights.high} meter`} viewBox="0 0 300 58" className="mt-2 w-full text-moss">
                  <polygon points={`0,58 ${heights.points} 300,58`} fill="currentColor" opacity="0.12" />
                  <polyline points={heights.points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                </svg>
                <p className="mt-1 text-sm text-muted">Ketinggian {heights.low} sampai {heights.high} m, kemiringan rata-rata {num(heights.slope)}%.</p>
              </>}
              <p className="mt-2 text-sm text-muted">{demo ? "Kecepatan diasumsikan menurut kelas jalan contoh." : "Waktu berkendara dari OSRM."} Jalan kaki diasumsikan 3 km/jam pada garis lurus. Kondisi permukaan jalan belum diketahui.</p>
            </>}
        </div>
        {post && <Field label="Posko keberangkatan">{(p) => <Select {...p} value={post.properties.id} onChange={(e) => { setPost(e.target.value); setView("road"); }}>{posts.map((f) => <option key={f.properties.id} value={f.properties.id}>{f.properties.name} ({distance(meters(f.geometry.coordinates, target))} lurus)</option>)}</Select>}</Field>}
        <div>
          <div className="flex flex-wrap">
            {can && <Button onClick={() => setEditing(!editing)}>{editing ? "Batal" : "Pindahkan pin"}</Button>}
            {pin && <Button onClick={() => { setPin(undefined); setEditing(false); setView("road"); }}>Kembalikan titik</Button>}
            {spot && !pin && <Link to={`/response?access=1&hotspot=${spot.properties.id}`} className={linkButton()}>Rute lewat titik akses</Link>}
            <Link to="/gis" className={linkButton()}>Peta semua lokasi</Link>
          </div>
          {editing && <form className="grid grid-cols-2 gap-2" onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            move([Number(data.get("lon")), Number(data.get("lat"))]);
          }}>
            <Field label="Lintang">{(p) => <Input {...p} name="lat" type="number" min="-85" max="85" step="any" required defaultValue={target[1]} />}</Field>
            <Field label="Bujur">{(p) => <Input {...p} name="lon" type="number" min="-180" max="180" step="any" required defaultValue={target[0]} />}</Field>
            <Button className="col-span-2" type="submit" kind="primary">Gunakan koordinat</Button>
          </form>}
        </div>
      </aside>
    </div>
  );
}
