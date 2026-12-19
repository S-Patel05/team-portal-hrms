import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, ClipboardCheck, X } from "lucide-react";
import type { ApprovalsResponse } from "@kw/contract";
import { api } from "@/lib/api";
import { fieldError, messageOf } from "@/lib/errors";
import { formatRelative } from "@/lib/format";
import { portalUrl } from "@/lib/portal";
import { afterChange, K } from "../data";
import { useNow, useOnline } from "../hooks";
import { Button } from "../ui/button";
import { Avatar, Empty, ErrorLine, Group, Pill, SectionHead, Skeleton } from "../ui/display";
import { Field, Textarea } from "../ui/field";
import { useToast } from "../ui/toast";

type Approval = ApprovalsResponse["items"][number];

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** Requests waiting for you: approve, or reject with a reason (EXT-06; same checks as the portal). */
export function ApprovalsTab({ timeZone, origin }: { timeZone: string; origin: string }) {
  const headId = useId();
  const now = useNow(60_000);
  const q = useQuery({ queryKey: K.approvals, queryFn: () => api("approvalsList"), refetchInterval: 60_000 });
  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="Waiting for your approval" count={q.data?.items.length ?? null} />
      {q.isPending ? (
        <Group className="mt-2 p-3">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="mt-3 h-4 w-1/2" />
          <Skeleton className="mt-4 h-9 w-full" />
        </Group>
      ) : q.isError ? (
        <ErrorLine className="mt-2" message={`Couldn’t load approvals. ${messageOf(q.error)}`} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Group className="mt-2">
          <Empty icon={ClipboardCheck} title="Nothing waits for you" body="Leave requests and time corrections that need your decision appear here." />
        </Group>
      ) : (
        <ul className="mt-2 grid gap-2">
          {q.data.items.map((a) => (
            <ApprovalCard key={a.id} approval={a} timeZone={timeZone} origin={origin} now={now} />
          ))}
        </ul>
      )}
      {q.data && q.data.elsewhere.count > 0 && (
        <a
          href={portalUrl(origin, q.data.elsewhere.href)}
          target="_blank"
          rel="noreferrer"
          className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-3 text-ui text-foreground shadow-slab hover:bg-muted"
        >
          <span>
            {q.data.elsewhere.count} more {q.data.elsewhere.count === 1 ? "request needs" : "requests need"} the portal (expenses, payroll, documents)
          </span>
          <ArrowUpRight aria-hidden className="size-4 shrink-0 text-signal-text" />
        </a>
      )}
    </section>
  );
}

function ApprovalCard({ approval: a, timeZone, origin, now }: { approval: Approval; timeZone: string; origin: string; now: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const titleId = useId();
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState("");

  useEffect(() => {
    if (rejecting) commentRef.current?.focus();
  }, [rejecting]);

  const decide = useMutation({
    mutationFn: (decision: "approved" | "rejected") => api("approvalDecide", { id: a.id, body: { decision, comment: comment.trim() || null } }),
    onSuccess: (res) => {
      toast({ message: res.message });
      afterChange(qc, K.approvals);
    },
  });
  const commentError = fieldError(decide.error, "comment");
  const online = useOnline();

  return (
    <li>
      <Group as="section" aria-labelledby={titleId} className="p-3">
        <div className="flex items-start gap-3">
          <Avatar name={a.requesterName} initials={initialsOf(a.requesterName)} />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-cell text-muted-foreground">
              <span className="font-semibold text-foreground">{a.requesterName}</span>
              <span aria-hidden>·</span>
              <span>{formatRelative(a.createdAt, now, timeZone)}</span>
            </p>
            <h3 id={titleId} className="mt-0.5 text-ui font-semibold text-foreground">
              {a.title}
            </h3>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Pill tone="info">{a.typeLabel}</Pill>
          <Pill tone="neutral" dot={false}>
            {a.stepLabel}
          </Pill>
        </div>
        {a.summary && <p className="mt-2 text-body text-foreground">{a.summary}</p>}
        {a.onBehalfOfName && <p className="mt-1 text-2xs text-muted-foreground">You decide for {a.onBehalfOfName} (delegated).</p>}

        {rejecting && (
          <Field className="kw-enter mt-3" label="Why are you rejecting it?" hint={`${a.requesterName} will see this.`} error={commentError}>
            {({ id, describedBy, invalid }) => (
              <Textarea ref={commentRef} id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
            )}
          </Field>
        )}
        {decide.error && !commentError && <ErrorLine className="mt-3" message={messageOf(decide.error)} />}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {rejecting ? (
            <>
              <Button variant="danger" busy={decide.isPending} disabled={!online || !comment.trim()} onClick={() => decide.mutate("rejected")}>
                <X aria-hidden />
                Reject request
              </Button>
              <Button variant="outline" disabled={decide.isPending} onClick={() => setRejecting(false)}>
                Back
              </Button>
            </>
          ) : (
            <>
              <Button variant="primary" busy={decide.isPending} disabled={!online} onClick={() => decide.mutate("approved")}>
                <Check aria-hidden />
                Approve
              </Button>
              <Button variant="outline" disabled={decide.isPending} onClick={() => setRejecting(true)}>
                Reject
              </Button>
              <a href={portalUrl(origin, a.href)} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-ui font-medium text-signal-text hover:underline">
                Details
                <ArrowUpRight aria-hidden className="size-4" />
              </a>
            </>
          )}
        </div>
      </Group>
    </li>
  );
}
