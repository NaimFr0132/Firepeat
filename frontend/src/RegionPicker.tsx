/** Pencarian provinsi dan kabupaten/kota memakai Autocomplete dari MUI (versi tanpa gaya, diberi tampilan FIREPEAT). */
import useAutocomplete, { createFilterOptions } from "@mui/material/useAutocomplete";
import { useQuery } from "@tanstack/react-query";
import { cn, Input } from "./ui";

export interface Region { id: string; name: string; group: string; bbox: [number, number, number, number] }
export const INDONESIA: Region = { id: "all", name: "Seluruh Indonesia", group: "Negara", bbox: [95, -11.1, 141.1, 6.1] };
const match = createFilterOptions<Region>({ stringify: (r) => `${r.name} ${r.group}`, limit: 80 });
/** Dalam satu kelompok, nama yang diawali ketikan didahulukan: "riau" memilih Riau, bukan Kepulauan Riau. */
const filterOptions: typeof match = (options, state) => {
  const found = match(options, state), groups = [...new Set(found.map((r) => r.group))], typed = state.inputValue.trim().toLowerCase();
  const rank = (r: Region) => groups.indexOf(r.group) * 2 + (r.name.toLowerCase().startsWith(typed) ? 0 : 1);
  return found.sort((a, b) => rank(a) - rank(b));
};

export function RegionPicker({ value, onChange }: { value: Region | null; onChange: (r: Region | null) => void }) {
  const regions = useQuery({
    queryKey: ["wilayah"], staleTime: Infinity, refetchInterval: false,
    queryFn: async () => {
      const r = await fetch("/geo/wilayah.json");
      if (!r.ok) throw new Error("Daftar daerah gagal dimuat");
      return [INDONESIA, ...await r.json() as Region[]];
    },
  });
  const { getRootProps, getInputLabelProps, getInputProps, getListboxProps, getOptionProps, groupedOptions, popupOpen, inputValue } = useAutocomplete<Region>({
    id: "daerah", options: regions.data ?? [], value, onChange: (_, r) => onChange(r), filterOptions, autoHighlight: true, openOnFocus: true,
    groupBy: (r) => r.group, getOptionLabel: (r) => r.name, getOptionKey: (r) => r.id, isOptionEqualToValue: (a, b) => a.id === b.id,
  });
  const groups = groupedOptions as unknown as { key: number; index: number; group: string; options: Region[] }[];
  return (
      <div className="relative min-w-0">
        <label {...getInputLabelProps()} className="sr-only">Pilih daerah</label>
        <div {...getRootProps()}>
          <Input {...getInputProps() as React.ComponentProps<"input">} placeholder={regions.isError ? "Daftar daerah gagal dimuat" : "Cari provinsi atau kabupaten"} disabled={regions.isError} />
        </div>
        {popupOpen && (groups.length > 0
          ? <ul {...getListboxProps()} className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-control bg-raised py-1 shadow-lg">
              {groups.map((g) => (
                <li key={g.key} role="presentation">
                  <p className="px-3 pt-2 pb-1 text-sm text-muted">{g.group}</p>
                  <ul role="group" aria-label={g.group}>
                    {g.options.map((r, i) => {
                      const { key, ...option } = getOptionProps({ option: r, index: g.index + i });
                      return <li key={key} {...option} className="flex min-h-11 cursor-pointer items-center px-3 aria-selected:font-semibold [&.Mui-focused]:bg-moss-soft">{r.name}</li>;
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          : <p role="status" className={cn("absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-control bg-raised p-3", regions.isPending && "waiting")}>{regions.isPending ? "Memuat daftar daerah" : `Tidak ada daerah bernama "${inputValue}"`}</p>)}
      </div>
  );
}
