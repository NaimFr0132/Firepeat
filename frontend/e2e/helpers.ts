import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

type RoleName = "admin" | "operator" | "viewer";
export async function login(page: Page, role: RoleName, theme: "light" | "dark" = "light") {
  await page.addInitScript((t) => { if (!localStorage.getItem("firepeat-theme")) localStorage.setItem("firepeat-theme", t); }, theme);
  await page.context().addCookies(JSON.parse(readFileSync(`test-results/.auth-${role}.json`, "utf8")).cookies);
  await page.goto("/");
  await expect(page.getByText("Terhubung ke server")).toBeVisible({ timeout: 20_000 });
}
export async function loginForm(page: Page, role: RoleName) {
  await page.goto("/");
  await page.getByLabel("Email").fill(`${role}@firepeat.local`);
  await page.getByLabel("Kata sandi", { exact: true }).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole("button", { name: "Masuk ke dashboard" }).click();
  await expect(page.getByText("Terhubung ke server")).toBeVisible({ timeout: 20_000 });
}
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("401")) errors.push(m.text()); });
  return errors;
}
export const PAGES = ["overview", "monitoring", "gis", "alerts", "prediction", "response", "water-control", "iot", "reports", "users"];
