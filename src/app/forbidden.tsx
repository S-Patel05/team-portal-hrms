import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/shell/status-screen";

/** HTTP 403 outside the app shell (a `forbidden()` raised above `(app)/layout.tsx`). Mirrors not-found.tsx. */
export default function Forbidden() {
  return (
    <StatusScreen
      icon={Lock}
      tone="warning"
      title="You don’t have access to this page."
      actions={
        <Button variant="node" asChild>
          <Link href="/dashboard">Go to Home</Link>
        </Button>
      }
    >
      Your role doesn’t include this area. If you need it for your work, ask an admin to grant it.
    </StatusScreen>
  );
}
