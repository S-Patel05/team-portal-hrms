import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { env } from "@/platform/env";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "Can’t sign in" };

const KNOWN: Record<string, string> = {
  account_not_linked: "This Google account isn’t approved for the portal. An admin can approve the exact address if you need it.",
  signup_disabled: "There is no portal account for this Google account. Accounts are created by HR, not by signing up.",
  sign_up_disabled: "There is no portal account for this Google account. Accounts are created by HR, not by signing up.",
  access_denied: "Google sign-in was cancelled before it finished.",
};

/**
 * Denied: the reason in plain words, not a code; Try another account (primary) and, when the company
 * has a contact email in Settings, Email the company.
 * AUTH-04: the attempt itself is logged by the sign-in gate.
 */
export default async function DeniedPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const domain = env().GOOGLE_WORKSPACE_DOMAIN;
  const contactEmail = (await loadCompanySettings().catch(() => null))?.contact.email?.trim() || null;
  const message =
    (error && KNOWN[error]) ??
    `This Google account isn’t set up for the portal. ${domain ? `Use your @${domain} account, or ask` : "Ask"} an admin to approve the one you used.`;
  return (
    <div className="kw-settle slab p-6 md:p-8" style={{ "--i": 0 } as React.CSSProperties}>
      <span className="grid size-12 place-items-center rounded-full bg-warn-soft text-warn">
        <ShieldAlert className="size-6" aria-hidden />
      </span>
      <h1 className="kw-display mt-4 text-ink">This account can’t sign in here.</h1>
      <p className="mt-2 text-body text-ink-muted">{message}</p>
      <p className="mt-3 text-2xs text-ink-subtle">This attempt has been recorded{error ? ` · ${error.slice(0, 40)}` : ""}.</p>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button variant="node" asChild>
          <Link href="/sign-in">Try another account</Link>
        </Button>
        {contactEmail && (
          <Button variant="outline" asChild>
            <a href={`mailto:${contactEmail}?subject=Portal%20access`}>Email the company</a>
          </Button>
        )}
      </div>
    </div>
  );
}
