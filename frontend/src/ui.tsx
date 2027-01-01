/** Komponen dasar bergaya shadcn/ui di atas Radix, dengan token warna FIREPEAT. */
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { Dialog as RDialog, Tabs as RTabs } from "radix-ui";
import { createContext, useCallback, useContext, useId, useState, type ComponentProps, type ReactNode } from "react";
import { twMerge } from "tailwind-merge";
import type { UseQueryResult } from "@tanstack/react-query";
import { ApiFailure } from "./api";
import { ago, LEVEL_TEXT, useNow } from "./format";
import { useTheme } from "./theme";
import type { Level } from "./types";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

const button = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] disabled:opacity-55 disabled:active:scale-100",
  {
    variants: {
      kind: {
        primary: "bg-moss text-moss-ink enabled:hover:bg-[color-mix(in_srgb,var(--moss)_86%,var(--ink))]",
        plain: "text-moss enabled:hover:bg-moss-soft",
        quiet: "text-ink underline decoration-control underline-offset-4 enabled:hover:bg-moss-soft",
        danger: "bg-critical text-on-status enabled:hover:bg-[color-mix(in_srgb,var(--critical)_86%,var(--ink))]",
      },
    },
    defaultVariants: { kind: "plain" },
  },
);
export function Button({ kind, className, busy, children, disabled, ...rest }: ComponentProps<"button"> & VariantProps<typeof button> & { busy?: boolean }) {
  return <button type="button" className={cn(button({ kind }), className)} disabled={disabled || busy} aria-busy={busy} {...rest}>{busy ? <><Spinner />Mengirim…</> : children}</button>;
}
/** Disadur dari Aceternity UI "Stateful Button" (ui.aceternity.com/components/stateful-button). */
const Spinner = () => <svg aria-hidden="true" className="size-5 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 3a9 9 0 1 0 9 9" /></svg>;

/** Matahari berarti pindah ke terang, bulan berarti pindah ke gelap. */
export function ThemeButton({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const text = theme === "dark" ? "Gunakan mode terang" : "Gunakan mode gelap";
  return (
    <Button className={cn("size-11 shrink-0 px-0", className)} onClick={toggle} aria-label={text} title={text}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        {theme === "dark"
          ? <><circle cx="12" cy="12" r="4.5" fill="currentColor" /><path d="M12 1.5v2.5M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8" /></>
          : <path d="M20.5 14.2A8.8 8.8 0 0 1 9.8 3.5a8.8 8.8 0 1 0 10.7 10.7z" fill="currentColor" />}
      </svg>
    </Button>
  );
}
export const linkButton = (kind: "primary" | "plain" = "plain") => cn(button({ kind }), "hover:bg-moss-soft", kind === "primary" && "hover:bg-moss");

export function Panel({ title, note, action, children, className }: { title?: ReactNode; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0", className)}>
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0"><h2 className="text-[1.1875rem]">{title}</h2>{note && <p className="text-sm text-muted">{note}</p>}</div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Judul halaman ada di header jendela (Shell); di sini hanya keterangan dan tindakannya. */
export function PageHead({ children, action }: { children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      {children && <p className="max-w-[76ch] min-w-0 text-sm text-muted">{children}</p>}
      {action}
    </div>
  );
}

const tone: Record<Level, string> = { LOW: "text-low", MODERATE: "text-moderate", HIGH: "text-high", CRITICAL: "text-critical", UNKNOWN: "text-unknown" };
export function Tag({ level, children, className }: { level: Level; children?: ReactNode; className?: string }) {
  return <span className={cn("inline-block shrink-0 text-sm font-semibold whitespace-nowrap", tone[level], className)}>{children ?? LEVEL_TEXT[level]}</span>;
}

export function Ago({ at, prefix = "" }: { at: string | null; prefix?: string }) {
  return <time dateTime={at ?? undefined}>{prefix}{ago(at, useNow())}</time>;
}

export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="border-l-2 border-critical pl-4">
      <p className="font-semibold text-critical">Data tidak dapat dimuat</p>
      <p className="mt-1">{error instanceof ApiFailure ? error.message : "Terjadi gangguan yang tidak dikenali."}</p>
      {retry && <Button className="mt-3" onClick={retry}>Coba lagi</Button>}
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="py-4"><p className="font-semibold">{title}</p>{children && <div className="mt-1 max-w-[60ch] text-muted">{children}</div>}</div>;
}
/** Tiga keadaan wajib: memuat, gagal, isi. Data lama tetap tampil bila pembaruan gagal. */
export function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return (
    <>
      {query.isError && <p role="alert" className="mb-3 border-l-2 border-high pl-4 text-high">Pembaruan gagal. Data di bawah berasal dari <Ago at={new Date(query.dataUpdatedAt).toISOString()} />.</p>}
      {children(query.data)}
    </>
  );
  if (query.isError) return <Failure error={query.error} retry={() => query.refetch()} />;
  return <p role="status" className="waiting p-6 text-muted">Memuat data…</p>;
}

const inputClass = "min-h-11 w-full rounded-md border border-control bg-button px-3 py-2 disabled:opacity-60 aria-invalid:border-critical";
export function Input({ className, ...rest }: ComponentProps<"input">) { return <input className={cn(inputClass, className)} {...rest} />; }
export function Select({ className, ...rest }: ComponentProps<"select">) { return <select className={cn(inputClass, className)} {...rest} />; }
export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (p: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode }) {
  const id = useId();
  const described = error || hint ? `${id}-d` : undefined;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      {children({ id, "aria-describedby": described, "aria-invalid": error ? true : undefined })}
      {(error || hint) && <p id={described} className={cn("mt-1 text-sm", error ? "text-critical" : "text-muted")}>{error ?? hint}</p>}
    </div>
  );
}

