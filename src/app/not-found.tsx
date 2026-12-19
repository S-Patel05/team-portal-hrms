import Link from "next/link";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/shell/status-screen";
import { CurrentPath } from "@/components/shell/current-path";

export default function NotFound() {
  return (
    <StatusScreen
      icon={SearchX}
      title="There’s nothing at this address."
      actions={
        <Button variant="node" asChild>
          <Link href="/dashboard">Go to Home</Link>
        </Button>
      }
    >
      <CurrentPath className="font-medium text-ink" /> isn’t a page here. The link may be old, or the page may have moved.
    </StatusScreen>
  );
}
