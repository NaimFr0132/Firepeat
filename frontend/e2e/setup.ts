import { request, type FullConfig } from "@playwright/test";

/** Satu login per peran, dipakai bersama semua tes, karena server membatasi 8 percobaan per menit. */
export default async function setup(config: FullConfig) {
  const { baseURL } = config.projects[0].use;
  for (const role of ["admin", "operator", "viewer"]) {
    const api = await request.newContext({ baseURL, extraHTTPHeaders: { "X-Firepeat-Client": "web" } });
    const r = await api.post("/api/v1/auth/login", { data: { email: `${role}@firepeat.local`, password: process.env.DEMO_PASSWORD } });
    if (!r.ok()) throw new Error(`Login ${role} gagal: ${r.status()} ${await r.text()}`);
    await api.storageState({ path: `test-results/.auth-${role}.json` });
    await api.dispose();
  }
}
