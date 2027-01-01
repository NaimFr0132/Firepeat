import { useState } from "react";
import { useSearchParams } from "react-router";
import { DirectResponse } from "./DirectResponse";
import { useCan, useSession, useSite, useSiteAction } from "../api";
import { clock, distance, minutes, ROUTE_STATUS, VERIFY_TEXT } from "../format";
import { MapCanvas } from "../MapCanvas";
import type { Candidate, Layers, RoutePlan } from "../types";
import { Ago, Button, cn, Empty, Field, Loaded, PageHead, Select } from "../ui";


export function ResponsePage() {
  const query = useSite<Layers>("/gis/layers");
  const [params] = useSearchParams();
  if (!params.has("access")) return <Loaded query={query}>{(all) => <DirectResponse layers={all} />}</Loaded>;
  return (
    <>
      <PageHead>Estimasi perjalanan dari pos ke titik akses terverifikasi. Hasilnya bahan perencanaan, bukan izin memasuki lokasi dan bukan perintah berangkat.</PageHead>
      <Loaded query={query}>{(layers) => layers.hotspots.features.length ? <Planner layers={layers} /> : <Empty title="Belum ada hotspot">Rute dapat dihitung setelah ada hotspot di peta.</Empty>}</Loaded>
    </>
  );
}

