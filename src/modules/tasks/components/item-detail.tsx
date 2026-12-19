"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { DateTimeText } from "@/components/shell/date-time-text";
import { ErrorState } from "@/components/shell/error-state";
import { UserAvatar } from "@/components/shell/user-avatar";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { Check, CircleAlert, Link2, Pencil, Play, RotateCcw, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ActionItemDetail, ActionItemLinkDTO } from "../service";
import { ACTION_ITEM_STATUSES, type ActionItemPriority, type ActionItemStatus } from "../schema-constants";
import { LINK_TYPE_LABELS, STATUS_LABELS } from "../shared";
import {
  claimActionItem,
  commentOnActionItem,
  deleteActionItem,
  deleteActionItemComment,
  linkActionItem,
  reassignActionItem,
  setActionItemStatus,
  unlinkActionItem,
  updateActionItem,
} from "../actions";
import { STATUS_TONE, StatusIcon } from "./item-meta";
import { LinkPicker } from "./link-picker";

const ON_CLS: Record<ActionItemStatus, string> = {
  todo: "border-neutral-text/40 bg-neutral-soft text-neutral-text",
  in_progress: "border-info-ink/40 bg-info-soft text-info-ink",
  blocked: "border-bad/40 bg-bad-soft text-bad",
  done: "border-ok/40 bg-ok-soft text-ok",
};
import { AssigneeSelect, decodeAssignee, FieldError, PrioritySelect, type AssignOptions } from "./item-form";
import { useLiveList } from "@/platform/realtime/live";

type Result = { ok: true } | { ok: false; error: { message: string; fieldErrors?: Record<string, string[]> } };

/** Runs an action with an optimistic feel: a saving hairline while pending, an inline error row on failure. */
function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<{ message: string; retry: () => void } | null>(null);
  const run = (fn: () => Promise<Result | { ok: boolean; error?: { message: string } }>, success?: string, after?: () => void) => {
    const attempt = () =>
      start(async () => {
        setError(null);
        const res = (await fn()) as Result;
        if (!res.ok) {
          setError({ message: res.error.message, retry: attempt });
          return;
        }
        if (success) toast.success(success);
        after?.();
        router.refresh();
      });
    attempt();
  };
  return { pending, run, error, clear: () => setError(null) };
}

const Saving = ({ on }: { on: boolean }) => (on ? <span className="kw-saving" aria-hidden /> : null);

/** The page's node: the next state action for this item (Start · Mark done · Unblock); Reopen is an outline. */
export function StateActionButton({ item }: { item: ActionItemDetail }) {
  const { pending, run, error } = useRun();
  const next: { label: string; status: ActionItemStatus; node: boolean } =
    item.status === "todo"
      ? { label: "Start", status: "in_progress", node: true }
      : item.status === "in_progress"
        ? { label: "Mark done", status: "done", node: true }
        : item.status === "blocked"
          ? { label: "Unblock", status: "in_progress", node: true }
          : { label: "Reopen", status: "todo", node: false };
  const NextIcon = next.status === "done" ? Check : next.status === "todo" ? RotateCcw : Play;
  const act = () => !pending && run(() => setActionItemStatus({ id: item.id, status: next.status }), next.status === "done" ? "Marked done" : undefined);
  // Phones (DIRECTION.md §10): the bar's raised node is this item's state action.
  useMobileNode(item.canWork && next.node ? { label: next.label, icon: Play, when: ["eod"], disabled: pending, onSelect: act } : null);
  if (!item.canWork) return null;
  return (
    <span className={cn("relative inline-flex flex-col items-end gap-1", next.node && "hidden md:inline-flex")}>
      <Button variant={next.node ? "node" : "outline"} aria-disabled={pending || undefined} onClick={act}>
        {pending ? <Spinner data-icon="inline-start" /> : <NextIcon data-icon="inline-start" />}
        {next.label}
      </Button>
      {error && <ErrorState inline title="Couldn’t save" description={error.message} onRetry={error.retry} />}
    </span>
  );
}

