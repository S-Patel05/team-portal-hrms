"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** URL-driven select (`?<param>=`) used for leave-type and team filters. */
export function UrlSelect({ param, value, options, allLabel, label, className }: { param: string; value: string | null; options: { value: string; label: string }[]; allLabel: string; label: string; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <Select
      value={value ?? "all"}
      onValueChange={(v) => {
        const next = new URLSearchParams(search.toString());
        if (v === "all") next.delete(param);
        else next.set(param, v);
        const qs = next.toString();
        router.push(qs ? `${pathname}?${qs}` : pathname);
      }}
    >
      <SelectTrigger aria-label={label} className={className ?? "w-52"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
