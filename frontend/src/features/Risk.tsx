import { useSession, useSite } from "../api";
import { TimeChart } from "../Chart";
import { METRIC, num, unitOf } from "../format";
import type { Explanation, Level, Metric, Page } from "../types";
import { Ago, Empty, Loaded, PageHead, Panel, Tag } from "../ui";
import { reasonText } from "./Overview";

interface RiskList {
  rule_version: string; factors: { metric: Metric; safe: number; worst: number; weight: number }[];
  items: { zone_id: string; zone_name: string; assessment: { score: number | null; level: Level; assessed_at: string; rule_version: string; explanation: Explanation } | null; trend: { t: string; score: number | null }[] }[];
}

export function RiskPage() {
  const { site } = useSession();
  const risk = useSite<RiskList>("/risk");
  const models = useSite<Page<{ version: string; status: string }>>("/models");
  return (
    <>
      <PageHead>Zona paling berisiko di atas. Skor memakai aturan berbobot, bukan ramalan, dan belum dikalibrasi untuk gambut setempat.</PageHead>
      <Loaded query={risk}>{(data) => data.items.length === 0 ? <Empty title="Belum ada zona untuk dinilai" /> : (
        <div className="grid gap-(--gap)">
          {[...data.items].sort((a, b) => (b.assessment?.score ?? 101) - (a.assessment?.score ?? 101)).map(({ zone_id, zone_name, assessment: a, trend }) => (
            <section key={zone_id} aria-label={zone_name} className="panel grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <h2 className="text-[1.1875rem]">{zone_name}</h2>
                {a ? <>
                  {a.score !== null && <p className="mt-2 text-6xl leading-none font-semibold tracking-[-0.05em] tabular-nums">{num(a.score)}</p>}
                  <p className="mt-2"><Tag level={a.level} /></p>
                  <p className="mt-2 text-sm text-muted">Dinilai <Ago at={a.assessed_at} /></p>
                </> : <p className="mt-2 text-muted">Belum dinilai. Menunggu data sensor.</p>}
              </div>
              <div>
                <h3 className="text-lg">Asal skor</h3>
                {a && a.level === "UNKNOWN" && <p className="mt-2">{reasonText({ explanation: a.explanation, level: a.level })}</p>}
                <ul className="mt-2 grid gap-3">
                  {a?.explanation.factors.map((f) => (
                    <li key={f.metric}>
                      <p className="flex justify-between gap-3"><span>{METRIC[f.metric].name}, {num(f.value, METRIC[f.metric].digits)}{unitOf(f.metric)}</span><span className="font-semibold tabular-nums">{num(f.points)} dari {num(f.weight * 100)}</span></p>
                      <div aria-hidden="true" className="mt-1 h-2.5 rounded-sm bg-line"><div className="h-full rounded-sm bg-peat-3" style={{ width: `${f.severity * 100}%` }} /></div>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="min-w-0">
                <h3 className="text-lg">Perubahan terakhir</h3>
                {trend.length > 1 ? <TimeChart points={trend.map((p) => ({ t: p.t, avg: p.score }))} unit="dari 100" range={[0, 100]} tz={site.timezone} height={190} label={`Riwayat skor ${zone_name}`} /> : <p className="mt-2 text-muted">Riwayat muncul setelah beberapa penilaian.</p>}
              </div>
            </section>
          ))}
          <details><summary className="min-h-11 py-2 text-[1.1875rem] font-semibold hover:underline">Cara skor dihitung</summary>
          <div className="mt-4 grid gap-(--gap) lg:grid-cols-2">
            <Panel title="Aturan yang dipakai" note={`Versi ${data.rule_version}. Setiap nilai diubah menjadi 0 sampai 1 di antara dua titik ini.`}>
              <div className="overflow-x-auto"><table className="w-full text-left">
                <thead className="text-sm text-muted"><tr><th className="py-2 pr-3 font-medium">Indikator</th><th className="pr-3 text-right font-medium">Aman</th><th className="pr-3 text-right font-medium">Terburuk</th><th className="text-right font-medium">Bobot</th></tr></thead>
                <tbody className="divide-y divide-line">{data.factors.map((f) => <tr key={f.metric}><td className="py-2 pr-3">{METRIC[f.metric].name}</td><td className="pr-3 text-right">{f.safe}</td><td className="pr-3 text-right">{f.worst}</td><td className="text-right">{num(f.weight * 100)}%</td></tr>)}</tbody>
              </table></div>
              <p className="mt-3 text-sm text-muted">Tingkat: Sedang mulai 25, Tinggi mulai 50, Kritis mulai 75. Sensor api tidak masuk skor dan memicu alert tersendiri. Bila satu indikator tidak punya data baru, hasilnya Tidak diketahui.</p>
            </Panel>
            <Panel title="Model machine learning">
              <Loaded query={models}>{(m) => m.items.length ? <ul>{m.items.map((x) => <li key={x.version}>{x.version}: {x.status}</li>)}</ul> : <p className="max-w-[60ch]">Belum ada model. ML baru dapat dipakai setelah tersedia data historis berlabel, evaluasi pada data uji terpisah, dan horizon prediksi yang disepakati.</p>}</Loaded>
            </Panel>
          </div>
          </details>
        </div>
      )}</Loaded>
    </>
  );
}