/** Status as a 4-way control of colour-coded options (icon + word); Blocked asks for the reason inline. */
export function StatusControl({ item }: { item: ActionItemDetail }) {
  const { pending, run, error } = useRun();
  const [draft, setDraft] = useState<ActionItemStatus | null>(null);
  const [reason, setReason] = useState(item.blockedReason ?? "");
  const shown = draft ?? item.status;

  const apply = (status: ActionItemStatus) => {
    if (status === item.status && status !== "blocked") return;
    if (status === "blocked") {
      setDraft("blocked");
      return;
    }
    setDraft(null);
    run(() => setActionItemStatus({ id: item.id, status }), status === "done" ? "Marked done" : undefined);
  };

  return (
    <div className="relative space-y-4">
      <div role="radiogroup" aria-label="Status" className="flex flex-wrap gap-1.5">
        {ACTION_ITEM_STATUSES.map((s) => {
          const on = shown === s;
          return (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={!item.canWork || pending || undefined}
              onClick={() => item.canWork && !pending && apply(s)}
              data-tone={STATUS_TONE[s]}
              className={cn(
                "kw-press inline-flex h-9 items-center gap-2 rounded-sm border px-3 text-ui font-medium outline-none transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring coarse:h-11",
                on ? ON_CLS[s] : "border-line-strong bg-slab text-ink fine:hover:bg-slab-2",
                "aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
              )}
            >
              <StatusIcon status={s} />
              {STATUS_LABELS[s]}
              {on && <span className="sr-only">, current status</span>}
            </button>
          );
        })}
      </div>
      {shown === "blocked" && item.canWork && (draft === "blocked" || item.status === "blocked") && (
        <form
          className="space-y-2 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => setActionItemStatus({ id: item.id, status: "blocked", blockedReason: reason }), "Marked blocked · your lead sees it tonight", () => setDraft(null));
          }}
        >
          <Label htmlFor="blocked-reason" className="text-ui text-ink">
            What’s in the way? <span className="font-normal text-ink-muted">· required</span>
          </Label>
          <Textarea id="blocked-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={1000} placeholder="Waiting on API credentials from Atlas" autoFocus={draft === "blocked"} />
          <p className="text-cell text-ink-muted">It goes on your lead’s dashboard and into tonight’s EOD until someone resolves it.</p>
          <div className="flex gap-2 pt-1">
            <Button type="submit" size="sm" variant="outline" aria-disabled={pending || !reason.trim() || undefined}>
              {pending && <Spinner />}
              {item.status === "blocked" ? "Update reason" : "Mark blocked"}
            </Button>
            {draft === "blocked" && (
              <Button type="button" size="sm" variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
      {item.status === "blocked" && item.blockedReason && !item.canWork && (
        <p className="inline-flex items-start gap-2 text-body text-bad">
          <CircleAlert aria-hidden className="size-4 shrink-0 mt-0.5" />
          Blocked · {item.blockedReason}
        </p>
      )}
      {error && <ErrorState inline title="Couldn’t save the status" description={error.message} onRetry={error.retry} />}
      <Saving on={pending} />
    </div>
  );
}

export function EditItem({ item, today }: { item: ActionItemDetail; today: string }) {
  const { pending, run, error } = useRun();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [priority, setPriority] = useState<ActionItemPriority>(item.priority);
  const [dueDate, setDueDate] = useState(item.dueDate ?? "");

  if (!item.canManage) {
    return item.description ? <Prose text={item.description} /> : <p className="text-body text-ink-muted">No details were added.</p>;
  }
  if (!editing) {
    return (
      <div className="space-y-3">
        {item.description ? <Prose text={item.description} /> : <p className="text-body text-ink-muted">No details yet. Add context, what done looks like, or who to ask.</p>}
        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
          <Pencil data-icon="inline-start" />
          Edit item
        </Button>
      </div>
    );
  }
  return (
    <form
      className="relative space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => updateActionItem({ id: item.id, title, description, priority, dueDate: dueDate || null }), "Saved", () => setEditing(false));
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="ed-title" className="text-ui text-ink">
          Title <span className="font-normal text-ink-muted">· required</span>
        </Label>
        <Input id="ed-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ed-desc" className="text-ui text-ink">
          Details
        </Label>
        <Textarea id="ed-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={5} maxLength={5000} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ed-priority" className="text-ui text-ink">
            Priority
          </Label>
          <PrioritySelect id="ed-priority" value={priority} onChange={setPriority} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ed-due" className="text-ui text-ink">
            Due
          </Label>
          <Input id="ed-due" type="date" value={dueDate} min={item.dueDate && item.dueDate < today ? item.dueDate : today} onChange={(e) => setDueDate(e.target.value)} className="tabular" />
        </div>
      </div>
      {error && <ErrorState inline title="Couldn’t save" description={error.message} onRetry={error.retry} />}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="outline" aria-disabled={pending || !title.trim() || undefined}>
          {pending && <Spinner />} Save changes
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)} aria-disabled={pending || undefined}>
          Cancel
        </Button>
      </div>
      <Saving on={pending} />
    </form>
  );
}

