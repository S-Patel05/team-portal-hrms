import { APP_NAME } from "../lib/env";
import { cn } from "./ui/cn";

/** The product mark (the portal's app icon): three tiles and the orange node tile. */
export function AppMark({ className, title = APP_NAME }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 136 136" role="img" aria-label={title} className={cn("size-10 shrink-0", className)}>
      <rect width="136" height="136" rx="28" fill="#0C0D0F" />
      <rect x="22" y="22" width="42.32" height="42.32" fill="#F2EEE6" />
      <rect x="71.68" y="22" width="42.32" height="42.32" fill="#F2EEE6" />
      <rect x="22" y="71.68" width="42.32" height="42.32" fill="#F2EEE6" />
      <rect x="71.68" y="71.68" width="42.32" height="42.32" fill="#FF5A1F" />
    </svg>
  );
}
