import { Search } from "lucide-react";

export function SearchField({ value, label, onChange }: { value: string; label: string; onChange(value: string): void }) {
  return <label className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[11px] bg-foreground/5 px-3 focus-within:outline-2 focus-within:outline-ring">
    <Search className="size-[17px] shrink-0 text-muted-foreground" />
    <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={label} aria-label={label} className="w-full min-w-0 bg-transparent outline-none placeholder:text-muted-foreground" />
  </label>;
}
