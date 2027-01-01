import { expect, test } from "@playwright/test";
import { login, loginForm, watchErrors } from "./helpers";

test("konfigurasi: validasi, kirim, dikonfirmasi perangkat, lalu kembali", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page, "admin");
  await page.goto("/iot");
  await page.getByRole("button", { name: /Node 03/ }).click();
  const interval = page.getByRole("spinbutton", { name: "Kirim data setiap (detik)" });
  const slider = page.getByRole("slider", { name: /Kirim data setiap/ });
  const initial = await interval.inputValue();
  await slider.press(initial === "3600" ? "Home" : "End");
  await expect(interval).toHaveValue(initial === "3600" ? "2" : "3600");
  await page.getByRole("button", { name: "Buang perubahan" }).click();
  await expect(slider).toHaveValue(initial);
  const limit = page.getByLabel("Batas (°C)");
  const before = await limit.inputValue();
  await limit.fill("500");
  await page.getByRole("button", { name: "Kirim ke perangkat" }).click();
  await expect(page.getByText("Ambang Suhu harus -40 sampai 80").first()).toBeVisible();
  await page.getByRole("button", { name: "Buang perubahan" }).click();
  await expect(limit).toHaveValue(before);

  await page.getByRole("tab", { name: "Layar LCD" }).click();
  const text = `UJI ${Date.now() % 100000}`;
  await page.getByLabel("Baris 1").fill("TEKS INI TERLALU PANJANG");
  await expect(page.getByText("8 karakter terlalu panjang")).toBeVisible();
  await page.getByLabel("Baris 1").fill(text);
  await page.getByRole("button", { name: "Kirim ke perangkat" }).click();
  await expect(page.getByText(/Versi \d+ dikirim, menunggu perangkat/)).toBeVisible();
  // Bukti ujung ke ujung: teks kembali dari perangkat sebagai laporan layar.
  await expect(page.locator("p", { hasText: "Dilaporkan perangkat" }).locator("..").getByRole("img")).toHaveAttribute("aria-label", new RegExp(text), { timeout: 15_000 });
  await page.getByRole("tab", { name: "Riwayat versi" }).click();
  await expect(page.getByText(/Versi \d+: Terpasang/)).toHaveCount(1);
  await page.getByRole("button", { name: "Pakai isi versi 1", exact: true }).click();
  await page.getByRole("button", { name: "Kirim ke perangkat" }).click();
  await expect(page.getByRole("button", { name: "Kirim ke perangkat" })).toHaveCount(0);
  await expect(page.getByText(/Versi \d+: Terpasang/)).toHaveCount(1, { timeout: 15_000 });
  expect(errors.filter((e) => !e.includes("422"))).toEqual([]);
});

