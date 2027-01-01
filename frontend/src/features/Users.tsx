import { SwipeRow } from "../reactbits/SwipeRow";
import { useSession, useSite, useSiteAction } from "../api";
import type { Page, Role } from "../types";
import { FormDialog, Loaded, PageHead, Select, useToast } from "../ui";

const ROLE: [Role, string, string][] = [["VIEWER", "Viewer", "melihat data"], ["OPERATOR", "Operator", "menangani alert, verifikasi, rute, dan pompa"], ["ADMIN", "Admin", "semua hal termasuk pengaturan dan akun"]];

export function UsersPage() {
  const { site, me } = useSession();
  const query = useSite<Page<{ id: string; email: string; display_name: string; role: Role }>>("/members");
  const action = useSiteAction();
  const toast = useToast();
  return (
    <>
      <PageHead action={<FormDialog trigger="Tambah pengguna" kind="primary" title="Tambah pengguna" submit="Buat akun"
        done={(r: { existing: boolean; display_name: string }) => r.existing ? `Email ini sudah punya akun (${r.display_name}). Aksesnya ditambahkan, kata sandinya tetap yang lama` : `Akun ${r.display_name} dibuat`}
        fields={[{ name: "display_name", label: "Nama" }, { name: "email", label: "Email", type: "email" }, { name: "password", label: "Kata sandi awal", type: "password", hint: "Minimal 10 karakter" }, { name: "role", label: "Peran", options: ROLE.map(([v, t]) => [v, t]) }]}
        onSubmit={(body) => action.mutateAsync({ path: "/members", body }) as Promise<{ existing: boolean; display_name: string }>} />}>Peran berlaku untuk {site.name} saja. {ROLE.map(([, t, d]) => `${t}: ${d}`).join(". ")}.</PageHead>
      <Loaded query={query}>{(data) => (
        <ul className="grid gap-3">
          {data.items.map((u) => (
            <SwipeRow key={u.id} name={u.display_name} action={u.id !== me.id && <FormDialog trigger="Hapus" label={`Hapus ${u.display_name}`} title={`Hapus ${u.display_name}?`} submit="Hapus pengguna" danger done={`${u.display_name} dihapus dari ${site.name}`}
                description={`Orang ini tidak bisa lagi membuka ${site.name}. Akses ke site lain, jika ada, tetap berlaku. Riwayat tindakannya tetap tersimpan.`}
                onSubmit={() => action.mutateAsync({ path: `/members/${u.id}`, method: "DELETE" })} />}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0"><p className="font-semibold">{u.display_name}{u.id === me.id && " (Anda)"}</p><p className="text-sm break-all text-muted">{u.email}</p></div>
                <label><span className="sr-only">Peran {u.display_name}</span>
                  <Select className="w-40" value={u.role} disabled={action.isPending} onChange={(e) => action.mutate({ path: `/members/${u.id}`, method: "PATCH", body: { role: e.target.value } }, { onSuccess: () => toast(`Peran ${u.display_name} diperbarui`), onError: (x) => toast(x.message, true) })}>{ROLE.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select>
                </label>
              </div>
            </SwipeRow>
          ))}
        </ul>
      )}</Loaded>
    </>
  );
}
