"use client";

import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/shell/error-state";
import { UserAvatar } from "@/components/shell/user-avatar";
import { StatusBadge } from "@/components/shell/status-badge";
import { ROLE_LABELS, type Role } from "@/platform/authz/permissions";

type DevUser = { id: string; name: string; email: string; role: Role; designation: string; code: string };

/**
 * Dev-only "sign in as" list: seeded people with work names and roles, below a rule in the
 * sign-in card. Rendered only when devLoginEnabled().
 */
export function DevLogin({ users, next }: { users: DevUser[]; next?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signIn = async (id: string) => {
    setBusy(id);
    setError(null);
    const res = await fetch("/api/auth/dev/sign-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId: id }),
    });
    if (!res.ok) {
      setBusy(null);
      setError("That account can’t sign in (inactive or not provisioned).");
      return;
    }
    window.location.assign(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
  };
  return (
    <section aria-labelledby="dev-login-title" className="mt-8 border-t border-line pt-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="dev-login-title" className="kw-sub kw-sub--dense text-ink">
          Development sign-in
        </h2>
        <StatusBadge tone="wait" fix>Test servers only</StatusBadge>
      </div>
      {error && <ErrorState inline title="Couldn’t sign in" description={error} className="mt-2" />}
      <ul className="ledger -mx-2 mt-3 max-h-[24rem] overflow-y-auto px-2">
        {users.map((u) => (
          <li key={u.id}>
            <button
              type="button"
              onClick={() => signIn(u.id)}
              aria-disabled={busy !== null || undefined}
              className="ledger-row ledger-row--link -mx-2 min-h-14 w-[calc(100%+1rem)] px-2 text-left"
            >
              <span className="flex min-w-0 items-center gap-3">
                <UserAvatar name={u.name} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-ui font-semibold text-ink">{u.name}</span>
                  <span className="block truncate text-meta text-ink-2">
                    {ROLE_LABELS[u.role]} · {u.designation}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-ui font-semibold text-action-ink">{busy === u.id ? <Spinner className="size-4" /> : "Sign in"}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
