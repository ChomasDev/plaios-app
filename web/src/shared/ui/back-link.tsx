import { ChevronLeft } from "lucide-react";

export function BackLink({ href, label }: { href: string; label: string }) {
  return <a href={href} className="-ml-2 flex h-[34px] w-fit items-center gap-1.5 rounded-[9px] pr-2.5 pl-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground">
    <ChevronLeft className="size-[17px]" />{label}
  </a>;
}
