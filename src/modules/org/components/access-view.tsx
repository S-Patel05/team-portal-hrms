"use client";

import { useMemo, useState } from "react";
import { CircleCheck, Lock, Search, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMediaQuery } from "./roster-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { DateTimeText } from "@/components/shell/date-time-text";
import { EmptyState } from "@/components/shell/empty-state";
import { PERMISSIONS, PERMISSION_DESCRIPTIONS, ROLES, ROLE_LABELS, ROLE_PERMISSIONS, ROLE_RANK, ROLE_SUMMARY, allowsNarrowScope, isSuperAdminOnlyGrant, type Permission, type Role } from "@/platform/authz/permissions";
import { cn } from "@/lib/utils";
import { changeRoleAction, denyPermissionAction, grantPermissionAction, removeOverrideAction, startViewAsAction, transferOwnershipAction } from "../actions";
import { FormField, NativeSelect, syncTabParam, useAction } from "./form-bits";
import { AlternateEmails, type AlternateEmailRow } from "./record-bits";

export interface AccessPerson {
  id: string;
  name: string;
  code: string;
  designation: string;
  role: Role;
  status: string;
  photoUrl: string | null;
  /** The Owner (BUILD-CONTRACT §10). */
  isOwner?: boolean;
  overrides: {
    id: string;
    permission: Permission;
    effect: "grant" | "revoke";
    scope: string;
    reason: string;
    expiresAt: Date | string | null;
    createdAt: Date | string;
    grantedByName: string | null;
  }[];
}

const SENSITIVE: Permission[] = ["pricing.view", "pricing.share_external", "finance.view", "compensation.view", "payroll.approve", "impersonate", "roles.manage", "vault.manage"];

