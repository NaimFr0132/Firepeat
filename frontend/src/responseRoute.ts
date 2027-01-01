import type { Collection } from "./types";

export type Coord = [number, number]; // bujur, lintang
export type Road = { line: Coord[]; meters: number; seconds: number };
export const WATCH_M = 5000;
const R = 6371008.8, rad = Math.PI / 180;

export function meters(a: Coord, b: Coord) {
  const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function ring([lng, lat]: Coord, radius: number): Coord[] {
  const d = radius / R, phi = lat * rad;
  const points = Array.from({ length: 96 }, (_, i): Coord => {
    const angle = i * Math.PI / 48;
    const y = Math.asin(Math.sin(phi) * Math.cos(d) + Math.cos(phi) * Math.sin(d) * Math.cos(angle));
    const x = Math.atan2(Math.sin(angle) * Math.sin(d) * Math.cos(phi), Math.cos(d) - Math.sin(phi) * Math.sin(y));
    return [lng + x / rad, y / rad];
  });
  return [...points, points[0]];
}

// Hanya maket. Pecah ruas terdekat di proyeksi pos dan tujuan agar jarak di luar jalan
// tidak ikut dihitung sebagai waktu berkendara.
export function demoRoad(base: Collection, from: Coord, to: Coord): Road | null {
  const edges: { a: Coord; b: Coord; speed: number }[] = [];
  for (const f of base.features) {
    if (f.properties.kind !== "road" || !(Number(f.properties.speed_kmh) > 0)) continue;
    const line: Coord[] = f.geometry.coordinates;
    for (let i = 1; i < line.length; i++) edges.push({ a: line[i - 1], b: line[i], speed: Number(f.properties.speed_kmh) / 3.6 });
  }
  function snap(p: Coord, limit: number) {
    let nearest: Coord | undefined, index = -1;
    const scale = Math.cos(p[1] * rad);
    edges.forEach(({ a, b }, i) => {
      const x = (b[0] - a[0]) * scale, y = b[1] - a[1];
      if (!x && !y) return;
      const t = ((p[0] - a[0]) * scale * x + (p[1] - a[1]) * y) / (x * x + y * y);
      const q: Coord = t <= 0 ? a : t >= 1 ? b : [a[0] + t * (b[0] - a[0]), a[1] + t * y];
      const d = meters(p, q);
      if (d <= limit) { limit = d; nearest = q; index = i; }
    });
    if (!nearest) return;
    const edge = edges[index];
    if (nearest !== edge.a && nearest !== edge.b) {
      edges.push({ ...edge, a: nearest });
      edge.b = nearest;
    }
    return nearest;
  }
  const start = snap(from, 400), end = snap(to, WATCH_M);
  if (!start || !end || String(start) === String(end)) return null;
  type Step = { point: Coord; time: number; length: number; prev?: Step };
  const graph = new Map<string, { point: Coord; time: number; length: number }[]>();
  for (const { a, b, speed } of edges) {
    const length = meters(a, b);
    for (const [u, v] of [[a, b], [b, a]]) {
      if (!graph.has(String(u))) graph.set(String(u), []);
      graph.get(String(u))!.push({ point: v, length, time: length / speed });
    }
  }
  const queue: Step[] = [{ point: start, time: 0, length: 0 }], seen = new Set<string>();
  while (queue.length) {
    queue.sort((a, b) => b.time - a.time);
    const step = queue.pop()!, key = String(step.point);
    if (seen.has(key)) continue;
    seen.add(key);
    if (key === String(end)) {
      const line: Coord[] = [];
      for (let s: Step | undefined = step; s; s = s.prev) line.push(s.point);
      return { line: line.reverse(), meters: step.length, seconds: step.time };
    }
    for (const next of graph.get(key) ?? []) {
      if (!seen.has(String(next.point))) queue.push({ point: next.point, time: step.time + next.time, length: step.length + next.length, prev: step });
    }
  }
  return null;
}

// Kelas lereng SK Mentan 837/1980. Rata-rata kemiringan jalan per 100 m, bukan titik tercuram.
export const slopeText = (percent: number) => percent < 8 ? "Datar" : percent < 15 ? "Landai" : percent < 25 ? "Agak curam" : percent <= 45 ? "Curam" : "Sangat curam";

// Terrain Tiles lokal, Terrarium z12. Sampel mengikuti ruas jalan, tanpa pembesaran vertikal peta 3D.
export async function terrain(line: Coord[]) {
  const tiles = new Map<string, Promise<ImageData>>();
  async function load(src: string) {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, 256, 256);
    return ctx.getImageData(0, 0, 256, 256);
  }
  if (!line.length || line.some(([lon, lat]) => lon < 111.02 || lon > 111.3 || lat < -7.74 || lat > -7.54)) return null;
  const samples = [line[0]], along = [0];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], length = meters(a, b), n = Math.ceil(length / 100);
    for (let j = 1; j <= n; j++) {
      samples.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
      along.push(along.at(-1)! + length / n);
    }
  }
  if (samples.length < 2) return null;
  const heights = await Promise.all(samples.map(async ([lon, lat]) => {
    const x = (lon + 180) / 360 * 4096, y = (1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) * 2048;
    if (!(x >= 3311 && x < 3315 && y >= 2134 && y < 2137)) return null;
    const url = `/geo/dem/12/${Math.floor(x)}/${Math.floor(y)}.png`;
    if (!tiles.has(url)) tiles.set(url, load(url));
    const { data } = await tiles.get(url)!;
    const i = 4 * (Math.floor(y % 1 * 256) * 256 + Math.floor(x % 1 * 256));
    return data[i + 3] ? Math.round(data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768) : null;
  }));
  const values = heights.filter((h) => h !== null);
  if (values.length !== samples.length) return null;
  const low = Math.min(...values), high = Math.max(...values);
  const points = values.map((h, i) => `${(300 * along[i] / along.at(-1)!).toFixed(1)},${(54 - 50 * (h - low) / Math.max(20, high - low)).toFixed(1)}`).join(" ");
  let climb = 0, change = 0;
  for (let i = 1; i < values.length; i++) { climb += Math.max(0, values[i] - values[i - 1]); change += Math.abs(values[i] - values[i - 1]); }
  return { low, high, climb, slope: 100 * change / along.at(-1)!, points };
}
