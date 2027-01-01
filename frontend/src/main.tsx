import "./index.css";
import GridBackground from "./aceternity/GridBackground";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { lazy, StrictMode, Suspense, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { ApiFailure, call, SessionContext, useCan } from "./api";
import { Shell } from "./Shell";
import { ThemeProvider } from "./theme";
import type { Me } from "./types";
import { Empty, Failure, ToastProvider } from "./ui";
import { LoginPage } from "./features/Login";


const page = (load: () => Promise<Record<string, any>>, name: string) => lazy(async () => ({ default: (await load())[name] }));
const OverviewPage = page(() => import("./features/Overview"), "OverviewPage");
const MonitoringPage = page(() => import("./features/Monitoring"), "MonitoringPage");
const GisPage = page(() => import("./features/Gis"), "GisPage");
const RiskPage = page(() => import("./features/Risk"), "RiskPage");
const ResponsePage = page(() => import("./features/Response"), "ResponsePage");
const WaterPage = page(() => import("./features/Water"), "WaterPage");
const IotPage = page(() => import("./features/Iot"), "IotPage");
const AlertsPage = page(() => import("./features/Alerts"), "AlertsPage");
const ReportsPage = page(() => import("./features/Reports"), "ReportsPage");
const UsersPage = page(() => import("./features/Users"), "UsersPage");

const client = new QueryClient({
  defaultOptions: { queries: {
    refetchInterval: 15_000, staleTime: 2_000,
    retry: (n, e) => n < 2 && !(e instanceof ApiFailure && e.status >= 400 && e.status < 500),
  } },
});

function AdminOnly({ children }: { children: ReactNode }) {
  return useCan("ADMIN") ? children : <Empty title="Halaman ini khusus Admin">Minta Admin site ini bila Anda membutuhkan akses.</Empty>;
}

const Notice = ({ children }: { children: ReactNode }) => <div className="grid min-h-dvh place-items-center p-4"><div className="window w-full max-w-lg"><div className="bg-glass p-6">{children}</div></div></div>;

function App() {
  const { pathname } = useLocation();
  const session = useQuery({
    queryKey: ["me"], refetchInterval: 60_000,
    // Belum masuk adalah jawaban sah (null), bukan galat. Bila galat, tiap cek ulang membongkar formulir login dan menghapus ketikan.
    queryFn: () => call<Me>("/auth/me").catch((e) => { if (e instanceof ApiFailure && e.status === 401) return null; throw e; }),
  });
  const [siteId, setSiteId] = useState(() => localStorage.getItem("firepeat-site"));
  if (session.isPending) return <Notice><p role="status" className="waiting">Memuat FIREPEAT…</p></Notice>;
  if (session.data === null) return <LoginPage onDone={(me) => client.setQueryData(["me"], me)} />;
  if (!session.data) return <Notice><Failure error={session.error} retry={() => session.refetch()} /></Notice>;
  const me = session.data;
  const site = me.sites.find((s) => s.id === siteId) ?? me.sites[0];
  if (!site) return <Notice><Empty title="Akun ini belum memiliki akses site">Hubungi Admin untuk mendapatkan akses.</Empty></Notice>;
  const setSite = (id: string) => { localStorage.setItem("firepeat-site", id); setSiteId(id); };
  return (
    <SessionContext.Provider value={{ me, site, setSite }}>
      <Shell key={site.id} onLogout={async () => { await call("/auth/logout", { method: "POST" }); location.replace("/"); /* muat ulang: data sesi lama tidak tersisa di memori */ }}>
        <Suspense fallback={<p role="status" className="waiting p-6 text-muted">Memuat halaman…</p>}>
          <div key={pathname} className="page-transition">
            <Routes>
              <Route path="/overview" element={<OverviewPage />} />
              <Route path="/monitoring" element={<MonitoringPage />} />
              <Route path="/gis" element={<GisPage />} />
              <Route path="/digital-twin" element={<Navigate to="/gis" replace />} />
              <Route path="/prediction" element={<RiskPage />} />
              <Route path="/response" element={<ResponsePage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/water-control" element={<WaterPage />} />
              <Route path="/iot" element={<IotPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/users" element={<AdminOnly><UsersPage /></AdminOnly>} />
              <Route path="*" element={<Navigate to="/overview" replace />} />
            </Routes>
          </div>
        </Suspense>
      </Shell>
    </SessionContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider><GridBackground /><MotionConfig reducedMotion="user"><QueryClientProvider client={client}><BrowserRouter><ToastProvider><App /></ToastProvider></BrowserRouter></QueryClientProvider></MotionConfig></ThemeProvider>
  </StrictMode>,
);