function Prose({ text }: { text: string }) {
  return <p className="max-w-[68ch] text-body whitespace-pre-wrap text-ink">{text}</p>;
}

export function ReassignControl({ item, options, selfId }: { item: ActionItemDetail; options: AssignOptions; selfId: string }) {
  const { pending, run, error } = useRun();
  const current = item.isPersonal ? "self" : item.team && !item.assignee ? `team:${item.team.id}` : item.assignee ? (item.assignee.id === selfId ? "self" : `emp:${item.assignee.id}`) : "self";
  const [value, setValue] = useState(current);
  if (!item.canManage || !options.canAssign) return null;
  return (
    <div className="relative space-y-2">
      <Label htmlFor="reassign" className="text-ui text-ink">
        Reassign
      </Label>
      <AssigneeSelect id="reassign" value={value} onChange={setValue} options={options} selfId={selfId} />
      {value !== current && (
        <Button size="sm" variant="outline" aria-disabled={pending || undefined} onClick={() => !pending && run(() => reassignActionItem({ id: item.id, assignee: decodeAssignee(value) }), "Reassigned · they’ve been notified")}>
          {pending && <Spinner />} Save assignee
        </Button>
      )}
      {error && <ErrorState inline title="Couldn’t reassign" description={error.message} onRetry={error.retry} />}
      <Saving on={pending} />
    </div>
  );
}

export function ClaimButton({ item }: { item: ActionItemDetail }) {
  const { pending, run } = useRun();
  if (!item.canClaim) return null;
  return (
    <Button variant="outline" aria-disabled={pending || undefined} onClick={() => !pending && run(() => claimActionItem({ id: item.id }), "It’s yours now")}>
      {pending && <Spinner />} Take this item
    </Button>
  );
}

export function DeleteItemButton({ item }: { item: ActionItemDetail }) {
  const router = useRouter();
  if (!item.canManage) return null;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" className="text-bad fine:hover:bg-bad-soft">
          <Trash2 data-icon="inline-start" />
          Delete
        </Button>
      }
      title={`Delete “${item.title}”?`}
      description="It leaves everyone’s lists. Its history stays in the activity log."
      confirmLabel="Delete task"
      destructive
      onConfirm={async () => {
        const res = await deleteActionItem({ id: item.id });
        if (!res.ok) {
          toast.error(res.error.message);
          return false;
        }
        toast.success("Task deleted");
        router.push("/tasks");
      }}
    />
  );
}

