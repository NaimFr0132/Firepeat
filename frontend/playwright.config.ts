import { readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// Kata sandi demo dibaca dari .env agar tidak tertulis di repo.
process.env.DEMO_PASSWORD ??= /^DEMO_PASSWORD=(.*)$/m.exec(readFileSync("../.env", "utf8"))?.[1];

export default defineConfig({
  testDir: "e2e", globalSetup: "./e2e/setup.ts", timeout: 60_000, workers: 4, fullyParallel: true, reporter: "line",
  use: { baseURL: process.env.BASE_URL ?? "http://127.0.0.1:8080", locale: "id-ID", channel: "chromium",
    // Tanpa GPU, peta dan maket digambar CPU sehingga tes paralel saling menyumbat.
    launchOptions: { args: process.platform === "win32" ? ["--use-angle=d3d11", "--ignore-gpu-blocklist"] : [] },
    trace: "retain-on-failure" },
});
