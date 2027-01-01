import { expect, test } from "@playwright/test";
import { login, PAGES, watchErrors } from "./helpers";

/** Rasio kontras WCAG setiap teks terhadap latar solid terdekat, dihitung di browser. */
function lowContrast() {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const rgba = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const bad: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
    if (!own || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest(":disabled, svg, .sr-only, .maplibregl-map, .waiting, option")) continue;
    // Kaca tembus pandang: lapisan ditumpuk di atas warna latar tergelap dan terterang (hasil scripts/make_wallpaper.py).
    const layers: number[][] = [];
    for (let base: HTMLElement | null = el; base && layers.at(-1)?.[3] !== 255; base = base.parentElement) if (base !== document.documentElement) layers.push(rgba(getComputedStyle(base).backgroundColor));
    const wall = document.documentElement.dataset.theme === "dark" ? [[34, 58, 62], [88, 115, 111]] : [[121, 151, 131], [201, 219, 219]];
    const over = (top: number[], under: number[]) => under.slice(0, 3).map((u, i) => u + (top[i] - u) * (top[3] / 255));
    const grounds = wall.map((w) => layers.reduceRight((under, top) => over(top, under), w));
    const s = getComputedStyle(el), size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const ratio = Math.min(...grounds.map((g) => { const [x, y] = [lum(rgba(s.color)), lum(g)].sort((a, b) => b - a); return (x + 0.05) / (y + 0.05); }));
    if (ratio < (large ? 3 : 4.5)) bad.push(`${ratio.toFixed(2)} "${el.textContent!.trim().slice(0, 40)}"`);
  }
  return [...new Set(bad)];
}

for (const [name, theme, width, height] of [["terang", "light", 1440, 900], ["gelap", "dark", 1440, 900], ["ponsel-terang", "light", 375, 800], ["ponsel-gelap", "dark", 375, 800]] as const) {
  for (const [part, pages] of [["pantau", PAGES.slice(0, 4)], ["kendali", PAGES.slice(4)]] as const) test(`halaman ${part}, ${name}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem("firepeat-theme", t), theme);
    await page.goto("/");
    await page.waitForTimeout(600);
    expect.soft(await page.evaluate(lowContrast), "login kontras").toEqual([]);
    await page.screenshot({ path: `shots/${name}-login.png` });
    await login(page, "admin", theme);
    for (const path of pages) {
      await page.goto(`/${path}`);
      await expect(page.locator("h1")).toBeAttached();
      await expect(page.getByText("Memuat", { exact: false })).toHaveCount(0, { timeout: 20_000 });
      await page.waitForTimeout(["overview", "gis", "response"].includes(path) ? 1500 : 400);
      await page.screenshot({ path: `shots/${name}-${path}.png`, fullPage: true });
      expect.soft(await page.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll("main, header")].map((e) => e.scrollWidth - e.clientWidth))), `${path} meluap`).toBeLessThanOrEqual(0);
      expect.soft(await page.evaluate(lowContrast), `${path} kontras`).toEqual([]);
      expect.soft(await page.evaluate(() => document.body.innerText.includes("\u2014")), `${path} em dash`).toBe(false);
      const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, select, summary, nav a")].filter((e) => e.checkVisibility() && e.tabIndex >= 0 && e.getBoundingClientRect().height < 43.5 && !e.closest(".maplibregl-ctrl")).map((e) => e.innerText));
      expect.soft(small, `${path} target sentuh`).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}
