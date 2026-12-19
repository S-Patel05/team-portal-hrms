"use client";

import { useRouter } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Pick the draft or any saved version to read (?v=). "Reading" labels the picker. */
export function VersionSwitcher({ base, value, options, id = "version-switch" }: { base: string; value: string; options: { ref: string; label: string }[]; id?: string }) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-ui font-semibold text-ink-2">
        Reading
      </label>
      <Select value={value} onValueChange={(v) => router.push(v === "draft" ? base : `${base}?v=${v}`)}>
        <SelectTrigger id={id} className="w-[min(20rem,70vw)]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.ref} value={o.ref}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