test("pompa: mode, tahan untuk menyala, berhenti", async ({ page }) => {
  await login(page, "operator");
  await page.goto("/water-control");
  const pump = page.getByRole("region", { name: "Pompa Node 02" });
  const start = pump.getByRole("button", { name: /Tahan untuk menyalakan/ });
  await expect(pump.getByText(/^Mode /)).toBeVisible();
  if (await pump.getByRole("button", { name: "Ganti ke Manual" }).isVisible()) {
    await expect(start).toHaveCount(0);
    await pump.getByRole("button", { name: "Ganti ke Manual" }).click();
    await page.getByLabel("Alasan", { exact: true }).fill("uji otomatis");
    await page.getByRole("button", { name: "Kirim mode Manual" }).click();
  }
  await expect(pump.getByText(/^Mode Manual/)).toBeVisible({ timeout: 10_000 });
  await expect(start).toBeDisabled();
  await pump.getByLabel("Alasan menyalakan").fill("uji otomatis");
  await expect(start).toBeEnabled({ timeout: 10_000 });
  await start.click(); // sentuhan singkat tidak boleh menyalakan
  await page.waitForTimeout(1500);
  await expect(pump.getByText("Relay mati")).toBeVisible();
  await start.focus();
  await page.keyboard.down("Enter"); // jalur keyboard
  await page.waitForTimeout(1600);
  await page.keyboard.up("Enter");
  await expect(pump.getByText("Relay menyala", { exact: true })).toBeVisible({ timeout: 10_000 });
  await pump.getByRole("button", { name: "Hentikan pompa" }).click();
  await expect(pump.getByText("Relay mati", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(pump.getByText("Dijalankan perangkat").first()).toBeVisible();
  await pump.getByText(/Riwayat perintah/).click();
  await expect(pump.getByRole("cell", { name: /Nyalakan pompa, 10 detik/ }).first()).toBeVisible();
  await pump.getByRole("button", { name: "Ganti ke Mati" }).click();
  await page.getByLabel("Alasan", { exact: true }).fill("selesai uji");
  await page.getByRole("button", { name: "Kirim mode Mati" }).click();
  await expect(pump.getByText(/^Mode Mati/)).toBeVisible({ timeout: 10_000 });
});

test("skenario api sampai alert selesai", async ({ page }) => {
  await login(page, "operator");
  const run = async (name: string) => {
    await page.getByRole("button", { name: "Skenario demo" }).click();
    await page.getByRole("button", { name: `Jalankan ${name}` }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await run("Indikasi api");
  await page.goto("/alerts");
  const row = page.getByRole("listitem").filter({ hasText: "Sensor api di Node 01 aktif" }).first();
  await expect(row).toBeVisible({ timeout: 40_000 });
  if (await row.getByRole("button", { name: "Tandai ditangani" }).isVisible()) await row.getByRole("button", { name: "Tandai ditangani" }).click();
  await expect(row.getByText(/ditangani, dibuka/)).toBeVisible();
  await run("Normal");
  await expect.poll(async () => { await page.waitForTimeout(500); return page.evaluate(() => fetch("/api/v1/sites").then((r) => r.json()).then((s) => fetch(`/api/v1/sites/${s.items.find((x: any) => x.code === "demo").id}/overview`)).then((r) => r.json()).then((o) => o.zones[0].readings.find((r: any) => r.metric === "FLAME_DETECTED").value)); }, { timeout: 30_000 }).toBe(false);
  // Pemicunya pulih, jadi alert pindah kelompok dan tinggal diselesaikan.
  await expect(page.getByRole("region", { name: "Sudah normal kembali" }).getByText("Sensor api di Node 01 aktif").first()).toBeVisible({ timeout: 15_000 });
  await row.getByRole("button", { name: "Selesaikan" }).click();
  await page.getByLabel("Hasil pemeriksaan").fill("Skenario demo");
  await page.getByRole("button", { name: "Selesaikan alert" }).click();
  await expect(row).toHaveCount(0);
  await page.getByLabel("Status").selectOption("RESOLVED");
  await expect(row).toBeVisible();
});

test("peta dan rute", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/gis");
  await page.getByRole("button", { name: "Muat hotspot contoh" }).click();
  const spots = page.getByRole("button", { name: /^Hotspot Data contoh/ });
  await expect.poll(() => spots.count()).toBeGreaterThanOrEqual(4);
  const all = await spots.count();
  await page.getByLabel("Hotspot teramati").selectOption("6");
  await expect.poll(() => spots.count()).toBeLessThan(all);
  await page.getByLabel("Hotspot teramati").selectOption("all");
  await page.getByRole("checkbox", { name: "Hotspot satelit" }).uncheck();
  await expect(page.getByRole("button", { name: /^Hotspot Data contoh/ })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Hotspot satelit" }).check();
  await page.getByRole("button", { name: /^Hotspot Data contoh, Belum diverifikasi$/ }).first().press("Enter");
  await page.getByRole("link", { name: "Rencanakan rute" }).click();
  await expect(page.getByRole("region", { name: "Peta rute respons" })).toBeVisible();
  await page.getByRole("link", { name: "Rute lewat titik akses" }).click();
  await page.getByLabel("Tujuan: titik akses").selectOption({ label: "Akses B, jalan kebun" });
  await page.getByRole("button", { name: "Hitung rute dari semua pos" }).click();
  await expect(page.getByRole("heading", { name: /Rute tersedia/ })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "shots/rute.png" });
  await page.getByLabel("Tujuan: titik akses").selectOption({ label: "Akses D, hutan lereng atas" });
  await page.getByRole("button", { name: "Hitung rute dari semua pos" }).click();
  await expect(page.getByRole("heading", { name: /Tidak ada rute jalan/ })).toBeVisible();
  await page.getByLabel("Tujuan: titik akses").selectOption({ label: "Akses E, jembatan timur (terblokir)" });
  await page.getByRole("button", { name: "Hitung rute dari semua pos" }).click();
  await expect(page.getByRole("heading", { name: /Akses tidak dapat dipakai/ })).toBeVisible();
});

test("viewer, tema, menu ponsel, laporan, site live, server mati", async ({ page }) => {
  // Keluar di akhir tes harus mengakhiri sesi sendiri, bukan sesi bersama dari setup.
  await loginForm(page, "viewer");
  await expect(page.getByRole("button", { name: "Skenario demo" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Pengguna" })).toHaveCount(0);
  await page.getByRole("button", { name: "Gunakan mode terang" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Gunakan mode gelap" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.goto("/water-control");
  await expect(page.getByText("membutuhkan peran Operator").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Hentikan pompa" })).toHaveCount(0);

  await page.goto("/reports");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Unduh CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^firepeat_demo_simulation_.*\.csv$/);

  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("navigation", { name: "Utama" }).getByRole("link", { name: "Sensor langsung" }).click();
  await expect(page).toHaveURL(/monitoring/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /Suhu/ }).click();
  await expect(page.getByRole("heading", { name: "Suhu" })).toBeVisible();

  await page.getByRole("button", { name: /^Pilih lokasi/ }).click();
  await page.getByRole("button", { name: "Lokasi Lapangan", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pilih lokasi, Lokasi Lapangan" })).toBeVisible();
  for (const path of ["overview", "monitoring", "gis", "prediction", "response", "water-control", "iot"]) {
    await page.goto(`/${path}`);
    await expect(page.getByText(/^(Belum ada|Tidak ada|Site ini belum|Lokasi Lapangan belum)/).first(), path).toBeVisible();
  }

  await page.route("**/api/v1/sites/**", (r) => r.abort());
  await page.goto("/alerts");
  await expect(page.getByText("Data tidak dapat dimuat")).toBeVisible({ timeout: 15_000 });
  await page.unroute("**/api/v1/sites/**");
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByText("Tidak ada alert aktif")).toBeVisible();
  await page.getByRole("button", { name: /Keluar/ }).click();
  await expect(page.getByRole("heading", { name: "Masuk" })).toBeVisible();
});

test("daerah, tampilan 3D, dan urutan keyboard", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page, "admin");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Lewati ke isi" })).toBeFocused();
  await page.goto("/digital-twin");
  await expect(page).toHaveURL(/\/gis$/);
  await page.getByRole("region", { name: "Peta interaktif" }).getByRole("button", { name: /^Zona B Tengah/ }).press("Enter");
  await expect(page.getByRole("heading", { name: "Zona B Tengah" })).toBeVisible();
  await page.getByRole("button", { name: /^Node 02/ }).press("Enter");
  await expect(page.getByRole("img", { name: /Layar LCD/ })).toBeVisible();
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await page.waitForTimeout(3500);
  await page.screenshot({ path: "shots/gis-3d.png" });
  await page.getByRole("button", { name: "2D", exact: true }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: "shots/gis-2d.png" });
  const box = page.getByRole("combobox", { name: "Pilih daerah" });
  await box.fill("karanganyar");
  await page.getByRole("option", { name: "Karanganyar", exact: true }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "shots/daerah-karanganyar.png" });
  await box.fill("tidak ada nama ini");
  await expect(page.getByText(/Tidak ada daerah bernama/)).toBeVisible();
  await box.fill("riau");
  await page.screenshot({ path: "shots/daerah-pilihan.png" });
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("Riau");
  await box.fill("seluruh");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "shots/daerah-indonesia.png" });
  await page.getByRole("button", { name: "Kembali ke lokasi perangkat" }).click();
  await expect(box).toHaveValue("");
  await page.getByRole("link", { name: "Laporan" }).click();
  await expect(page.getByRole("heading", { name: "Laporan" })).toBeVisible();
  await page.goto("/users");
  await page.getByLabel("Peran Admin Demo").selectOption("VIEWER");
  await expect(page.getByText("minimal satu Admin")).toBeVisible();
  expect(errors.filter((e) => !e.includes("409"))).toEqual([]);
});
