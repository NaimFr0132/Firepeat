import SloshGauge from "./reactbits/SloshGauge";

export function PeatCore({ value, className, compact = false }: { value: number | null; className?: string; compact?: boolean }) {
  return (
    <figure className={`grid justify-items-center gap-2 text-center text-xs text-muted ${className}`}>
      {value === null ? <span className="grid h-28 w-full max-w-20 place-items-center rounded-lg border border-dashed border-control">Tanpa data</span> :
        <SloshGauge value={value} unit="%" ariaLabel="Indeks kelembapan tanah" liquidColor="#72c9f5" glassColor="#173746"
          width={compact ? 76 : 96} height={compact ? 124 : 174} radius={20} />}
      <figcaption>Indeks kelembapan tanah</figcaption>
    </figure>
  );
}
