import { expect, test } from "@playwright/test";
import { loginForm } from "./helpers";

// Pernah tertahan di "Memuat FIREPEAT" bila layar dirender ulang tepat saat sesi dihapus.
for (const role of ["admin", "operator", "viewer"] as const) test(`keluar berulang, ${role}`, async ({ page }) => {
  await page.route("**/api/v1/auth/me", async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.continue(); });
  for (let i = 0; i < 4; i++) {
    await loginForm(page, role);
    await page.getByRole("button", { name: /Keluar/ }).click();
    await expect(page.getByRole("heading", { name: "Masuk" }), `putaran ${i + 1}`).toBeVisible();
  }
});
