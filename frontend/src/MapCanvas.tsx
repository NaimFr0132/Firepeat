import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibre from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useRef, useState } from "react";
import { CONNECTION_TEXT, LEVEL_TEXT, SOURCE_TEXT, VERIFY_TEXT } from "./format";
import { cssVar, reducedMotion, useTheme } from "./theme";
import { INDONESIA, type Region } from "./RegionPicker";
import type { Collection, Layers } from "./types";
import { ring, WATCH_M, type Coord } from "./responseRoute";

maplibre.setWorkerUrl(workerUrl);

export type Kind = "zones" | "posts" | "devices" | "hotspots" | "access_points";
export interface Picked { kind: Kind; id: string }
interface Props {
  layers: Layers; visible?: Partial<Record<Kind, boolean>>; route?: [number, number][] | null; picked?: Picked | null;
  response?: { target?: Coord; origin?: Coord; device?: Coord; view: "road" | "watch" };
  onPick?: (p: Picked) => void; className?: string; label: string; interactive?: boolean;
  /** Tampilkan peta Indonesia dengan batas daerah; region memindahkan pandangan ke daerah itu. */
  country?: boolean; region?: Region | null;
  /** Tampilan miring dengan bentuk medan. */
  tilt?: boolean;
  /** Bila diisi, klik peta memanggil onDraw, dan draft digambar sebagai titik atau bidang. */
  onDraw?: (at: [number, number]) => void; draft?: [number, number][];
}
/** Elevasi disimpan lokal dan hanya mencakup sekitar Gunung Lawu; di luar itu medan digambar datar. */
const DEM = { type: "raster-dem" as const, tiles: [`${location.origin}/geo/dem/{z}/{x}/{y}.png`], encoding: "terrarium" as const, tileSize: 256, minzoom: 9, maxzoom: 12, bounds: [111.02, -7.74, 111.3, -7.54] as [number, number, number, number] };
const EMPTY: Collection = { type: "FeatureCollection", features: [] };

/** Simbol buatan sendiri: bentuk berbeda per jenis supaya tidak bergantung pada warna. */
export const SYMBOL: Record<Exclude<Kind, "zones">, string> = {
  posts: '<path d="M3 20V9l8-6 8 6v11z" fill="var(--moss)" stroke="var(--raised)" stroke-width="2"/>',
  devices: '<circle cx="11" cy="11" r="8" fill="var(--c)" stroke="var(--raised)" stroke-width="2"/><circle cx="11" cy="11" r="2.5" fill="var(--raised)"/>',
  hotspots: '<path d="M11 1l10 18H1z" fill="var(--c)" stroke="var(--raised)" stroke-width="2"/>',
  access_points: '<path d="M11 1l10 10-10 10L1 11z" fill="var(--c)" stroke="var(--raised)" stroke-width="2"/>',
};

function describe(kind: Kind, p: any): { text: string; color: string } {
  if (kind === "posts") return { text: p.name, color: "--moss" };
  if (kind === "devices") return { text: `${p.name}, ${CONNECTION_TEXT[p.connection as keyof typeof CONNECTION_TEXT]}`, color: p.connection === "ONLINE" ? "--water" : "--unknown" };
  if (kind === "hotspots") return { text: `Hotspot ${SOURCE_TEXT[p.source]}, ${VERIFY_TEXT[p.verification_status]}${p.stale ? ", data lama" : ""}`, color: p.stale || p.verification_status === "DISMISSED" ? "--unknown" : p.verification_status === "CONFIRMED" ? "--critical" : "--high" };
  if (kind === "access_points") return { text: `${p.name}, ${p.expired ? "verifikasi kedaluwarsa" : VERIFY_TEXT[p.verification_status]}`, color: p.usable ? "--low" : p.verification_status === "BLOCKED" ? "--critical" : "--unknown" };
  return { text: `${p.name}, risiko ${LEVEL_TEXT[p.level as keyof typeof LEVEL_TEXT]}`, color: "--ink" };
}

function bounds(layers: Layers) {
  const box = new maplibre.LngLatBounds();
  const walk = (c: any): void => { typeof c[0] === "number" ? box.extend(c) : c.forEach(walk); };
  for (const key of ["zones", "posts", "devices", "access_points", "hotspots"] as const) layers[key].features.forEach((f) => walk(f.geometry.coordinates));
  return box;
}
const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">kontributor OpenStreetMap</a>';

