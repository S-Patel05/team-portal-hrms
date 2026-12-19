import Link from "next/link";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CurrentPath } from "@/components/shell/current-path";
import { StatusScreen } from "@/components/shell/status-screen";

/**
 * HTTP 404 inside the app shell: `notFound()` from a page, or an unknown path via `[...slug]`.
 * Renders inside the shell's <main>; the root `not-found.tsx` is only for paths outside the shell.
 */
export default function AppNotFound() {
  return (
    <StatusScreen
      framed={false}
      icon={SearchX}
      title="There’s nothing at this address."
      actions={
        <Button variant="node" asChild>
          <Link href="/dashboard">Go to Home</Link>
        </Button>
      }
    >
      <CurrentPath className="font-medium text-ink" /> isn’t a page here. The link may be old, the item may have been removed, or it isn’t shared with you.
    </StatusScreen>
  );
}