function PersonAccess({
  person,
  viewer,
  timeZone,
  ownerSet,
  viewerIsOwner,
}: {
  person: AccessPerson;
  viewer: { id: string; role: Role; permissions: string[] };
  timeZone: string;
  ownerSet: boolean;
  viewerIsOwner: boolean;
}) {
  const { run, pending, errorFor } = useAction();
  const [confirmCode, setConfirmCode] = useState("");
  const [role, setRole] = useState<Role>(person.role);
  const [roleReason, setRoleReason] = useState("");
  const [perm, setPerm] = useState<Permission | "">("");
  const [effect, setEffect] = useState<"grant" | "revoke">("grant");
  const [scope, setScope] = useState<"org" | "team" | "self">("org");
  const [reason, setReason] = useState("");
  const [expires, setExpires] = useState("");
  const isSuper = viewer.role === "super_admin";
  // Mirrors the server rules (platform/authz/owner.ts); the server is the authority.
  const lockReason = person.isOwner
    ? viewerIsOwner
      ? "You are the Owner. Your role and access can’t change here; transfer ownership to another Super Admin first."
      : "This is the Owner. Nobody can change the Owner’s role or access."
    : person.role === "super_admin" && !isSuper
      ? "Only a Super Admin can change a Super Admin’s access."
      : person.role === "super_admin" && ownerSet && !viewerIsOwner
        ? "Only the Owner can demote a Super Admin or change their access. You can still make other people Super Admins."
        : null;
  const targetLocked = lockReason !== null;
  // Only the Owner transfers ownership. With no Owner recorded nobody can claim it here.
  const canTransfer = person.role === "super_admin" && !person.isOwner && person.status === "active" && viewerIsOwner;
  const roleOptions = ROLES.filter((r) => isSuper || ROLE_RANK[r] < ROLE_RANK[viewer.role]);
  const defaults = ROLE_PERMISSIONS[person.role];
  const revoked = new Set(person.overrides.filter((o) => o.effect === "revoke").map((o) => o.permission));
  const granted = new Map(person.overrides.filter((o) => o.effect === "grant").map((o) => [o.permission, o.scope]));
  const effective = PERMISSIONS.filter((p) => (defaults[p] && !revoked.has(p)) || granted.has(p));
  // Grant: anything not held yet (or held below company-wide scope). Remove: role defaults still in force.
  // Non-Super-Admins can only grant what they hold themselves (server enforces the same).
  const grantable = PERMISSIONS.filter((p) =>
    effect === "grant" ? !effective.includes(p) || (Boolean(defaults[p]) && defaults[p] !== "org" && !granted.has(p)) : Boolean(defaults[p]) && !revoked.has(p),
  ).filter((p) => effect === "revoke" || isSuper || (viewer.permissions.includes(p) && !isSuperAdminOnlyGrant(p)));
  const narrowScopeOk = perm === "" || allowsNarrowScope(perm);

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-3 border-b border-line pb-4">
        <UserAvatar name={person.name} src={person.photoUrl} size="md" />
        <div className="min-w-0">
          <p className="kw-sub flex items-center gap-2 text-ink">
            {person.name}
            {person.isOwner && <Badge variant="default">Owner</Badge>}
          </p>
          <p className="text-cell text-ink-muted">
            {person.designation} · <span className="tabular">{person.code}</span> · {ROLE_LABELS[person.role]}
          </p>
        </div>
      </header>
      {lockReason && (
        <p className="flex items-start gap-2 rounded-sm bg-slab-2 px-3 py-2 text-body text-ink-muted">
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
          {lockReason}
        </p>
      )}

      <section className="space-y-3" aria-labelledby="acc-role">
        <h3 id="acc-role" className="kw-sub kw-sub--dense text-ink">
          Role
        </h3>
        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => changeRoleAction({ employeeId: person.id, role, reason: roleReason || undefined }), { success: `${person.name} is now ${ROLE_LABELS[role]}` });
          }}
        >
          <FormField label="Role" htmlFor="acc-role-sel">
            <NativeSelect id="acc-role-sel" value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={targetLocked || person.id === viewer.id}>
              {[...new Set([person.role, ...roleOptions])].map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="Reason" htmlFor="acc-role-reason">
            <Input id="acc-role-reason" value={roleReason} onChange={(e) => setRoleReason(e.target.value)} placeholder="e.g. Promoted to Engineering Lead" disabled={targetLocked} />
          </FormField>
          <Button type="submit" variant="outline" disabled={pending || role === person.role || targetLocked}>
            Change role
          </Button>
        </form>
        {/* What the picked role allows, in plain words (it follows the picker before you save). */}
        <div className="rounded-[var(--r-tile)] bg-raised px-4 py-3" aria-live="polite">
          <p className="text-label text-ink-2">
            {/^[AEIOU]/.test(ROLE_LABELS[role]) ? "An" : "A"} {ROLE_LABELS[role]} can
          </p>
          <ul className="mt-1.5 space-y-1 text-body text-ink">
            {ROLE_SUMMARY[role].map((line) => (
              <li key={line} className="grid grid-cols-[0.875rem_minmax(0,1fr)] gap-x-2">
                <span aria-hidden className="mt-[0.62em] size-1.5 rounded-full bg-line-strong" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="space-y-3 border-t border-line pt-5" aria-labelledby="acc-over">
        <h3 id="acc-over" className="kw-sub kw-sub--dense text-ink">
          Individual permissions
        </h3>
        {person.overrides.length === 0 ? (
          <p className="text-body text-ink-muted">No exceptions. They have exactly the {ROLE_LABELS[person.role]} permissions.</p>
        ) : (
          <ul className="ledger">
            {person.overrides.map((o) => (
              <li key={o.id} className="ledger-row ledger-row--two">
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-body text-ink">
                    <StatusBadge tone={o.effect === "grant" ? "success" : "danger"}>{o.effect === "grant" ? "Granted" : "Removed"}</StatusBadge>
                    <span className="truncate" title={o.permission}>
                      {PERMISSION_DESCRIPTIONS[o.permission as Permission] ?? o.permission}
                    </span>
                    {o.effect === "grant" && o.scope !== "org" && <span className="text-cell text-ink-muted">· {o.scope}</span>}
                  </span>
                  <span className="block truncate text-cell text-ink-muted">
                    {o.reason} · {o.grantedByName ?? "System"}, <DateTimeText value={o.createdAt} timeZone={timeZone} format="date" />
                    {o.expiresAt && (
                      <>
                        {" "}
                        · until <DateTimeText value={o.expiresAt} timeZone={timeZone} format="date" />
                      </>
                    )}
                  </span>
                </span>
                {!targetLocked && (
                  <ConfirmDialog
                    trigger={
                      <Button className="text-bad fine:hover:bg-bad-soft" size="sm" variant="outline" aria-label={`Withdraw the exception: ${PERMISSION_DESCRIPTIONS[o.permission as Permission] ?? o.permission}`}>
                        Withdraw
                      </Button>
                    }
                    title={`Withdraw this exception? ${PERMISSION_DESCRIPTIONS[o.permission as Permission] ?? o.permission}`}
                    description={`${person.name} goes back to the ${ROLE_LABELS[person.role]} default for this permission.`}
                    confirmLabel="Withdraw"
                    onConfirm={async () => Boolean(await run(() => removeOverrideAction({ overrideId: o.id }), { success: "Exception withdrawn" }))}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {!targetLocked && (
          <form
            className="grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!perm) return;
              const ok = await run(
                () =>
                  effect === "grant"
                    ? grantPermissionAction({ employeeId: person.id, permission: perm, scope: narrowScopeOk ? scope : "org", reason, expiresOn: expires || null })
                    : denyPermissionAction({ employeeId: person.id, permission: perm, reason }),
                { success: effect === "grant" ? `Permission given: ${PERMISSION_DESCRIPTIONS[perm]}` : `Permission taken away: ${PERMISSION_DESCRIPTIONS[perm]}` },
              );
              if (ok) {
                setPerm("");
                setReason("");
                setExpires("");
              }
            }}
          >
            <FormField label="Change" htmlFor="acc-eff">
              <NativeSelect id="acc-eff" value={effect} onChange={(e) => setEffect(e.target.value as "grant" | "revoke")}>
                <option value="grant">Grant a permission</option>
                <option value="revoke">Remove a role default</option>
              </NativeSelect>
            </FormField>
            <FormField label="Permission" htmlFor="acc-perm" error={errorFor("permission")}>
              <NativeSelect id="acc-perm" value={perm} onChange={(e) => setPerm(e.target.value as Permission)}>
                <option value="">Choose a permission</option>
                {grantable.map((p) => (
                  <option key={p} value={p}>
                    {PERMISSION_DESCRIPTIONS[p]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            {effect === "grant" && (
              <>
                <FormField
                  label="Scope"
                  htmlFor="acc-scope"
                  description={narrowScopeOk ? "Team = people they lead or manage." : "This permission covers company-wide data, so it can only be granted for the whole company."}
                >
                  <NativeSelect id="acc-scope" value={narrowScopeOk ? scope : "org"} disabled={!narrowScopeOk} onChange={(e) => setScope(e.target.value as "org" | "team" | "self")}>
                    <option value="org">Whole company</option>
                    <option value="team">Their team</option>
                    <option value="self">Only their own records</option>
                  </NativeSelect>
                </FormField>
                <FormField label="Expires" htmlFor="acc-exp" description="Optional. Leave blank for no end date.">
                  <Input id="acc-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
                </FormField>
              </>
            )}
            <FormField label="Reason (audited)" htmlFor="acc-reason" error={errorFor("reason")} className="sm:col-span-2">
              <Input id="acc-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Covering proposals while Tobias is on leave" />
            </FormField>
            {perm && SENSITIVE.includes(perm) && (
              <p className="flex items-center gap-2 text-cell text-ink sm:col-span-2">
                <TriangleAlert aria-hidden className="size-4 shrink-0" />
                “{PERMISSION_DESCRIPTIONS[perm]}” touches private information. {person.name} is told, and the change is recorded in the audit log.
              </p>
            )}
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" variant="node" disabled={pending || !perm || reason.trim().length < 5}>
                {pending && <Spinner data-icon="inline-start" />}
                {effect === "grant" ? "Grant permission" : "Remove default"}
              </Button>
            </div>
          </form>
        )}
      </section>

      {canTransfer && (
        <section className="space-y-3 border-t border-line pt-5" aria-labelledby="acc-owner">
          <h3 id="acc-owner" className="kw-sub kw-sub--dense text-bad">
            Transfer ownership
          </h3>
          <p className="max-w-[60ch] text-body text-ink-muted">
            The Owner is the only person who can demote or deactivate Super Admins, and the default authorized signatory on salary slips. You keep Super Admin, but you stop
            being the Owner.
          </p>
          <FormField label={`Type ${person.code} to confirm`} htmlFor="acc-owner-code" error={errorFor("confirmCode")}>
            <Input id="acc-owner-code" value={confirmCode} onChange={(e) => setConfirmCode(e.target.value)} autoComplete="off" className="max-w-[12rem]" />
          </FormField>
          <ConfirmDialog
            trigger={
              <Button variant="destructive" disabled={pending || confirmCode.trim().toUpperCase() !== person.code.toUpperCase()}>
                Make {person.name} the Owner
              </Button>
            }
            title={`Transfer ownership to ${person.name}?`}
            description="Only the new Owner can give it back. This is logged."
            confirmLabel="Transfer ownership"
            destructive
            onConfirm={async () => Boolean(await run(() => transferOwnershipAction({ toEmployeeId: person.id, confirmCode }), { success: `${person.name} is now the Owner` }))}
          />
        </section>
      )}
      {!ownerSet && isSuper && person.role === "super_admin" && (
        <p role="note" className="max-w-[60ch] border-t border-line pt-5 text-body text-ink-muted">
          No Owner is recorded. The Owner can’t be claimed from the portal: it is set by the first production sign-in, or on the server with <code className="rounded-xs bg-slab-2 px-1 text-cell text-ink">pnpm owner:record</code>.
        </p>
      )}

      <section aria-labelledby="acc-eff-list" className="border-t border-line pt-5">
        <h3 id="acc-eff-list" className="kw-sub kw-sub--dense mb-2 text-ink">
          What they can do <span className="tabular text-cell font-normal text-ink-muted">{effective.length}</span>
        </h3>
        <ul className="flex flex-wrap gap-1.5">
          {effective.map((p) => (
            <li key={p}>
              <Badge variant={granted.has(p) ? "default" : "outline"} title={p} className={cn("h-auto min-h-6 py-1 whitespace-normal", SENSITIVE.includes(p) && "text-ink")}>
                {granted.has(p) && <CircleCheck aria-hidden className="size-4 shrink-0 text-ok" />}
                {PERMISSION_DESCRIPTIONS[p]}
              </Badge>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Role defaults as an operate table: tick glyphs for company-wide, the scope word otherwise. */
function RoleMatrix() {
  return (
    <div className="overflow-x-auto lg:overflow-visible">
      <Table>
        <caption className="sr-only">Default permissions by role, defined in code</caption>
        <TableHeader>
          <TableRow className="fine:hover:bg-transparent">
            <TableHead>Permission</TableHead>
            {[...ROLES].reverse().map((r) => (
              <TableHead key={r} className="text-center whitespace-nowrap">
                {ROLE_LABELS[r]}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {PERMISSIONS.map((p) => (
            <TableRow key={p} className="fine:hover:bg-transparent">
              <TableCell className="h-10 text-ui">
                <span className="text-ink" title={p}>
                  {PERMISSION_DESCRIPTIONS[p]}
                </span>
              </TableCell>
              {[...ROLES].reverse().map((r) => {
                const s = ROLE_PERMISSIONS[r][p];
                return (
                  <TableCell key={r} className="h-8 text-center text-cell">
                    {s === "org" ? (
                      <CircleCheck role="img" aria-label="Whole company" className="mx-auto size-4 text-ok" />
                    ) : s ? (
                      <span className="text-ink-muted">{s === "team" ? "Team" : "Own"}</span>
                    ) : (
                      <span className="text-line-strong" aria-label="No">
                        —
                      </span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export interface AllowlistRow {
  id: string;
  email: string;
  note: string | null;
  bound: boolean;
  boundAt: Date | string | null;
  createdAt: Date | string;
  revokedAt: Date | string | null;
  employeeId: string;
  employeeName: string;
  addedByName: string | null;
}

export interface SignInAttemptRow {
  id: string;
  email: string | null;
  method: string;
  outcome: string;
  reason: string;
  hostedDomain: string | null;
  employeeName: string | null;
  ipAddress: string | null;
  createdAt: Date | string;
}

const DENY_REASONS: Record<string, string> = {
  missing_claims: "Google didn’t send the expected identity details",
  not_provisioned: "No employee record for that email",
  not_allowlisted: "Personal account not on the allowlist",
  hd_mismatch: "Not a company Google account",
  email_unverified: "Google email not verified",
  account_inactive: "Employee is deactivated",
  sub_mismatch: "Different Google account than the one bound",
  allowlist_revoked: "Alternate email was revoked",
};

export function AccessView({
  people,
  viewer,
  timeZone,
  initialEmployee,
  initialTab,
  allowlist,
  attempts,
  viewAsHistory,
  canImpersonate,
  canManagePeople,
}: {
  people: AccessPerson[];
  viewer: { id: string; role: Role; permissions: string[] };
  timeZone: string;
  initialEmployee: string | null;
  initialTab: string;
  allowlist: AllowlistRow[];
  attempts: SignInAttemptRow[];
  viewAsHistory: { id: string; reason: string | null; startedAt: Date | string; endedAt: Date | string | null; impersonatorName: string; targetName: string }[];
  canImpersonate: boolean;
  canManagePeople: boolean;
}) {
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(initialEmployee ?? null);
  const wide = useMediaQuery("(min-width: 1024px)");
  const [allowFor, setAllowFor] = useState("");
  const [viewAs, setViewAs] = useState("");
  const [viewAsReason, setViewAsReason] = useState("");
  const { run, pending } = useAction();
  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? people.filter((p) => [p.name, p.code, p.designation, ROLE_LABELS[p.role]].some((s) => s.toLowerCase().includes(n))) : people;
  }, [people, q]);
  const person = people.find((p) => p.id === selected) ?? null;
  const exceptions = people.reduce((n, p) => n + p.overrides.length, 0);
  const byEmployee = new Map<string, AlternateEmailRow[]>();
  for (const a of allowlist) {
    byEmployee.set(a.employeeId, [
      ...(byEmployee.get(a.employeeId) ?? []),
      { id: a.id, email: a.email, note: a.note, googleSub: a.bound ? "bound" : null, boundAt: a.boundAt, createdAt: a.createdAt, revokedAt: a.revokedAt },
    ]);
  }

  return (
    <Tabs defaultValue={initialTab} onValueChange={syncTabParam} className="kw-settle gap-5" style={{ "--i": 1 } as React.CSSProperties}>
      <div className="-mx-1 overflow-x-auto px-1">
        <TabsList variant="line" className="h-auto w-max p-0">
          <TabsTrigger value="people">
            People and roles {exceptions > 0 && <span className="tabular text-cell text-ink-muted">{exceptions} {exceptions === 1 ? "exception" : "exceptions"}</span>}
          </TabsTrigger>
          <TabsTrigger value="matrix">Role defaults</TabsTrigger>
          <TabsTrigger value="allowlist">
            Alternate sign-ins <span className="tabular text-cell text-ink-muted">{allowlist.filter((a) => !a.revokedAt).length}</span>
          </TabsTrigger>
          {canImpersonate && <TabsTrigger value="viewas">View as</TabsTrigger>}
          <TabsTrigger value="attempts">
            Sign-in attempts <span className="tabular text-cell text-ink-muted">{attempts.filter((a) => a.outcome !== "allowed").length} refused</span>
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="people">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[26.25rem_minmax(0,1fr)]">
          <div className={cn("space-y-3", person && !wide && "hidden")}>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person or role" aria-label="Find a person or role" className="pl-9" />
            </div>
            <ul className="slab divide-y divide-line overflow-hidden p-1.5">
              {filtered.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(p.id)}
                    aria-current={selected === p.id ? "true" : undefined}
                    className={cn(
                      "flex min-h-14 w-full items-center gap-3 rounded-[var(--r-tile)] px-2.5 py-2 text-left outline-none transition-[background-color] duration-(--dur-hover) ease-out fine:hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
                      selected === p.id && "bg-raised ring-1 ring-line-strong ring-inset",
                    )}
                  >
                    <UserAvatar name={p.name} src={p.photoUrl} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-2 text-ui font-semibold text-ink">
                        <span className="truncate">{p.name}</span>
                        {p.isOwner && <Badge variant="secondary">Owner</Badge>}
                      </span>
                      <span className="mt-0.5 flex min-w-0 items-center gap-2 text-meta text-ink-2">
                        <span>{ROLE_LABELS[p.role]}</span>
                        {p.status !== "active" && <StatusBadge status={p.status} size="sm" />}
                      </span>
                    </span>
                    {p.overrides.length > 0 && (
                      <Badge variant="warning" className="shrink-0">
                        <span className="tabular">{p.overrides.length}</span> {p.overrides.length === 1 ? "exception" : "exceptions"}
                      </Badge>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className={cn("min-w-0", !person && "hidden lg:block")}>
            {person ? (
              <div className="slab slab--lift kw-fade p-5" key={person.id}>
                <Button variant="outline" size="sm" className="mb-3 lg:hidden" onClick={() => setSelected(null)}>
                  ← Back to people
                </Button>
                <PersonAccess
                  key={person.id}
                  person={person}
                  viewer={viewer}
                  timeZone={timeZone}
                  ownerSet={people.some((p) => p.isOwner)}
                  viewerIsOwner={people.some((p) => p.isOwner && p.id === viewer.id)}
                />
              </div>
            ) : (
              <EmptyState compact piece="node" title="Pick someone." description="Change their role or give them an individual permission; every change is audited and takes effect on their next page load." />
            )}
          </div>
        </div>
      </TabsContent>

      <TabsContent value="matrix">
        <p className="mb-4 max-w-[70ch] text-body text-ink-muted">
          Defaults are defined in code and reviewed with every release. Use individual permissions for exceptions. Pricing is visible to Managers and Super Admins only; Admins need an explicit grant, and sharing prices with clients is grant-only.
        </p>
        <RoleMatrix />
      </TabsContent>

      <TabsContent value="allowlist">
        <div className="space-y-6">
          <p className="max-w-[70ch] text-body text-ink-muted">
            People normally sign in with their company Google account. Allow a personal Google account only when needed; it binds to the first Google identity that uses it.
          </p>
          {canManagePeople && (
            <div className="max-w-sm">
              <FormField label={viewer.role === "super_admin" ? "Add an alternate sign-in for" : "Review alternate sign-ins for"} htmlFor="al-person">
                <NativeSelect id="al-person" value={allowFor} onChange={(e) => setAllowFor(e.target.value)}>
                  <option value="">Choose a person</option>
                  {people
                    .filter((p) => p.status === "active")
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </NativeSelect>
              </FormField>
            </div>
          )}
          {allowFor && <AlternateEmails employeeId={allowFor} rows={byEmployee.get(allowFor) ?? []} timeZone={timeZone} canManage={canManagePeople} canAdd={canManagePeople && viewer.role === "super_admin"} />}
          <section className="slab p-5">
            <h3 className="kw-sub kw-sub--dense mb-1 text-ink">All alternate sign-ins</h3>
            {allowlist.length === 0 ? (
              <p className="text-body text-ink-muted">None. Everyone signs in with their company Google account.</p>
            ) : (
              <ul className="ledger">
                {allowlist.map((a) => (
                  <li key={a.id} className="ledger-row ledger-row--two">
                    <span className="min-w-0">
                      <span className={cn("block truncate text-body", a.revokedAt ? "text-ink-muted line-through" : "text-ink")}>{a.email}</span>
                      <span className="block truncate text-cell text-ink-muted">
                        for {a.employeeName} · added by {a.addedByName ?? "System"} <DateTimeText value={a.createdAt} timeZone={timeZone} format="date" />
                        {a.note ? ` · ${a.note}` : ""}
                      </span>
                    </span>
                    <StatusBadge tone={a.revokedAt ? "muted" : a.bound ? "success" : "info"}>{a.revokedAt ? "Revoked" : a.bound ? "Bound" : "Waiting for first sign-in"}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </TabsContent>

      {canImpersonate && (
        <TabsContent value="viewas">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[7fr_5fr]">
            <form
              className="slab h-fit space-y-4 p-5"
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await run(() => startViewAsAction({ employeeId: viewAs, reason: viewAsReason }), { refresh: false });
                // Full reload: the actor changes for every server component.
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                if (ok) window.location.assign("/dashboard");
              }}
            >
              <div>
                <h2 className="kw-sub text-ink">See the portal as someone else</h2>
                <p className="mt-1 max-w-[52ch] text-cell text-ink-muted">
                  Read-only: you can’t change anything while viewing as them. The session and every page you open are recorded under your name. Use it to check what someone can see.
                </p>
              </div>
              <FormField label="Person" htmlFor="va-person">
                <NativeSelect id="va-person" value={viewAs} onChange={(e) => setViewAs(e.target.value)}>
                  <option value="">Choose a person</option>
                  {people
                    .filter((p) => p.status === "active" && p.id !== viewer.id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {ROLE_LABELS[p.role]}
                      </option>
                    ))}
                </NativeSelect>
              </FormField>
              <FormField label="Reason (audited)" htmlFor="va-reason">
                <Input id="va-reason" value={viewAsReason} onChange={(e) => setViewAsReason(e.target.value)} placeholder="e.g. Sam reports the leave page shows the wrong balance" />
              </FormField>
              <div className="flex justify-end border-t border-line pt-4">
                <Button type="submit" variant="node" disabled={pending || !viewAs || viewAsReason.trim().length < 5}>
                  {pending && <Spinner data-icon="inline-start" />}
                  Start viewing as
                </Button>
              </div>
            </form>
            <section className="slab p-5">
              <h3 className="kw-sub kw-sub--dense mb-1 text-ink">Recent view-as sessions</h3>
              {viewAsHistory.length === 0 ? (
                <p className="text-body text-ink-muted">No one has used view-as yet.</p>
              ) : (
                <ul className="ledger">
                  {viewAsHistory.map((v) => (
                    <li key={v.id} className="ledger-row ledger-row--two">
                      <span className="min-w-0">
                      <span className="block truncate text-body text-ink">
                        {v.impersonatorName} <span className="text-ink-muted">viewed as</span> {v.targetName}
                      </span>
                      <span className="block truncate text-cell text-ink-muted">
                        <DateTimeText value={v.startedAt} timeZone={timeZone} />
                        {v.endedAt ? (
                          <>
                            {" "}
                            → <DateTimeText value={v.endedAt} timeZone={timeZone} format="time" />
                          </>
                        ) : (
                          " · still open"
                        )}
                        {v.reason ? ` · ${v.reason}` : ""}
                      </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </TabsContent>
      )}

      <TabsContent value="attempts">
        {attempts.length === 0 ? (
          <EmptyState compact piece="node" title="No sign-in attempts recorded yet." description="Every Google and dev sign-in, allowed or refused, is listed here with its reason." />
        ) : (
          <div className="overflow-x-auto lg:overflow-visible">
            <Table>
              <caption className="sr-only">Recent sign-in attempts</caption>
              <TableHeader>
                <TableRow className="fine:hover:bg-transparent">
                  <TableHead>When</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>From</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {attempts.map((a) => (
                  <TableRow key={a.id} className="fine:hover:bg-transparent">
                    <TableCell className="tabular h-8 whitespace-nowrap text-cell text-ink-muted">
                      <DateTimeText value={a.createdAt} timeZone={timeZone} />
                    </TableCell>
                    <TableCell className="h-8 text-cell">
                      <span className="block max-w-[20rem] truncate">
                        <span className="text-ink">{a.email ?? "Unknown"}</span>
                        <span className="text-ink-muted">
                          {" "}
                          · {a.method === "dev" ? "Dev login" : "Google"}
                          {a.employeeName ? ` · ${a.employeeName}` : ""}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="h-8 text-cell">
                      <span className="flex items-center gap-2">
                        <StatusBadge status={a.outcome === "allowed" ? "approved" : "rejected"}>{a.outcome === "allowed" ? "Allowed" : "Refused"}</StatusBadge>
                        {a.outcome !== "allowed" && <span className="truncate text-ink-muted">· {DENY_REASONS[a.reason] ?? a.reason}</span>}
                      </span>
                    </TableCell>
                    <TableCell className="tabular h-8 text-cell text-ink-muted">{a.ipAddress ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}
