"use client";

import { useEffect, useRef, useState } from "react";
import { MessageSquare, Trash2 } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { ErrorState } from "@/components/shell/error-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { DATE_LOCALE } from "@/platform/time/format";
import { addCommentAction, deleteCommentAction, resolveThreadAction } from "../actions";
import type { CommentDTO, ThreadDTO } from "../model/dto";
import { useAction } from "./use-action";

function when(iso: string) {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return new Intl.DateTimeFormat(DATE_LOCALE, { weekday: "short", month: "short", day: "numeric" }).format(d);
}

function Comment({ c, documentId, deletable, reply }: { c: CommentDTO; documentId: string; deletable: boolean; reply?: boolean }) {
  const { run, pending } = useAction();
  return (
    <div className={cn("grid grid-cols-[1.625rem_minmax(0,1fr)] gap-x-2.5", reply && "grid-cols-[1.25rem_minmax(0,1fr)]")}>
      <UserAvatar name={c.authorName} size="xs" className={cn("mt-0.5", reply && "size-5 text-[0.5625rem]")} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 text-meta">
          <span className="text-ui font-semibold text-ink">{c.authorName}</span>
          <time dateTime={c.createdAt} className="text-ink-muted" title={new Date(c.createdAt).toLocaleString()}>
            {when(c.createdAt)}
          </time>
          <span className="text-ink-muted">· on {c.createdOnLabel}</span>
          {c.mine && deletable && (
            <button
              type="button"
              className="ml-auto inline-flex size-7 items-center justify-center rounded-[8px] text-ink-2 transition-colors duration-(--dur-hover) ease-out fine:hover:bg-bad-bg fine:hover:text-bad-ink coarse:size-10"
              aria-label="Delete this comment"
              aria-disabled={pending || undefined}
              onClick={() => !pending && run(deleteCommentAction, { documentId, commentId: c.id }, { success: "Comment deleted" })}
            >
              <Trash2 className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
        {c.quote && <blockquote className="mt-1.5 rounded-[8px] bg-raised px-2.5 py-1.5 text-ui text-ink-2 italic">“{c.quote}”</blockquote>}
        <p className="mt-1 text-body whitespace-pre-wrap text-ink">{c.body}</p>
      </div>
    </div>
  );
}

function Composer({
  documentId,
  blockId,
  threadId,
  quote,
  viewingLabel,
  placeholder,
  autoFocus,
  onDone,
}: {
  documentId: string;
  blockId: string;
  threadId?: string;
  quote?: string;
  viewingLabel: string;
  placeholder: string;
  autoFocus?: boolean;
  onDone?: () => void;
}) {
  const [body, setBody] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const { run, pending, error, setError } = useAction();
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus, blockId]);
  const submit = async () => {
    if (!body.trim()) return;
    const r = await run(addCommentAction, { documentId, blockId, body, quote, threadId: threadId ?? null, viewingLabel }, { silentError: true });
    if (r.ok) {
      setBody("");
      onDone?.();
    }
  };
  // Phones (DIRECTION.md §10): while a composer is open, the bar's raised node posts it.
  const formRef = useRef<HTMLFormElement>(null);
  useMobileNode({ label: threadId ? "Reply" : "Comment", icon: MessageSquare, when: ["engine"], disabled: pending || !body.trim(), onSelect: () => formRef.current?.requestSubmit() });
  return (
    <form
      ref={formRef}
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {quote && <blockquote className="border-l border-ink-muted pl-2.5 text-cell text-ink-muted italic">“{quote}”</blockquote>}
      <Textarea
        ref={ref}
        rows={threadId ? 2 : 3}
        value={body}
        onChange={(e) => {
          setBody(e.target.value);
          if (error) setError(null);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-invalid={error ? true : undefined}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
          }
        }}
      />
      {error && <ErrorState inline title="Couldn’t post" description="Your reply is kept here" onRetry={() => void submit()} className="px-0" />}
      <div className="flex items-center justify-end gap-1">
        {onDone && (
          <Button type="button" variant="quiet" size="sm" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="node" size="sm" className="hidden md:inline-flex" aria-disabled={pending || !body.trim() || undefined} onClick={(e) => (pending || !body.trim()) && e.preventDefault()}>
          {pending && <Spinner />}
          {threadId ? "Reply" : "Comment"}
          <KbdGroup>
            <Kbd>⌘</Kbd>
            <Kbd>↵</Kbd>
          </KbdGroup>
        </Button>
      </div>
    </form>
  );
}

/** The comments rail: threads on hairlines, anchored to a block across versions. */
export function CommentsPanel({
  documentId,
  threads,
  viewingLabel,
  canComment,
  activeBlock,
  composeFor,
  onComposeDone,
  onSelectThread,
  onClearBlock,
  onCompose,
  blockLabel,
  onComposingChange,
}: {
  documentId: string;
  threads: ThreadDTO[];
  viewingLabel: string;
  canComment: boolean;
  activeBlock: string | null;
  composeFor: { blockId: string; quote: string } | null;
  onComposeDone: () => void;
  onSelectThread: (t: ThreadDTO) => void;
  onClearBlock: () => void;
  onCompose: (blockId: string) => void;
  blockLabel: (blockId: string) => string;
  /** Tells the reader when a composer is open, so the phone bar's node can hand over to it. */
  onComposingChange?: (composing: boolean) => void;
}) {
  const [show, setShow] = useState<"open" | "resolved">("open");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const composing = Boolean(canComment && (composeFor || replyTo));
  useEffect(() => {
    onComposingChange?.(composing);
  }, [composing, onComposingChange]);
  const { run, pending } = useAction();
  const scoped = activeBlock ? threads.filter((t) => t.blockId === activeBlock) : threads;
  const list = scoped.filter((t) => (show === "open" ? !t.resolved : t.resolved));
  const openTotal = scoped.filter((t) => !t.resolved).length;
  const resolvedTotal = scoped.length - openTotal;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="kw-sub kw-sub--dense text-ink">
          Comments
        </h2>
        <div className="flex gap-0.5 rounded-full bg-raised p-0.5" role="group" aria-label="Show threads">
          {(["open", "resolved"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={show === k}
              onClick={() => setShow(k)}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-meta font-semibold transition-colors duration-(--dur-hover) ease-out coarse:h-10 coarse:px-3.5",
                show === k ? "bg-surface text-ink shadow-1" : "text-ink-2 fine:hover:text-ink",
              )}
            >
              {k === "open" ? "Open" : "Resolved"} <span className="tabular font-medium">{k === "open" ? openTotal : resolvedTotal}</span>
            </button>
          ))}
        </div>
      </div>

      {activeBlock && (
        <div className="mt-3 flex items-baseline justify-between gap-2 text-cell">
          <span className="min-w-0 truncate">
            <span className="text-ink-2">On </span>
            <span className="text-ink">{blockLabel(activeBlock)}</span>
          </span>
          <Button variant="quiet" size="sm" onClick={onClearBlock} className="shrink-0 text-cell text-ink-muted">
            Show all comments
          </Button>
        </div>
      )}

      {canComment && composeFor && (
        <div className="mt-3 border-t border-line pt-3">
          <Composer
            documentId={documentId}
            blockId={composeFor.blockId}
            quote={composeFor.quote || undefined}
            viewingLabel={viewingLabel}
            placeholder="Write a comment for the team"
            autoFocus
            onDone={onComposeDone}
          />
        </div>
      )}
      {canComment && activeBlock && !composeFor && (
        <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => onCompose(activeBlock)}>
          Comment on this part
        </Button>
      )}

      {list.length === 0 ? (
        <p className="mt-3 border-t border-line py-4 text-ui text-ink-2">
          {show === "open"
            ? activeBlock
              ? "No open comments on this part."
              : canComment
                ? "No open comments. Use the speech bubble beside any paragraph, or select words first to quote them."
                : "No open comments yet."
            : "Nothing resolved yet."}
        </p>
      ) : (
        <ul className="mt-3 border-t border-line">
          {list.map((t) => (
            <li key={t.id} className={cn("border-b border-line py-3", activeBlock === t.blockId && "-mx-2 rounded-[12px] bg-raised px-2")}>
              <button type="button" onClick={() => onSelectThread(t)} className="mb-2 flex w-full flex-wrap items-center gap-x-1.5 gap-y-1 rounded-[8px] text-left text-meta font-medium text-ink-2 fine:hover:text-ink">
                <span className="truncate">On {t.blockLabel}</span>
                {t.orphaned && <StatusBadge tone="muted">Part removed in this version</StatusBadge>}
                {t.outdated && !t.orphaned && <StatusBadge tone="warning">Text changed since</StatusBadge>}
              </button>
              <Comment c={t.root} documentId={documentId} deletable={t.replies.length === 0} />
              {t.replies.length > 0 && (
                <ul className="mt-3 space-y-3 border-l border-line pl-3">
                  {t.replies.map((r) => (
                    <li key={r.id}>
                      <Comment c={r} documentId={documentId} deletable reply />
                    </li>
                  ))}
                </ul>
              )}
              {t.resolved && (
                <p className="mt-2">
                  <StatusBadge tone="success">
                    Resolved by {t.resolvedByName ?? "someone"}
                    {t.resolvedOnLabel ? ` on ${t.resolvedOnLabel}` : ""}
                  </StatusBadge>
                </p>
              )}
              {canComment && (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {!t.resolved && replyTo !== t.id && (
                    <Button variant="quiet" size="sm" className="text-cell" onClick={() => setReplyTo(t.id)}>
                      Reply
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    size="sm"
                    className="text-cell text-ink-muted"
                    aria-disabled={pending || undefined}
                    onClick={() => !pending && run(resolveThreadAction, { documentId, threadId: t.id, resolved: !t.resolved, viewingLabel }, { success: t.resolved ? "Thread reopened" : "Thread resolved" })}
                  >
                    {t.resolved ? "Reopen" : "Resolve"}
                  </Button>
                </div>
              )}
              {replyTo === t.id && (
                <div className="mt-2">
                  <Composer documentId={documentId} blockId={t.blockId} threadId={t.id} viewingLabel={viewingLabel} placeholder="Write a reply" autoFocus onDone={() => setReplyTo(null)} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
