import { expect, test } from "@playwright/test";
import { login, watchErrors } from "./helpers";

test("dock dan alert tersedia tanpa tombol menu", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "viewer", "dark");
  const nav = page.getByRole("navigation", { name: "Utama" });
  for (const width of [375, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("button", { name: "Menu" })).toHaveCount(0);
    await expect(nav).toBeVisible();
    expect((await nav.boundingBox())!.y).toBeGreaterThan(800);
    await expect(nav).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(page.locator(".window")).toHaveCSS("border-radius", "0px");
    expect(await page.locator(".window").boundingBox()).toEqual({ x: 0, y: 0, width, height: 900 });
  }

  await expect(page.getByRole("button", { name: /jendela|Penuhi layar/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Keluar/ })).toBeVisible();

  await page.getByRole("link", { name: /Buka alert, \d+ aktif/ }).click();
  await expect(page).toHaveURL(/alerts/);
  await expect(page.locator(".page-transition")).toHaveCSS("animation-name", "page-in");
  expect(errors).toEqual([]);
});

test("ringkasan: info skor, empat grafik sensor, detail zona", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page, "viewer", "dark");
  await page.getByRole("button", { name: "Tentang skor ini" }).click();
  await expect(page.getByRole("dialog")).toContainText("bukan ramalan");
  await page.keyboard.press("Escape");
  const sensors = page.getByRole("region", { name: "Sensor langsung" }).getByRole("button");
  await expect(sensors).toHaveCount(4);
  for (const name of ["Kelembapan tanah", "Suhu", "Kelembapan udara", "Indeks asap"]) {
    await sensors.filter({ hasText: name }).click();
    await expect(page.getByRole("dialog").getByRole("img", { name: `Grafik ${name} 30 menit terakhir` })).toBeVisible();
    if (name === "Suhu") await page.screenshot({ path: "shots/dialog-sensor.png" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  for (const zone of ["Zona A Utara", "Zona B Tengah", "Zona C Selatan"]) {
    await page.getByRole("table").getByRole("button", { name: zone }).click();
    await expect(page.getByRole("dialog", { name: zone })).toContainText("Kelembapan tanah");
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.getByRole("columnheader")).toHaveCount(3);
  await page.getByRole("table").getByRole("button").first().click();
  await expect(page.getByRole("dialog")).toContainText("Indeks asap");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("columnheader")).toHaveCount(3);
  await page.locator("#zona").scrollIntoViewIfNeeded();
  await page.locator("main").evaluate((e) => e.scrollTo(0, 520));
  await page.waitForTimeout(300);
  await page.screenshot({ path: "shots/ringkasan-bawah.png" });
  expect(errors).toEqual([]);
});

test("lebar peralihan tidak meluap", async ({ page }) => {
  await login(page, "admin", "light");
  for (const width of [1251, 1101, 1024, 911, 768, 760, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["overview", "gis", "iot"]) {
      await page.goto(`/${path}`);
      await expect(page.getByText("Memuat", { exact: false })).toHaveCount(0);
      const over = await page.evaluate(() => Math.max(...[...document.querySelectorAll("main, header")].map((e) => e.scrollWidth - e.clientWidth)));
      expect.soft(over, `${path} ${width}`).toBeLessThanOrEqual(0);
      if (path === "overview" && [1024, 768].includes(width)) { await page.waitForTimeout(700); await page.screenshot({ path: `shots/lebar-${width}.png` }); }
    }
  }
});

test("jam lokal dan dock mengikuti arah gulir", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, "viewer", "light");
  await expect(page.locator(".page-transition")).toHaveCSS("animation-name", "none");
  const clock = page.locator("header time[datetime]");
  await expect(clock).toHaveAttribute("datetime", /^\d{2}:\d{2}:\d{2}$/);
  const start = await clock.getAttribute("datetime");
  await expect(clock).not.toHaveAttribute("datetime", start!);
  await page.getByRole("button", { name: "Tentang skor ini" }).waitFor();
  const main = page.locator("#isi");
  const dock = page.getByRole("navigation", { name: "Utama" });
  await expect(dock).toBeVisible();
  await main.evaluate((el) => { el.scrollTop = 360; });
  await expect(dock).toBeHidden();
  await main.evaluate((el) => { el.scrollTop = 240; });
  await expect(dock).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(1);
});