/** Comments as a thread on hairlines (no bubbles): 24px avatar, name, relative time, body. */
export function Comments({ item, timeZone, readOnly = false }: { item: ActionItemDetail; timeZone: string; readOnly?: boolean }) {
  // NOTIF-05: new comments and status changes by others appear without a reload.
  useLiveList("tasks", { types: ["task.changed"], ids: [item.id] });
  const { pending, run, error } = useRun();
  const [body, setBody] = useState("");
  return (
    <div className="relative space-y-4">
      {item.comments.length === 0 ? (
        <p className="text-body text-ink-muted">No notes yet. Notes on a personal item are only visible to you.</p>
      ) : (
        <ol className="ledger">
          {item.comments.map((c) => (
            <li key={c.id} className="flex gap-3 py-3">
              <UserAvatar name={c.author.name} src={c.author.image} size="xs" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-body font-medium text-ink">{c.author.name}</span>
                  <DateTimeText value={c.createdAt} timeZone={timeZone} format="relative" className="text-cell text-ink-muted" />
                  {c.mine && !readOnly && (
                    <Button variant="ghost" size="xs" className="ml-auto text-bad fine:hover:bg-bad-soft fine:hover:text-bad" onClick={() => run(() => deleteActionItemComment({ id: c.id, itemId: item.id }), "Comment deleted")} aria-disabled={pending || undefined}>
                      Delete
                    </Button>
                  )}
                </div>
                <p className="mt-1 text-body whitespace-pre-wrap text-ink">{c.body}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {item.canWork && !readOnly && (
        <form
          className={cn("space-y-2", item.comments.length > 0 && "border-t border-line pt-4")}
          onSubmit={(e) => {
            e.preventDefault();
            if (!body.trim()) return;
            run(() => commentOnActionItem({ itemId: item.id, body }), undefined, () => setBody(""));
          }}
        >
          <Label htmlFor="comment" className="sr-only">
            Add a note
          </Label>
          <Textarea
            id="comment"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="Add a note for yourself"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {error && <ErrorState inline title="Couldn’t post" description={`${error.message} · your comment is kept here`} onRetry={error.retry} />}
          <div className="flex items-center justify-end gap-2">
            <Button type="submit" size="sm" variant="outline" aria-disabled={pending || !body.trim() || undefined}>
              {pending && <Spinner />} Post
              <Kbd className="ml-1 hidden fine:inline-flex">⌘↵</Kbd>
            </Button>
          </div>
        </form>
      )}
      <Saving on={pending} />
    </div>
  );
}

export function Links({ item }: { item: ActionItemDetail }) {
  const { pending, run, error } = useRun();
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  return (
    <div className="relative space-y-3">
      {item.links.length === 0 && !adding && <p className="text-body text-ink-muted">Not linked to a client project or spec.</p>}
      {item.links.length > 0 && (
        <ul className="ledger">
          {item.links.map((l) => (
            <LinkRow key={l.id} link={l} canRemove={item.canWork} pending={pending} onRemove={() => run(() => unlinkActionItem({ id: l.id, itemId: item.id }), "Link removed")} />
          ))}
        </ul>
      )}
      {item.canWork &&
        (adding ? (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              setFieldError(null);
              run(
                async () => {
                  const res = await linkActionItem({ itemId: item.id, url, label: label || undefined });
                  if (!res.ok) setFieldError(res.error.fieldErrors?.url?.[0] ?? res.error.message);
                  return res;
                },
                "Linked",
                () => {
                  setUrl("");
                  setLabel("");
                  setAdding(false);
                },
              );
            }}
          >
            <p id="link-picker-label" className="text-ui font-semibold text-ink">
              Pick a project
            </p>
            <LinkPicker
              value={url}
              labelId="link-picker-label"
              onPick={(t) => {
                setUrl(t?.href ?? "");
                if (t && !label) setLabel(t.name);
              }}
            />
            <details>
              <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-[8px] px-1 text-meta font-semibold text-action-ink outline-none focus-visible:outline-2 focus-visible:outline-focus coarse:min-h-11">
                Link a spec or one requirement instead
              </summary>
              <div className="mt-2 space-y-1.5">
                <Label htmlFor="link-url" className="text-ui text-ink">
                  Page address
                </Label>
                <Input id="link-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="/projects/…/specs/…?req=REQ-ORD-014" aria-invalid={!!fieldError || undefined} aria-describedby={fieldError ? "link-url-err" : "link-url-hint"} />
                <p id="link-url-hint" className="text-meta text-ink-2">
                  Open the spec, copy the address from the browser, and paste it here.
                </p>
              </div>
            </details>
            {fieldError && <FieldError id="link-url-err" messages={[fieldError]} />}
            <Label htmlFor="link-label" className="text-ui text-ink">
              Name to show <span className="font-normal text-ink-2">(optional)</span>
            </Label>
            <Input id="link-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={160} placeholder="Atlas order tracking spec" />
            <div className="flex gap-2 pt-1">
              <Button type="submit" size="sm" variant="outline" aria-disabled={pending || !url.trim() || undefined}>
                {pending && <Spinner />} Add link
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Link2 data-icon="inline-start" />
            Link work
          </Button>
        ))}
      {error && !fieldError && <ErrorState inline title="Couldn’t save the link" description={error.message} onRetry={error.retry} />}
      <Saving on={pending} />
    </div>
  );
}

function LinkRow({ link, canRemove, pending, onRemove }: { link: ActionItemLinkDTO; canRemove: boolean; pending: boolean; onRemove: () => void }) {
  return (
    <li className="ledger-row ledger-row--two">
      <div className="min-w-0">
        <Link href={link.href} className="block truncate text-body text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
          {link.label}
        </Link>
        <span className="block text-cell text-ink-muted">{LINK_TYPE_LABELS[link.entityType]}</span>
      </div>
      {canRemove && (
        <Button variant="ghost" size="xs" className="text-bad fine:hover:bg-bad-soft fine:hover:text-bad" onClick={onRemove} aria-disabled={pending || undefined} aria-label={`Remove link ${link.label}`}>
          Remove
        </Button>
      )}
    </li>
  );
}
