import Link from "next/link";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { requirePagePermission } from "@/platform/authz";
import { listPeople } from "@/modules/org/service";
import { PeopleTable } from "@/modules/org/components/people-table";
import { cn } from "@/lib/utils";

export const metadata = { title: "People" };

const STATUSES = [
  { id: "active", label: "Active" },
  { id: "inactive", label: "Deactivated" },
  { id: "archived", label: "Archived" },
  { id: "all", label: "All" },
] as const;

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const actor = await requirePagePermission("people.manage");
  const raw = (await searchParams).status;
  const status = STATUSES.some((s) => s.id === raw) ? (raw as (typeof STATUSES)[number]["id"]) : "active";
  const [rows, all] = await Promise.all([listPeople(actor, { status }), status === "all" ? null : listPeople(actor, { status: "all" })]);
  const everyone = all ?? rows;
  const counts = Object.fromEntries(STATUSES.map((s) => [s.id, s.id === "all" ? everyone.length : everyone.filter((r) => r.status === s.id).length]));
  const onboarding = everyone.filter((r) => r.openChecklists.some((c) => c.kind === "onboarding")).length;
  const offboarding = everyone.filter((r) => r.openChecklists.some((c) => c.kind === "offboarding")).length;
  const review = everyone.filter((r) => r.legalNameNeedsReview).length;

  return (
    <>
      <PageHeader
        title="People"
        standfirst={`Everyone’s record, documents and first and last weeks. ${counts.active} active${onboarding ? `, ${onboarding} starting` : ""}${offboarding ? `, ${offboarding} leaving` : ""}${review ? `, ${review} legal ${review === 1 ? "name" : "names"} to check` : ""}.`}
        tools={
          <>
            <Button variant="outline" asChild>
              <Link href="/people/checklists">Checklists</Link>
            </Button>
            <Button variant="primary" asChild>
              <Link href="/people/new">
                <UserPlus data-icon="inline-start" />
                Add person
              </Link>
            </Button>
          </>
        }
      />
      <div className="kw-settle" style={{ "--i": 1 } as React.CSSProperties}>
        <nav aria-label="Filter by status" className="mb-4 flex flex-wrap items-center gap-1.5">
          {STATUSES.map((s) => (
            <Link
              key={s.id}
              href={s.id === "active" ? "/people" : `/people?status=${s.id}`}
              aria-current={status === s.id ? "page" : undefined}
              className={cn(
                "kw-press inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-ui font-medium coarse:h-11",
                status === s.id ? "border-transparent bg-action-tint text-action-tint-ink" : "border-line-strong bg-surface text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
              )}
            >
              {s.label} <span className="tabular text-meta font-semibold">{counts[s.id]}</span>
            </Link>
          ))}
        </nav>
        <PeopleTable rows={rows} status={status} />
      </div>
    </>
  );
}
