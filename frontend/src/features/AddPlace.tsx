import { useEffect, useState } from "react";
import { ApiFailure, useSite, useSiteAction } from "../api";
import type { Picked } from "../MapCanvas";
import type { Page } from "../types";
import { Button, Field, Input, Select, useToast } from "../ui";

export type Draft = [number, number][];
const KIND = {
  posts: { name: "Pos pemantau", path: "/posts" },
  devices: { name: "Node sensor", path: "/devices" },
  access_points: { name: "Titik akses", path: "/access-points" },
  zones: { name: "Zona gambut", path: "/zones" },
} as const;
export type PlaceKind = keyof typeof KIND;

/** Menambah lokasi langsung dari peta. Klik peta mengisi draft; koordinat titik juga bisa diketik. */
export function AddPlace({ kind, setKind, draft, setDraft, onClose }: {
  kind: PlaceKind; setKind: (k: PlaceKind) => void; draft: Draft; setDraft: (d: Draft) => void; onClose: (saved?: Picked) => void;
}) {
  const zones = useSite<Page<{ id: string; name: string }>>("/zones");
  const action = useSiteAction<{ id: string }>();
  const toast = useToast();
  const [error, setError] = useState("");
  const [typed, setTyped] = useState<{ lat: string; lon: string } | null>(null);
  useEffect(() => setError(""), [draft]);
  const zone = kind === "zones", at = draft[0];
  // Klik peta sesudah mengetik menang: ketikan hanya berlaku selama masih cocok dengan titiknya.
  const live = typed && (!at || !typed.lat || !typed.lon || (Number(typed.lat) === at[1] && Number(typed.lon) === at[0])) ? typed : null;
  const lat = live?.lat ?? (at ? String(at[1]) : ""), lon = live?.lon ?? (at ? String(at[0]) : "");
  const type = (next: { lat: string; lon: string }) => {
    setTyped(next);
    const [y, x] = [Number(next.lat), Number(next.lon)];
    if (next.lat && next.lon && Math.abs(y) <= 90 && Math.abs(x) <= 180) setDraft([[x, y]]);
  };
  return (
    <form className="grid gap-4" onSubmit={async (e) => {
      e.preventDefault();
      setError("");
      if (zone ? draft.length < 3 : !at) return setError(zone ? "Klik minimal tiga titik di peta untuk membentuk zona." : "Klik peta untuk menaruh titik, atau isi koordinatnya.");
      const { code, name, zone_id, source } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
      const point = { name, longitude: at[0], latitude: at[1] };
      const body = {
        posts: { ...point, code },
        devices: { ...point, device_code: code, zone_id: zone_id || null },
        access_points: { ...point, zone_id: zone_id || null },
        zones: { name, code, source, boundary: { type: "Polygon", coordinates: [[...draft, draft[0]]] } },
      }[kind];
      try {
        const made = await action.mutateAsync({ path: KIND[kind].path, body });
        toast(`${name} ditambahkan ke peta`);
        onClose({ kind, id: made.id });
      } catch (x) {
        setError(x instanceof ApiFailure && x.code === "INVALID_GEOMETRY" ? "Garis batasnya saling memotong. Klik titik berurutan mengelilingi zona." : (x as Error).message);
      }
    }}>
      <h2 className="text-[1.1875rem]">Tambah lokasi</h2>
      <Field label="Jenis">{(p) => <Select {...p} value={kind} onChange={(e) => { setKind(e.target.value as PlaceKind); setDraft([]); setTyped(null); setError(""); }}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</Select>}</Field>
      {zone
        ? <div>
            <p role="status">{draft.length === 0 ? "Klik peta di setiap sudut zona, berurutan mengelilinginya." : `${draft.length} titik. ${draft.length < 3 ? "Minimal tiga." : "Tambah lagi atau simpan."}`}</p>
            {draft.length > 0 && <Button className="mt-2" onClick={() => setDraft(draft.slice(0, -1))}>Hapus titik terakhir</Button>}
          </div>
        : <>
            <p>Klik peta untuk menaruh titik. Klik lagi untuk memindahkannya.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Lintang">{(p) => <Input {...p} type="number" step="any" min={-90} max={90} required value={lat} onChange={(e) => type({ lat: e.target.value, lon })} />}</Field>
              <Field label="Bujur">{(p) => <Input {...p} type="number" step="any" min={-180} max={180} required value={lon} onChange={(e) => type({ lat, lon: e.target.value })} />}</Field>
            </div>
          </>}
      <Field label="Nama">{(p) => <Input {...p} name="name" required minLength={2} maxLength={80} autoComplete="off" />}</Field>
      {kind !== "access_points" && <Field label="Kode" hint={kind === "devices" ? "Harus sama dengan kode di firmware, contoh node-04" : "Huruf kecil, angka, tanda hubung"}>{(p) => <Input {...p} name="code" required pattern="[a-z0-9][a-z0-9\-]{1,38}" title="Huruf kecil, angka, dan tanda hubung, minimal 2 karakter" autoComplete="off" />}</Field>}
      {(kind === "devices" || kind === "access_points") && <Field label="Zona">{(p) => <Select {...p} name="zone_id"><option value="">Belum ditentukan</option>{zones.data?.items.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</Select>}</Field>}
      {zone && <Field label="Sumber batas" hint="Dari mana batas ini diketahui">{(p) => <Input {...p} name="source" required minLength={2} defaultValue="Digambar di peta FIREPEAT" />}</Field>}
      {error && <p role="alert" className="font-medium text-critical">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" kind="primary" busy={action.isPending}>Simpan lokasi</Button>
        <Button onClick={() => onClose()}>Batal</Button>
      </div>
    </form>
  );
}