function Planner({ layers }: { layers: Layers }) {
  const { site } = useSession();
  const [params, setParams] = useSearchParams();
  const can = useCan("OPERATOR");
  const spots = layers.hotspots.features;
  const spot = spots.find((f) => f.properties.id === params.get("hotspot")) ?? spots[0];
  const [post, setPost] = useState("");
  const [access, setAccess] = useState("");
  const [plans, setPlans] = useState<{ key: string; byPost: Record<string, RoutePlan> }>({ key: "", byPost: {} });
  const candidates = useSite<{ candidates: Candidate[] }>(`/hotspots/${spot.properties.id}/post-candidates`);
  const action = useSiteAction<RoutePlan>();
  const zoneName = (id: string | null) => layers.zones.features.find((z) => z.properties.id === id)?.properties.name ?? "di luar zona";
  const points = [...layers.access_points.features].sort((a, b) => Number(b.properties.usable) - Number(a.properties.usable));
  const target = points.find((p) => p.properties.id === access) ?? points[0];
  const status = target?.properties;
  // Hasil hanya berlaku untuk kombinasi hotspot, akses, dan status akses saat dihitung.
  const key = `${spot.properties.id}|${status?.id}|${status?.usable}`;
  const byPost = plans.key === key ? plans.byPost : {};
  const list = [...(candidates.data?.candidates ?? [])].sort((a, b) => {
    const x = byPost[a.post_id]?.duration_s, y = byPost[b.post_id]?.duration_s;
    return x != null && y != null ? x - y : x != null ? -1 : y != null ? 1 : a.straight_distance_m - b.straight_distance_m;
  });
  const chosen = list.find((c) => c.post_id === post) ?? list[0];
  const plan = chosen && byPost[chosen.post_id];
  const expired = plan && Date.parse(plan.expires_at) < Date.now();
  const [error, setError] = useState("");

  async function calculate() {
    setError("");
    setPost("");
    try {
      const results = await Promise.all(candidates.data!.candidates.slice(0, 5).map((c) => action.mutateAsync({ path: "/routes", body: { hotspot_id: spot.properties.id, post_id: c.post_id, access_point_id: status?.id ?? null } }).then((r) => [c.post_id, r] as const)));
      setPlans({ key, byPost: Object.fromEntries(results) });
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <div className="grid gap-(--gap) lg:grid-cols-[24rem_minmax(0,1fr)]">
      <div className="grid content-start gap-5">
        <Field label="Hotspot" hint={`${VERIFY_TEXT[spot.properties.verification_status]}. ${spot.properties.stale ? "Data ini lebih dari 24 jam." : ""}`}>
          {(p) => <Select {...p} value={spot.properties.id} onChange={(e) => setParams({ access: "1", hotspot: e.target.value }, { replace: true })}>{spots.map((f) => <option key={f.properties.id} value={f.properties.id}>{zoneName(f.properties.zone_id)}, {clock(f.properties.observed_at, site.timezone)}</option>)}</Select>}
        </Field>
        {status ? (
          <Field label="Tujuan: titik akses" hint={status.usable ? `Terverifikasi, berlaku sampai ${clock(status.expires_at, site.timezone)}` : undefined} error={status.usable ? undefined : `${status.expired ? "Verifikasi kedaluwarsa" : VERIFY_TEXT[status.verification_status]}. Rute jalan tidak akan dihitung.`}>
            {(p) => <Select {...p} value={status.id} onChange={(e) => setAccess(e.target.value)}>{points.map((a) => <option key={a.properties.id} value={a.properties.id}>{a.properties.name}{a.properties.usable ? "" : ` (${a.properties.expired ? "kedaluwarsa" : VERIFY_TEXT[a.properties.verification_status].toLowerCase()})`}</option>)}</Select>}
          </Field>
        ) : <Empty title="Belum ada titik akses">Hanya jarak garis lurus yang dapat ditampilkan.</Empty>}
        {can ? <Button kind="primary" busy={action.isPending} disabled={!candidates.data?.candidates.length} onClick={calculate}>Hitung rute dari semua pos</Button> : <p className="text-muted">Menghitung rute membutuhkan peran Operator.</p>}
        {error && <p role="alert" className="font-medium text-critical">{error}</p>}
        <div>
          <h2 className="mb-2 text-xl">Kandidat pos</h2>
          <Loaded query={candidates}>{() => list.length === 0 ? <Empty title="Belum ada pos aktif" /> : (
            <ol>
              {list.map((c) => {
                const r = byPost[c.post_id];
                return (
                  <li key={c.post_id}><button type="button" aria-pressed={c === chosen} onClick={() => setPost(c.post_id)} className={cn("w-full rounded-md px-3 py-3 text-left hover:bg-moss-soft active:bg-line", c === chosen && "bg-moss-soft")}>
                    <span className="flex justify-between gap-3 text-lg font-semibold"><span className={cn(c === chosen && "underline underline-offset-4")}>{c.name}</span>{r?.duration_s != null && <span>{minutes(r.duration_s)}</span>}</span>
                    <span className="text-sm text-muted">Garis lurus ke hotspot {distance(c.straight_distance_m)}{r && (r.route_distance_m != null ? `, lewat jalan ${distance(r.route_distance_m)}` : `, ${ROUTE_STATUS[r.status].toLowerCase()}`)}</span>
                  </button></li>
                );
              })}
            </ol>
          )}</Loaded>
          <p className="mt-2 text-sm text-muted">Diurutkan menurut waktu tempuh bila rute sudah dihitung, selain itu menurut jarak garis lurus.</p>
        </div>
      </div>
      <div className="min-w-0">
        <MapCanvas layers={layers} visible={{ devices: false }} route={plan?.status === "ROAD_ROUTE_OK" && !expired ? plan.route_geometry!.coordinates : null} picked={{ kind: "hotspots", id: spot.properties.id }}
          onPick={(p) => p.kind === "hotspots" ? setParams({ access: "1", hotspot: p.id }, { replace: true }) : p.kind === "access_points" ? setAccess(p.id) : p.kind === "posts" && setPost(p.id)} label="Peta rute" className="h-[52vh] min-h-80 rounded-md" />
        <div aria-live="polite" className="pt-4">
          {!plan ? <p className="text-muted">Belum ada rute. Pilih hotspot dan titik akses, lalu hitung.</p> : (
            <>
              <h2 className="text-[1.1875rem]">{expired ? ROUTE_STATUS.EXPIRED : ROUTE_STATUS[plan.status]}: {chosen.name} ke {status?.name ?? "akses"}</h2>
              {plan.error_reason && <p className="mt-1 font-medium text-high">{plan.error_reason}. Tidak ada jarak jalan atau waktu tempuh yang ditampilkan.</p>}
              <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                {([["Waktu tempuh", minutes(plan.duration_s)], ["Lewat jalan", distance(plan.route_distance_m)], ["Akses ke hotspot", distance(plan.access_to_hotspot_m)], ["Garis lurus dari pos", distance(plan.straight_distance_m)]] as const).map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="text-2xl font-semibold">{v}</dd></div>)}
              </dl>
              <p className="mt-3 text-sm text-muted">Dihitung <Ago at={plan.calculated_at} />{plan.provider && `, sumber ${plan.provider === "FIXTURE_NETWORK" ? "jaringan jalan contoh" : "OSRM dan OpenStreetMap"}`}. Jarak akses ke hotspot adalah garis lurus, bukan jalur jalan kaki. {plan.warning}</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
