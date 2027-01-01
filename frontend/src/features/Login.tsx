import { useState } from "react";
import { call } from "../api";
import { Logo } from "../Icon";
import type { Me } from "../types";
import { Button, Field, Input, ThemeButton } from "../ui";

export function LoginPage({ onDone }: { onDone: (me: Me) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  return (
    <div className="grid min-h-dvh place-items-center p-4">
      <div className="window grid w-full max-w-[56rem] rounded-lg md:grid-cols-[1fr_1.1fr]">
        <div className="flex flex-col justify-between gap-8 bg-side p-6 md:p-8">
          <p className="flex items-center gap-3 text-xl font-semibold"><Logo size={34} />FIREPEAT</p>
          <p className="max-w-[30ch] text-lg md:text-2xl md:leading-snug">Memantau tanah, udara, dan hotspot di lahan gambut, dari sensor sampai rute respons</p>
        </div>
        <main className="bg-glass p-6 md:p-8">
          <div className="flex items-center justify-between"><h1 className="text-2xl">Masuk</h1><ThemeButton /></div>
          <form className="mt-6 grid gap-4" onSubmit={async (e) => {
            e.preventDefault();
            const values = Object.fromEntries(new FormData(e.currentTarget));
            setBusy(true); setError("");
            try { onDone(await call<Me>("/auth/login", { method: "POST", body: values })); }
            catch (x) { setError((x as Error).message); setBusy(false); }
          }}>
            <Field label="Email">{(p) => <Input {...p} name="email" type="email" required autoComplete="username" autoFocus />}</Field>
            <Field label="Kata sandi">{(p) => <Input {...p} name="password" type={show ? "text" : "password"} required autoComplete="current-password" autoCapitalize="none" spellCheck={false} />}</Field>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 justify-self-start hover:underline"><input type="checkbox" className="size-5 accent-moss" checked={show} onChange={(e) => setShow(e.target.checked)} />Tampilkan kata sandi</label>
            {error && <p role="alert" className="font-medium text-critical">{error}</p>}
            <Button type="submit" kind="primary" busy={busy}>Masuk ke dashboard</Button>
          </form>
        </main>
      </div>
    </div>
  );
}
