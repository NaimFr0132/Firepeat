import { expect, test } from "@playwright/test";

test("ketikan login bertahan saat pindah tab, kata sandi bisa dilihat", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Email").fill("admin@firepeat.local");
  await page.getByLabel("Kata sandi", { exact: true }).fill("salah-ketik-123");
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(2200); // lewati masa segar 2 detik agar sesi benar-benar dicek ulang
    // Peristiwa yang sama dengan kembali ke tab browser: sesi dicek ulang ke server.
    const recheck = page.waitForResponse("**/api/v1/auth/me");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
    await recheck;
    await page.waitForTimeout(300);
  }
  await expect(page.getByLabel("Email")).toHaveValue("admin@firepeat.local");
  const password = page.getByLabel("Kata sandi", { exact: true });
  await expect(password).toHaveValue("salah-ketik-123");
  await page.getByRole("button", { name: "Masuk ke dashboard" }).click();
  await expect(page.getByText("Email atau kata sandi salah")).toBeVisible();
  await expect(password).toHaveValue("salah-ketik-123");
  await page.getByRole("checkbox", { name: "Tampilkan kata sandi" }).check();
  await expect(password).toHaveAttribute("type", "text");
});
