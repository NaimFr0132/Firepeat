import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import type { Me, Role, Site } from "./types";

export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string, public details: Record<string, any> = {}) {
    super(message);
  }
}

export async function call<T>(path: string, init: { method?: string; body?: unknown; idempotent?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { "X-Firepeat-Client": "web" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  // randomUUID hanya ada di HTTPS atau localhost; demo LAN memakai HTTP biasa.
  if (init.idempotent) headers["Idempotency-Key"] = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  } catch {
    throw new ApiFailure(0, "NETWORK", "Server tidak dapat dihubungi. Periksa jaringan lalu coba lagi.");
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const e = data?.error;
    throw new ApiFailure(response.status, e?.code ?? "SERVER", e?.message ?? "Server mengalami gangguan. Coba lagi sebentar lagi.", e?.details);
  }
  return data as T;
}

export const SessionContext = createContext<{ me: Me; site: Site; setSite: (id: string) => void } | null>(null);
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("SessionContext kosong");
  return value;
}
const RANK: Record<Role, number> = { VIEWER: 0, OPERATOR: 1, ADMIN: 2 };
export function useCan(role: Role) {
  return RANK[useSession().site.role] >= RANK[role];
}

/** GET di bawah site aktif. Semua kunci diawali id site agar satu event cukup membatalkan semuanya. */
export function useSite<T>(path: string | null) {
  const { site } = useSession();
  return useQuery({ queryKey: [site.id, path], queryFn: () => call<T>(`/sites/${site.id}${path}`), enabled: path !== null });
}

export function useSiteAction<T = unknown>() {
  const { site } = useSession();
  const client = useQueryClient();
  return useMutation<T, ApiFailure, { path: string; method?: string; body?: unknown }>({
    mutationFn: ({ path, method = "POST", body }) => call<T>(`/sites/${site.id}${path}`, { method, body, idempotent: method === "POST" }),
    onSettled: () => client.invalidateQueries({ queryKey: [site.id] }),
  });
}

export type Link = "connecting" | "open" | "closed";
export function useRealtime(siteId: string): Link {
  const client = useQueryClient();
  const [link, setLink] = useState<Link>("connecting");
  useEffect(() => {
    let socket: WebSocket, retry = 0, stopped = false;
    let timer: ReturnType<typeof setTimeout>, refresh: ReturnType<typeof setTimeout> | undefined;
    const reload = () => {
      // Event hanya pemberitahuan; gabungkan yang berdekatan lalu ambil snapshot REST.
      refresh ??= setTimeout(() => { refresh = undefined; client.invalidateQueries({ queryKey: [siteId] }); }, 700);
    };
    const connect = () => {
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/v1/ws?site_id=${siteId}`);
      socket.onopen = () => { retry = 0; setLink("open"); reload(); };
      socket.onmessage = reload;
      socket.onclose = () => {
        if (stopped) return;
        setLink("closed");
        timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000) * (0.7 + Math.random() * 0.6));
      };
    };
    setLink("connecting");
    connect();
    return () => { stopped = true; clearTimeout(timer); clearTimeout(refresh); socket.close(); };
  }, [siteId, client]);
  return link;
}
