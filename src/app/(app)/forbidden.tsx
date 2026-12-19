"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/shell/status-screen";

/** Company money and payroll (FINX-01): only a Super Admin holds or grants these, so "ask an admin" is a dead end there. */
const MONEY_AREA = /^\/(finance|payroll)(\/|$)/;

/**
 * HTTP 403 inside the app shell: rendered when a page or nested layout calls `forbidden()`
 * (e.g. `requirePagePermission`). The decision is made before the response streams, so the
 * status code is a real 403, not a 200 carrying this screen. The sidebar stays. On finance and
 * payroll addresses the copy says who the area is for and points to the person's own pay instead.
 */
export default function Forbidden() {
  const pathname = usePathname() ?? "";
  if (MONEY_AREA.test(pathname)) {
    return (
      <StatusScreen
        framed={false}
        icon={Lock}
        tone="warning"
        title="This page is for top management only."
        actions={
          <>
            <Button variant="node" asChild>
              <Link href="/my/salary">Open My salary</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/dashboard">Go to Home</Link>
            </Button>
          </>
        }
      >
        Company money and payroll are for top management only. Your own pay and slips are in My salary.
      </StatusScreen>
    );
  }
  return (
    <StatusScreen
      framed={false}
      icon={Lock}
      tone="warning"
      title="You don’t have access to this page."
      actions={
        <Button variant="node" asChild>
          <Link href="/dashboard">Go to Home</Link>
        </Button>
      }
    >
      Your role doesn’t include this area. If you need it for your work, ask an admin to grant it; the request is recorded.
    </StatusScreen>
  );
}