export function Modal({ open, onOpenChange, title, description, children, side }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: string; children: ReactNode; side?: boolean }) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-40 bg-[#081411]/55" />
        <RDialog.Content aria-describedby={description ? undefined : ""} className={cn("fixed z-50 overflow-y-auto shadow-lg", side
          ? "glass-drawer inset-y-0 left-0 w-[17rem] max-w-[85vw]"
          : "top-1/2 left-1/2 max-h-[90dvh] w-[min(480px,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-lg bg-raised p-6")}>
          <div className={cn("flex items-start justify-between gap-4", side && "p-4")}>
            <RDialog.Title className="pt-2 text-xl">{title}</RDialog.Title>
            <RDialog.Close className="-mt-1 min-h-11 shrink-0 rounded-md px-3 text-sm font-semibold text-moss hover:bg-moss-soft">Tutup</RDialog.Close>
          </div>
          {description && <RDialog.Description className="mb-4 text-muted">{description}</RDialog.Description>}
          {children}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export interface FormField { name: string; label: string; hint?: string; type?: "text" | "number" | "password" | "email" | "textarea"; options?: [string, string][]; required?: boolean; value?: string; step?: string }
/** Dialog isian generik: tombol pemicu, field, kirim, dan pesan galat dari server. */
export function FormDialog<T>({ trigger, label, kind, title, description, fields = [], submit, danger, done, onSubmit }: {
  trigger: string; label?: string; danger?: boolean; done?: string | ((result: T) => string); kind?: "primary" | "plain" | "quiet" | "danger"; title: string; description?: string; fields?: FormField[]; submit: string;
  onSubmit: (values: Record<string, string>) => Promise<T>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  return (
    <>
      <Button kind={kind} aria-label={label} onClick={() => { setError(""); setOpen(true); }}>{trigger}</Button>
      <Modal open={open} onOpenChange={setOpen} title={title} description={description}>
        <form className="grid gap-4" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setError("");
          try {
            const result = await onSubmit(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
            setOpen(false);
            toast(typeof done === "function" ? done(result) : done ?? `${title}: tersimpan`);
          } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
        }}>
          {fields.map((f) => (
            <Field key={f.name} label={f.required === false ? `${f.label} (opsional)` : f.label} hint={f.hint}>
              {(p) => f.options
                ? <Select {...p} name={f.name} defaultValue={f.value}>{f.options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select>
                : f.type === "textarea"
                  ? <textarea {...p} name={f.name} rows={4} required={f.required !== false} defaultValue={f.value} className={inputClass} />
                  : <Input {...p} name={f.name} type={f.type ?? "text"} step={f.step ?? "any"} required={f.required !== false} defaultValue={f.value} autoComplete={f.type === "password" ? "new-password" : "off"} />}
            </Field>
          ))}
          {error && <p role="alert" className="font-medium text-critical">{error}</p>}
          <Button type="submit" kind={danger || kind === "danger" ? "danger" : "primary"} busy={busy}>{submit}</Button>
        </form>
      </Modal>
    </>
  );
}

export const Tabs = RTabs.Root;
export const TabPanel = ({ className, ...p }: ComponentProps<typeof RTabs.Content>) => <RTabs.Content className={cn("pt-5", className)} {...p} />;
export function TabList({ items, label }: { items: [string, string][]; label: string }) {
  return (
    <RTabs.List aria-label={label} className="grid grid-cols-2 gap-x-4 sm:flex sm:flex-wrap sm:gap-x-5">
      {items.map(([value, text]) => (
        <RTabs.Trigger key={value} value={value} className="min-h-11 min-w-11 border-b-2 border-transparent text-sm font-medium text-muted hover:text-ink data-[state=active]:border-moss data-[state=active]:text-moss">{text}</RTabs.Trigger>
      ))}
    </RTabs.List>
  );
}

const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; text: string; bad?: boolean }[]>([]);
  const push = useCallback((text: string, bad?: boolean) => {
    const id = Date.now() + Math.random();
    setItems((v) => [...v.slice(-2), { id, text, bad }]);
    setTimeout(() => setItems((v) => v.filter((i) => i.id !== id)), bad ? 9000 : 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 grid justify-items-end gap-2">
        {items.map((i) => <p key={i.id} className={cn("max-w-md rounded-md px-4 py-3 font-medium shadow-lg", i.bad ? "bg-critical text-on-status" : "bg-ink text-bg")}>{i.text}</p>)}
      </div>
    </ToastContext.Provider>
  );
}
