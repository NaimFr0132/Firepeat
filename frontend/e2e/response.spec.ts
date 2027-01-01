import { expect, test, type Page } from "@playwright/test";
import { demoRoad, meters, ring, type Coord } from "../src/responseRoute";
import { login, watchErrors } from "./helpers";

test("radius dan estimasi berhenti di ujung jalan", () => {
  const center: Coord = [111.145, -7.641];
  for (const radius of [500, 5000]) {
    const points = ring(center, radius);
    expect(points[0]).toEqual(points.at(-1));
    for (const p of points) expect(meters(center, p)).toBeCloseTo(radius, 3);
  }
  const base = { type: "FeatureCollection" as const, features: [{
    type: "Feature" as const, properties: { kind: "road", speed_kmh: 36 },
    geometry: { type: "LineString", coordinates: [[0, 0], [0.02, 0]] },
  }] };
  const road = demoRoad(base, [0.002, 0], [0.012, 0.003])!;
  expect(road.meters).toBeCloseTo(1112, 0);
  expect(road.seconds).toBeCloseTo(111.2, 1);
  expect(road.line.at(-1)![1]).toBe(0);
  expect(demoRoad(base, [0, 0], [2, 2])).toBeNull();
  expect(demoRoad(base, [0, 0.01], [0.01, 0])).toBeNull();
});

async function scenario(page: Page, node: string, name: string) {
  await page.getByRole("button", { name: "Skenario demo" }).click();
  await page.getByRole("dialog").getByLabel("Node", { exact: true }).selectOption({ label: node });
  await page.getByRole("button", { name: `Jalankan ${name}` }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("titik api hanya ada selama skenario kebakaran, dengan rute dari posko", async ({ page, browser }) => {
  const errors = watchErrors(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const pin = page.getByLabel("Titik api", { exact: true });
  const watch = async () => { await page.goto("/gis"); await page.getByRole("button", { name: /^Node 03/ }).press("Enter"); await page.getByRole("link", { name: "Pantau zona 5 km" }).click(); };
  await login(page, "operator", "dark");
  await scenario(page, "Node 03", "Normal");
  await watch();
  await expect(page.getByRole("region", { name: "Peta zona virtual" })).toBeVisible();
  await expect(page.getByLabel("Pusat zona virtual 5 km")).toBeVisible();
  await expect(pin).toHaveCount(0);
  await expect(page.getByText(/Sensor 15 m/)).toHaveCount(0);

  await scenario(page, "Node 03", "Indikasi api");
  await page.goto("/overview");
  const status = page.getByRole("region", { name: "Status kebakaran" });
  await expect(status.getByRole("heading", { name: /kebakaran aktif/ })).toBeVisible({ timeout: 15_000 });
  await expect(status.getByRole("link", { name: "Tindakan" })).toBeVisible();
  await page.goto("/alerts");
  const row = page.getByRole("listitem").filter({ hasText: /Titik api simulasi .* dari Node 03/ }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.getByRole("link", { name: "Tindakan" }).click();
  await expect(page).toHaveURL(/gis\?response=1&hotspot=/);
  const url = page.url();
  await expect(pin).toBeVisible();
  await expect(page.getByRole("heading", { name: "Titik api", exact: true })).toBeVisible();
  await expect(page.getByText(/km dari Node 0/)).toBeVisible();
  await expect(page.getByText("Perkiraan sampai titik api")).toBeVisible();
  await expect(page.getByText(/(Datar|Landai|curam), menanjak/i)).toBeVisible();
  await expect(page.getByRole("img", { name: /Profil elevasi jalan/ })).toBeVisible();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "shots/titik-api.png" });
  for (const label of ["Zona 5 km", "3D", "Rute"]) {
    await button(label).click();
    await expect(button(label)).toHaveAttribute("aria-pressed", "true");
    if (label === "Zona 5 km") { await page.waitForTimeout(1500); await page.screenshot({ path: "shots/titik-api-zona.png" }); }
  }
  await button("3D").click();
  await page.getByLabel("Posko keberangkatan").selectOption({ index: 1 });
  await expect(page.getByLabel("Posko keberangkatan")).toHaveJSProperty("selectedIndex", 1);
  await button("Pindahkan pin").click();
  await page.getByLabel("Lintang", { exact: true }).fill("-7.637");
  await page.getByLabel("Bujur", { exact: true }).fill("111.148");
  await button("Gunakan koordinat").click();
  await expect(page.getByText("-7.63700, 111.14800")).toBeVisible();
  await button("Kembalikan titik").click();
  await button("Pindahkan pin").click();
  await page.locator("canvas.maplibregl-canvas").click({ position: { x: 150, y: 160 } });
  await expect(page.getByRole("heading", { name: "Titik api (dipindahkan)" })).toBeVisible();

  const phone = await browser.newPage({ viewport: { width: 375, height: 800 } });
  await login(phone, "viewer");
  await phone.goto(url);
  await expect(phone.getByText(/memerlukan peran Operator/)).toBeVisible();
  await expect(phone.getByRole("button", { name: "Pindahkan pin" })).toHaveCount(0);
  await phone.close();

  await scenario(page, "Node 03", "Normal");
  await expect(page.getByText(/sudah selesai ditangani atau tidak aktif lagi/)).toBeVisible({ timeout: 15_000 });
  await expect(pin).toHaveCount(0);
  await page.goto("/gis?response=1&device=tidak-ada");
  await expect(page.getByText("Tidak ada lokasi untuk dipantau")).toBeVisible();
  expect(errors).toEqual([]);
});
