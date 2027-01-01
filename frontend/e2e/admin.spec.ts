import { expect, test, type Page } from "@playwright/test";
import { login, watchErrors } from "./helpers";

// Menambah data permanen, jadi hanya jalan bila diminta: E2E_ADMIN=1. Cadangkan dulu, pulihkan sesudahnya.
test.skip(!process.env.E2E_ADMIN, "butuh E2E_ADMIN=1");
const id = Date.now().toString(36);

async function submit(page: Page, trigger: string, values: Record<string, string>, button: string) {
  await page.getByRole("button", { name: trigger, exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  for (const [label, value] of Object.entries(values)) {
    const field = dialog.getByLabel(label, { exact: true });
    if (await field.evaluate((e) => e.tagName === "SELECT")) await field.selectOption({ label: value });
    else await field.fill(value);
  }
  await dialog.getByRole("button", { name: button }).click();
}
const saved = (page: Page) => expect(page.getByRole("dialog")).toHaveCount(0);

test("formulir inventaris", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page, "admin");
  await page.goto("/iot");
  const zone = { "Nama zona": "Zona Uji", Kode: `uji-${id}`, "Sumber batas": "uji", "Geometri GeoJSON": "bukan json" };
  await submit(page, "Tambah zona", zone, "Simpan zona");
  await expect(page.getByText("GeoJSON tidak dapat dibaca")).toBeVisible();
  await page.keyboard.press("Escape");
  await saved(page);
  await submit(page, "Tambah zona", { ...zone, "Geometri GeoJSON": '{"type":"Polygon","coordinates":[[[111.2,-7.6],[111.21,-7.6],[111.21,-7.59],[111.2,-7.6]]]}' }, "Simpan zona");
  await saved(page);
  await submit(page, "Tambah pos", { "Nama pos": "Pos Uji", Kode: `pos-${id}`, Lintang: "-7.6", Bujur: "111.2" }, "Simpan pos");
  await saved(page);
  await submit(page, "Tambah titik akses", { Nama: "Akses Uji", Lintang: "-7.6", Bujur: "111.2", Zona: "Zona Uji" }, "Simpan titik akses");
  await saved(page);
  await submit(page, "Tambah node", { "Nama node": "Node Uji", "Kode perangkat": `uji-${id}`, Zona: "Zona Uji" }, "Daftarkan node");
  await saved(page);
  await page.getByRole("button", { name: /Node Uji/ }).click();
  await page.getByRole("tab", { name: "Sensor dan kalibrasi" }).click();
  await submit(page, "Ubah data node", { Nama: "Node Uji Dua" }, "Simpan perubahan");
  await saved(page);
  await expect(page.getByRole("button", { name: /Node Uji Dua/ })).toBeVisible();
  await submit(page, "Tambah sensor", { Model: "Kelembapan tanah", "Kode sensor": "soil-1", Label: "Tanah uji" }, "Simpan sensor");
  await saved(page);
  await submit(page, "Tambah aktuator", { Jenis: "Pompa", Kode: "pump-1" }, "Simpan aktuator");
  await saved(page);
  await submit(page, "Kalibrasi", { "ADC pada 0% relatif": "3000", "ADC pada 100% relatif": "1200", "Metode dan kondisi acuan": "uji" }, "Simpan kalibrasi");
  await saved(page);
  await expect(page.getByText(/ADC 3000 ke 1200/)).toBeVisible();
  await page.getByRole("button", { name: "Nonaktifkan Tanah uji" }).click();
  await expect(page.getByRole("button", { name: "Aktifkan Tanah uji" })).toBeVisible();
  await page.getByRole("button", { name: "Nonaktifkan node" }).click();
  await expect(page.getByRole("button", { name: "Aktifkan node" })).toBeVisible();
  await page.getByRole("button", { name: "Hapus node", exact: true }).click();
  await page.getByRole("button", { name: "Hapus node ini" }).click();
  await expect(page.getByText("Node Uji Dua dihapus")).toBeVisible();
  for (const [name, button] of [["Zona Uji", "Hapus zona"], ["Pos Uji", "Hapus pos"], ["Akses Uji", "Hapus titik akses"]]) {
    await page.getByRole("button", { name: `Tindakan untuk ${name}` }).click();
    await page.getByRole("button", { name: `Hapus ${name}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
    await expect(page.getByText(`${name} dihapus`)).toBeVisible();
    await expect(page.getByRole("button", { name: `Hapus ${name}` })).toHaveCount(0);
  }
  // Pembaruan realtime sempat meminta konfigurasi node yang baru dihapus; jawabannya memang 404.
  expect(errors.filter((e) => !e.includes("404"))).toEqual([]);
});

test("verifikasi peta dan pengguna", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page, "admin");
  await page.goto("/gis");
  await page.getByRole("button", { name: "Muat hotspot contoh" }).click();
  await expect(page.getByText(/hotspot baru/)).toBeVisible();
  await page.getByRole("button", { name: /^Hotspot Data contoh/ }).first().press("Enter");
  await submit(page, "Catat verifikasi", { "Hasil pemeriksaan": "Bukan kebakaran", "Bukti atau catatan": "asap dapur" }, "Simpan verifikasi");
  await saved(page);
  await expect(page.getByRole("heading", { name: "Hotspot", exact: true })).toBeVisible(); // contoh yang ditolak hilang dari peta
  await page.getByRole("button", { name: /Akses A, jalan desa/ }).press("Enter");
  await submit(page, "Perbarui status", { Status: "Terblokir", "Catatan pemeriksaan": "jembatan putus" }, "Simpan status");
  await saved(page);
  await expect(page.getByText("jembatan putus")).toBeVisible();
  await submit(page, "Pindahkan titik", {}, "Pindahkan");
  await saved(page);
  await page.goto("/users");
  await submit(page, "Tambah pengguna", { Nama: "Pengguna Uji", Email: `uji-${id}@firepeat.local`, "Kata sandi awal": `sandi-${id}-uji`, Peran: "Viewer" }, "Buat akun");
  await saved(page);
  await page.getByLabel("Peran Pengguna Uji").selectOption("OPERATOR");
  await expect(page.getByText("Peran Pengguna Uji diperbarui")).toBeVisible();
  await page.getByRole("button", { name: "Tindakan untuk Pengguna Uji" }).click();
  await page.getByRole("button", { name: "Hapus Pengguna Uji" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hapus pengguna" }).click();
  await expect(page.getByText(/Pengguna Uji dihapus dari/)).toBeVisible();
  await expect(page.getByLabel("Peran Pengguna Uji")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hapus Admin Demo" })).toHaveCount(0);
  await page.goto("/reports");
  await expect(page.getByRole("cell", { name: "Pengguna dihapus" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Peran diubah" }).first()).toBeVisible();
  await expect(page.getByText("sebelum: Viewer, sesudah: Operator").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("tambah lokasi dengan mengeklik peta", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page, "admin");
  await page.goto("/gis");
  const map = page.getByRole("region", { name: "Peta interaktif" });
  await expect(page.getByRole("button", { name: /^Pos Barat/ })).toBeVisible();
  await page.waitForTimeout(1500);
  const click = async (x: number, y: number) => { await map.evaluate((e) => e.scrollIntoView({ block: "center" })); const b = (await map.boundingBox())!; await page.mouse.click(b.x + b.width * x, b.y + b.height * y); };
  await page.getByRole("button", { name: "Tambah lokasi" }).click();
  await page.getByLabel("Nama", { exact: true }).fill("Pos Klik");
  await page.getByLabel("Kode").fill(`klik-${id}`);
  await click(0.15, 0.3);
  await expect(page.getByLabel("Lintang")).toHaveValue(/^-7\./);
  await page.getByLabel("Lintang").fill("-7.62");
  await click(0.18, 0.35);
  await expect(page.getByLabel("Lintang")).not.toHaveValue("-7.62");
  await page.getByRole("button", { name: "Simpan lokasi" }).click();
  await expect(page.getByRole("heading", { name: "Pos Klik" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pos Klik/ })).toBeVisible();

  await page.getByRole("button", { name: "Tambah lokasi" }).click();
  await page.getByLabel("Jenis").selectOption("zones");
  await page.getByLabel("Nama", { exact: true }).fill("Zona Klik");
  await page.getByLabel("Kode").fill(`zk-${id}`);
  await page.getByRole("button", { name: "Simpan lokasi" }).click();
  await expect(page.getByText("Klik minimal tiga titik")).toBeVisible();
  // Urutan silang ditolak dengan penjelasan, lalu diperbaiki.
  for (const [x, y] of [[0.08, 0.1], [0.2, 0.22], [0.2, 0.1], [0.08, 0.22]]) { await click(x, y); await page.waitForTimeout(350); }
  await page.getByRole("button", { name: "Simpan lokasi" }).click();
  await expect(page.getByText("saling memotong")).toBeVisible();
  await page.getByRole("button", { name: "Hapus titik terakhir" }).click();
  await expect(page.getByText(/^3 titik/)).toBeVisible();
  await page.screenshot({ path: "shots/gambar-zona.png" });
  await page.getByRole("button", { name: "Simpan lokasi" }).click();
  await expect(page.getByRole("heading", { name: "Zona Klik" })).toBeVisible();
  await page.goto("/iot");
  for (const [name, button] of [["Zona Klik", "Hapus zona"], ["Pos Klik", "Hapus pos"]]) {
    await page.getByRole("button", { name: `Tindakan untuk ${name}` }).click();
    await page.getByRole("button", { name: `Hapus ${name}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
    await expect(page.getByText(`${name} dihapus`)).toBeVisible();
  }
  expect(errors.filter((e) => !e.includes("422"))).toEqual([]);
});
