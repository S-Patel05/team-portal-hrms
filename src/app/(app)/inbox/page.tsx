import Link from "next/link";
import { ArrowRight, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shell/banner";
import { requirePageActor } from "@/platform/authz";
import { countApprovalInbox } from "@/platform/approvals";
import NotificationsPage from "../notifications/page";

export const metadata = { title: "Inbox" };

/**
 * `/inbox` (IMPLEMENTATION-PLAN P2, additive alias): the Inbox the sidebar, the phone bar and the bell
 * open. It renders the notifications Inbox as it is today; until the INBOX group folds decisions into it
 * (Needs you · Updates · Done, P3), requests waiting for this person are one tap away in a banner on
 * top, so "Inbox (4)" always leads to the 4 things. No route was removed.
 */
export default async function InboxPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePageActor();
  const waiting = await countApprovalInbox(actor).catch(() => 0);
  return (
    <>
      {waiting > 0 && (
        <Banner
          tone="info"
          icon={Inbox}
          className="mb-6"
          title={waiting === 1 ? "1 request is waiting for your decision." : `${waiting} requests are waiting for your decision.`}
          action={
            <Button asChild>
              <Link href="/approvals">
                Open approvals <ArrowRight data-icon="inline-end" aria-hidden />
              </Link>
            </Button>
          }
        >
          Open them to see the details and decide.
        </Banner>
      )}
      <NotificationsPage {...props} />
    </>
  );
}