export function MapCanvas({ layers, visible = {}, route, response, picked, onPick, className, label, interactive = true, country = false, region = null, tilt = false, onDraw, draft }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibre.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const { theme } = useTheme();
  const pick = useRef(onPick);
  pick.current = onPick;
  const empty = bounds(layers).isEmpty();
  const draw = useRef(onDraw);
  draw.current = onDraw;
  const view = tilt ? { pitch: 62, bearing: 75 } : { pitch: 0, bearing: 0 };
  const latest = useRef(layers);
  latest.current = layers;
  const mapped = layers.basemap.features.length > 0 || country;

  useEffect(() => {
    if (empty && !country) return;
    let instance: maplibre.Map;
    try {
      instance = new maplibre.Map({
        container: box.current!, bounds: empty ? INDONESIA.bbox : bounds(layers), fitBoundsOptions: { padding: interactive ? 44 : 30, ...view }, attributionControl: mapped ? { compact: false, customAttribution: OSM } : false, interactive,
        cooperativeGestures: interactive, dragRotate: false, pitchWithRotate: false,
        locale: { "CooperativeGesturesHandler.WindowsHelpText": "Gunakan Ctrl + gulir untuk memperbesar peta", "CooperativeGesturesHandler.MacHelpText": "Gunakan ⌘ + gulir untuk memperbesar peta", "CooperativeGesturesHandler.MobileHelpText": "Gunakan dua jari untuk menggeser peta", "NavigationControl.ZoomIn": "Perbesar", "NavigationControl.ZoomOut": "Perkecil", "NavigationControl.ResetBearing": "Seret untuk memutar, klik untuk menghadap utara" },
        style: { version: 8, sources: {}, layers: [{ id: "land", type: "background", paint: { "background-color": cssVar(country ? "--map-sea" : "--map-land") } }] },
      });
    } catch { setFailed(true); return; }
    if (interactive) instance.addControl(new maplibre.NavigationControl({ showCompass: country, visualizePitch: true }), "top-right");
    instance.addControl(new maplibre.ScaleControl({ unit: "metric" }), "bottom-left");
    instance.on("load", () => {
      const shade = () => {
        instance.addSource("bayangan", DEM);
        instance.addLayer({ id: "bayangan", type: "hillshade", source: "bayangan", minzoom: 10.5, paint: { "hillshade-exaggeration": 0.35 } });
      };
      if (!country) shade();
      if (country) {
        const line = (id: string, source: string, width: number, more: object = {}) => instance.addLayer({ id, type: "line", source, paint: { "line-color": cssVar("--control"), "line-width": width }, ...more } as any);
        for (const id of ["provinsi", "kabupaten"]) instance.addSource(id, { type: "geojson", data: new URL(`/geo/${id}.json`, location.href).href });
        instance.addLayer({ id: "daratan", type: "fill", source: "provinsi", paint: { "fill-color": cssVar("--map-land") } });
        instance.addSource("medan", DEM);
        shade();
        line("batas-kabupaten", "kabupaten", 0.7, { minzoom: 6 });
        line("batas-provinsi", "provinsi", 1.3);
        for (const id of ["provinsi", "kabupaten"]) instance.addLayer({ id: `pilihan-${id}`, type: "line", source: id, filter: ["==", ["get", "id"], ""], layout: { "line-join": "round" }, paint: { "line-color": cssVar("--ink"), "line-width": 3 } });
      }
      for (const id of ["basemap", "zones", "route", "coverage", "gap"]) instance.addSource(id, { type: "geojson", data: EMPTY as any });
      const kind = (k: string): any => ["==", ["get", "kind"], k];
      instance.addLayer({ id: "zone-fill", type: "fill", source: "zones", paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["get", "picked"], 0.5, 0.28] } });
      instance.addLayer({ id: "river", type: "line", source: "basemap", filter: kind("river"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": cssVar("--map-river"), "line-width": 9 } });
      instance.addLayer({ id: "canal", type: "line", source: "basemap", filter: kind("canal"), paint: { "line-color": cssVar("--map-river"), "line-width": 3 } });
      instance.addLayer({ id: "road", type: "line", source: "basemap", filter: kind("road"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": cssVar("--map-road"), "line-width": 2.5 } });
      instance.addLayer({ id: "zone-line", type: "line", source: "zones", paint: { "line-color": ["get", "color"], "line-width": ["case", ["get", "picked"], 4, 2] } });
      instance.addLayer({ id: "coverage-fill", type: "fill", source: "coverage", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.09 } });
      instance.addLayer({ id: "coverage-edge", type: "line", source: "coverage", paint: { "line-color": ["get", "color"], "line-width": 2 } });
      instance.addLayer({ id: "gap", type: "line", source: "gap", paint: { "line-color": cssVar("--critical"), "line-width": 3, "line-dasharray": [2, 2] } });
      instance.addLayer({ id: "route-case", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": cssVar("--raised"), "line-width": 10 } });
      instance.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": cssVar("--water"), "line-width": 6 } });
      instance.addSource("draft", { type: "geojson", data: EMPTY as any });
      instance.addLayer({ id: "draft-fill", type: "fill", source: "draft", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": cssVar("--water"), "fill-opacity": 0.35 } });
      instance.addLayer({ id: "draft-line", type: "line", source: "draft", filter: ["!=", ["geometry-type"], "Point"], paint: { "line-color": cssVar("--water"), "line-width": 3 } });
      instance.addLayer({ id: "draft-point", type: "circle", source: "draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 7, "circle-color": cssVar("--water"), "circle-stroke-color": cssVar("--raised"), "circle-stroke-width": 3 } });
      instance.on("click", (e) => draw.current?.([Number(e.lngLat.lng.toFixed(5)), Number(e.lngLat.lat.toFixed(5))]));
      setMap(instance);
    });
    return () => { setMap(null); instance.remove(); };
    // Peta dibuat ulang saat tema berganti; perubahan data ditangani efek di bawah.
  }, [theme, empty, interactive, country, mapped]);

  useEffect(() => {
    if (!map) return;
    (map.getSource("basemap") as maplibre.GeoJSONSource).setData(layers.basemap as any);
    (map.getSource("zones") as maplibre.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: visible.zones === false ? [] : layers.zones.features.map((f) => ({ ...f, properties: { color: cssVar(`--${f.properties.level.toLowerCase()}`), picked: picked?.kind === "zones" && picked.id === f.properties.id } })) as any,
    });
  }, [map, layers, visible.zones, picked]);

  useEffect(() => {
    if (!map || !country) return;
    map.setTerrain(tilt ? { source: "medan", exaggeration: 1.4 } : null);
    map.dragRotate[tilt ? "enable" : "disable"]();
    map.easeTo({ ...view, animate: !reducedMotion() });
  }, [map, country, tilt]);

  useEffect(() => {
    if (!map) return;
    (map.getSource("route") as maplibre.GeoJSONSource).setData((route ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route } } : EMPTY) as any);
    const { device, target, origin, view } = response ?? {};
    const zone = device && ring(device, WATCH_M);
    (map.getSource("coverage") as maplibre.GeoJSONSource).setData((zone ? { type: "Feature", properties: { color: cssVar("--water") }, geometry: { type: "Polygon", coordinates: [zone] } } : EMPTY) as any);
    const gaps = route && target && origin ? [[origin, route[0]], [route.at(-1)!, target]] : [];
    (map.getSource("gap") as maplibre.GeoJSONSource).setData({ type: "FeatureCollection", features: gaps.map((coordinates) =>
      ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } })) } as any);
    if (!route && !target && !zone) return;
    const area = new maplibre.LngLatBounds();
    if (zone && view === "watch") zone.forEach((c) => area.extend(c));
    else {
      route?.forEach((c) => area.extend(c));
      if (origin) area.extend(origin);
      if (target) area.extend(target);
    }
    map.fitBounds(area, { padding: Math.min(64, map.getContainer().clientWidth / 5), maxZoom: 15, animate: !reducedMotion() });
    if (!target) return;
    const pin = new maplibre.Marker({ color: "#cb392e" }).setLngLat(target).addTo(map);
    pin.getElement().setAttribute("aria-label", "Titik api");
    return () => { pin.remove(); };
  }, [map, route, response]);

  useEffect(() => {
    if (!map) return;
    const shape = !draft?.length ? [] : [
      ...draft.map((c) => ({ type: "Point", coordinates: c })),
      ...(draft.length === 2 ? [{ type: "LineString", coordinates: draft }] : draft.length > 2 ? [{ type: "Polygon", coordinates: [[...draft, draft[0]]] }] : []),
    ];
    (map.getSource("draft") as maplibre.GeoJSONSource).setData({ type: "FeatureCollection", features: shape.map((geometry) => ({ type: "Feature", properties: {}, geometry })) } as any);
  }, [map, draft]);
  const drawing = !!onDraw;
  useEffect(() => { if (map) map.getCanvas().style.cursor = drawing ? "crosshair" : ""; }, [map, drawing]);

  useEffect(() => {
    if (!map || !country || response) return;
    for (const id of ["provinsi", "kabupaten"]) map.setFilter(`pilihan-${id}`, ["==", ["get", "id"], region?.id ?? ""]);
    const own = bounds(latest.current);
    map.fitBounds(region?.bbox ?? (own.isEmpty() ? INDONESIA.bbox : own), { padding: 44, ...view, animate: !reducedMotion() });
  }, [map, country, region]);

  // Jauh lebih kecil dari pandangan awal, penanda saling menutupi: sisakan node dan hotspot saja.
  useEffect(() => {
    if (!map || !country) return;
    const update = () => {
      const own = bounds(latest.current);
      box.current?.toggleAttribute("data-far", !own.isEmpty() && map.getZoom() < (map.cameraForBounds(own, { padding: 44 })?.zoom ?? 0) - 1.5);
    };
    update();
    map.on("zoomend", update);
    return () => { map.off("zoomend", update); };
  }, [map, country]);

  // Penanda hanya dibuat ulang bila isinya berubah, bukan setiap data diperbarui, supaya fokus keyboard tidak hilang.
  const focused = useRef("");
  const markerKey = JSON.stringify([visible, layers.basemap.features.length, ...(["zones", "access_points", "posts", "devices", "hotspots"] as const).map((k) => layers[k].features.map((f) => [f.properties.id, describe(k, f.properties), f.geometry.coordinates]))]);

  // shortcut: penanda berupa elemen HTML agar bisa difokus keyboard, ganti ke layer simbol bila titik lebih dari ~200
  useEffect(() => {
    if (!map) return;
    const markers: maplibre.Marker[] = [];
    const add = (kind: Kind, feature: any, at: [number, number], inner: string) => {
      const { text, color } = describe(kind, feature.properties);
      const el = document.createElement(interactive ? "button" : "span");
      const active = picked?.kind === kind && picked.id === feature.properties.id;
      if (el instanceof HTMLButtonElement) {
        el.type = "button";
        el.setAttribute("aria-pressed", String(active));
        el.onclick = (e) => { e.stopPropagation(); pick.current?.({ kind, id: feature.properties.id }); };
      } else el.setAttribute("role", "img");
      el.setAttribute("aria-label", text);
      el.title = text;
      el.className = `${kind === "devices" || kind === "hotspots" ? "" : "near-only"} flex min-w-11 min-h-11 items-center justify-center rounded-md ${interactive ? "hover:bg-raised/60" : ""} ${active ? "bg-raised outline-3 outline-ink" : ""}`;
      el.style.setProperty("--c", `var(${color})`);
      el.innerHTML = inner;
      el.dataset.key = `${kind}:${feature.properties.id}`;
      markers.push(new maplibre.Marker(kind === "zones" ? { element: el, anchor: "top", offset: [0, -8] } : { element: el }).setLngLat(at).addTo(map));
      if (focused.current === el.dataset.key) el.focus({ preventScroll: true });
    };
    // Nama tempat hanya untuk orientasi, jadi tidak bisa diklik dan digambar di bawah penanda lain.
    if (interactive) for (const f of layers.basemap.features.filter((f) => f.geometry.type === "Point")) {
      const el = document.createElement("span");
      el.textContent = String(f.properties.name);
      el.className = `near-only max-sm:hidden pointer-events-none text-sm text-ink [text-shadow:0_0_3px_var(--map-land),0_0_3px_var(--map-land)] ${f.properties.kind === "peak" ? "font-bold" : ""}`;
      markers.push(new maplibre.Marker({ element: el, anchor: f.properties.kind === "peak" ? "right" : "center", offset: f.properties.kind === "peak" ? [-10, 0] : [0, 0] }).setLngLat(f.geometry.coordinates).addTo(map));
    }
    if (visible.zones !== false) for (const f of layers.zones.features) {
      const ring = f.geometry.coordinates[0][0].slice(1) as [number, number][];
      const label = document.createElement("span");
      label.textContent = String(f.properties.name);
      label.className = "rounded-sm bg-raised/85 px-2 text-sm font-semibold";
      add("zones", f, [ring.reduce((s, c) => s + c[0], 0) / ring.length, Math.min(...ring.map((c) => c[1]))], label.outerHTML);
    }
    for (const kind of ["access_points", "posts", "devices", "hotspots"] as const) {
      if (visible[kind] === false) continue;
      for (const f of layers[kind].features) add(kind, f, f.geometry.coordinates, `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">${SYMBOL[kind]}</svg>`);
    }
    return () => {
      focused.current = markers.find((m) => m.getElement() === document.activeElement)?.getElement().dataset.key ?? "";
      markers.forEach((m) => m.remove());
    };
  }, [map, markerKey, picked, interactive]);

  if (failed) return <p role="alert" className="p-6">Peta membutuhkan WebGL, yang tidak tersedia di browser ini. Data tetap dapat dibaca pada daftar di halaman ini.</p>;
  if (empty && !country) return <div className={className}><p className="p-6 text-muted">Belum ada lokasi untuk ditampilkan di peta.</p></div>;
  // Saat menggambar, penanda dan label tembus klik supaya setiap titik di peta bisa dipilih.
  return <div ref={box} role="region" aria-label={label} data-drawing={drawing || undefined} className={className} />;
}
