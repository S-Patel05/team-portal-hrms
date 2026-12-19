import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { parseMessage, type Inline } from "../format";

/**
 * Renders a chat message from the markdown-lite AST as React text nodes (no HTML strings, so
 * typed markup is always shown as text). Links open in a new tab without a referrer.
 */
export function MessageBody({ body, mentions, selfId, highlight, className }: { body: string; mentions: Record<string, string>; selfId?: string; highlight?: string; className?: string }) {
  const blocks = parseMessage(body);
  const mark = (text: string): ReactNode => {
    const q = highlight?.trim();
    if (!q || q.length < 2) return text;
    const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
    return parts.map((p, i) =>
      i % 2 === 1 ? (
        <mark key={i} className="rounded-[2px] bg-mention-bg px-0.5 text-inherit outline outline-1 outline-[color-mix(in_oklab,var(--wait-solid)_40%,transparent)]">
          {p}
        </mark>
      ) : (
        <Fragment key={i}>{p}</Fragment>
      ),
    );
  };
  const inline = (nodes: Inline[]): ReactNode =>
    nodes.map((n, i) => {
      switch (n.t) {
        case "text":
          return <Fragment key={i}>{mark(n.v)}</Fragment>;
        case "br":
          return <br key={i} />;
        case "bold":
          return (
            <strong key={i} className="font-semibold">
              {inline(n.c)}
            </strong>
          );
        case "italic":
          return <em key={i}>{inline(n.c)}</em>;
        case "strike":
          return <s key={i}>{inline(n.c)}</s>;
        case "code":
          return (
            <code key={i} className="rounded-[4px] border border-line bg-raised px-1 py-px font-mono text-[0.85em] text-ink">
              {n.v}
            </code>
          );
        case "link":
          return (
            <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-action-ink underline decoration-[color-mix(in_oklab,var(--action-ink)_45%,transparent)] underline-offset-2 fine:hover:decoration-action-ink">
              {inline(n.c)}
            </a>
          );
        case "mention": {
          const name = mentions[n.id];
          const me = n.id === selfId;
          return (
            <span
              key={i}
              className={cn(
                "rounded-[4px] px-1 py-px font-medium",
                me ? "bg-warn-soft text-warn" : "bg-signal-soft text-signal-text",
              )}
            >
              @{name ?? "former colleague"}
            </span>
          );
        }
      }
    });

  return (
    <div className={cn("space-y-1.5 text-[0.9375rem] leading-[1.5] break-words text-ink", className)}>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "p":
            return <p key={i}>{inline(b.c)}</p>;
          case "quote":
            return (
              <blockquote key={i} className="border-l-2 border-line pl-3 text-ink-2">
                {inline(b.c)}
              </blockquote>
            );
          case "list":
            return (
              <ul key={i} className="list-disc space-y-0.5 pl-5 marker:text-ink-2">
                {b.items.map((it, j) => (
                  <li key={j}>{inline(it)}</li>
                ))}
              </ul>
            );
          case "pre":
            return (
              <pre key={i} className="overflow-x-auto rounded-md border border-line bg-raised px-3 py-2 font-mono text-[0.8125rem] leading-relaxed text-ink">
                {b.v}
              </pre>
            );
        }
      })}
    </div>
  );
}
