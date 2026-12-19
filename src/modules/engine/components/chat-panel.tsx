"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shell/empty-state";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { UserAvatar } from "@/components/shell/user-avatar";
import { DateTimeText } from "@/components/shell/date-time-text";
import { useActionRunner } from "@/modules/clients/components/form-bits";
import { cn } from "@/lib/utils";
import { sendChatAction, stopChatAction } from "../actions";

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant" | "notice";
  content: string;
  status: "complete" | "streaming" | "failed" | "stopped";
  authorName: string | null;
  authorPhotoFileId: string | null;
  model: string | null;
  provider: string | null;
  runId: string | null;
  createdAt: string;
}

/** Starter questions on an empty conversation; a tap puts the words in the box, it never sends. */
const SUGGESTIONS = ["What do they need to keep?", "What should we ask next?", "Which systems do they use today?"];

/** Follow a run's SSE stream and accumulate its text deltas (resumes via Last-Event-ID). */
function useRunText(runId: string | null, onEnd: () => void) {
  const [live, setLive] = useState<{ runId: string | null; text: string; note: string | null }>({ runId: null, text: "", note: null });
  const endRef = useRef(onEnd);
  useEffect(() => {
    endRef.current = onEnd;
  });
  useEffect(() => {
    if (!runId) return;
    const es = new EventSource(`/api/engine/runs/${runId}/events`);
    const update = (fn: (prev: { text: string; note: string | null }) => { text: string; note: string | null }) =>
      setLive((p) => ({ runId, ...fn(p.runId === runId ? p : { text: "", note: null }) }));
    es.addEventListener("run", (e) => {
      try {
        const ev = JSON.parse((e as MessageEvent).data) as { type: string; payload: { text?: string; note?: string; message?: string; reset?: boolean } };
        // reset: the engine started the answer over on another AI credential.
        if (ev.type === "delta" && ev.payload.reset) update((p) => ({ ...p, text: "" }));
        else if (ev.type === "delta" && ev.payload.text) update((p) => ({ ...p, text: p.text + ev.payload.text }));
        else if (ev.type === "step.progress" && ev.payload.note) update((p) => ({ ...p, note: ev.payload.note ?? null }));
        else if (ev.type === "step.retrying") update((p) => ({ ...p, note: ev.payload.message ?? "Trying again…" }));
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("end", () => {
      es.close();
      endRef.current();
    });
    return () => es.close();
  }, [runId]);
  return live.runId === runId ? { text: live.text, note: live.note } : { text: "", note: null };
}

/** One message on a hairline (DIRECTION.md §11.9): no bubble; the engine is marked by the mark's node piece in Ink. */
function Message({ m, timeZone, liveText, liveNote }: { m: ChatMessageItem; timeZone: string; liveText?: string; liveNote?: string | null }) {
  const isUser = m.role === "user";
  const streaming = m.status === "streaming";
  const body = streaming ? liveText : m.content;
  const status = streaming ? (liveNote ? `AI is ${liveNote.replace(/^./, (c) => c.toLowerCase())}` : body ? "AI is answering" : "AI is reading the project’s sources") : null;
  return (
    <li className={cn("relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 border-t border-line py-5 first:border-0", streaming && "pb-6")}>
      {isUser ? (
        <UserAvatar name={m.authorName ?? "Team member"} src={m.authorPhotoFileId ? `/api/files/${m.authorPhotoFileId}/avatar` : null} size="sm" />
      ) : (
        <UserAvatar name="AI" shape="ai" size="sm" />
      )}
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-cell text-ink-2">
          <span className="text-ui font-semibold text-ink">{isUser ? (m.authorName ?? "Team member") : "AI"}</span>
          {!isUser && (
            <>
              <span aria-hidden>·</span>
              <span>{m.provider === "fake" ? "practice mode" : (m.model ?? "AI model")}</span>
              {m.authorName && (
                <>
                  <span aria-hidden>·</span>
                  <span>asked by {m.authorName}</span>
                </>
              )}
            </>
          )}
          <span aria-hidden>·</span>
          <DateTimeText value={m.createdAt} timeZone={timeZone} format="relative" />
          {m.status === "stopped" && (
            <>
              <span aria-hidden>·</span>
              <span>stopped before it finished</span>
            </>
          )}
        </p>
        <div className={cn("mt-1.5 max-w-[68ch] text-body break-words whitespace-pre-wrap text-ink", m.status === "failed" && "text-bad-ink")}>
          {body ? body : status ? <span className="text-ink-2">{status}…</span> : null}
        </div>
        {streaming && (
          <p className="mt-2 flex items-center gap-2 text-cell text-ink-2" aria-live="polite">
            <Loader2 className="size-3.5 animate-spin text-ai-ink motion-reduce:animate-none" aria-hidden />
            {status}
          </p>
        )}
      </div>
      {streaming && <span className="kw-saving" aria-hidden />}
    </li>
  );
}

/**
 * Project chat with the engine (ENG-03): saved, attributed, streamed live. A thread of 15px
 * messages on hairlines; the composer lives in the sticky action bar with Send ⌘↵ as the one
 * node; streaming draws a 1px progress hairline under the reply, never a spinner.
 */
export function ChatPanel({ projectId, messages, timeZone, canChat, sourceCount }: { projectId: string; messages: ChatMessageItem[]; timeZone: string; canChat: boolean; sourceCount: number }) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const sender = useActionRunner();
  const stopper = useActionRunner();
  const endRef = useRef<HTMLDivElement>(null);
  const streaming = messages.find((m) => m.status === "streaming") ?? null;
  const { text, note } = useRunText(streaming?.runId ?? null, () => router.refresh());

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, text]);

  const send = async () => {
    const content = draft.trim();
    if (!content || sender.pending || streaming) return;
    const res = await sender.run(sendChatAction, { projectId, content });
    if (res) {
      setDraft("");
      router.refresh();
    }
  };

  const state = streaming
    ? note
      ? `AI is ${note.replace(/^./, (c) => c.toLowerCase())}`
      : "AI is answering from this project’s sources"
    : sourceCount > 0
      ? `AI answers only from ${sourceCount} ${sourceCount === 1 ? "source" : "sources"} on this project. Your question is saved with your name.`
      : "No sources are read yet. Add some before you ask.";

  return (
    <div className="flex min-h-[50dvh] flex-col">
      <div role="log" aria-label="Ask AI conversation" aria-busy={Boolean(streaming)} className="flex-1">
        {messages.length === 0 ? (
          <EmptyState
            icon={Sparkles}
            hue="indigo"
            title={sourceCount > 0 ? "Ask AI about this project." : "Nothing to answer from yet."}
            description={
              sourceCount > 0
                ? `AI answers from the ${sourceCount} ${sourceCount === 1 ? "source" : "sources"} on this project, and says when they don’t cover something.`
                : "Add sources first: call notes, documents or spreadsheets. AI answers only from what they say."
            }
            action={
              sourceCount > 0 && canChat ? (
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTIONS.map((q) => (
                    <Button
                      key={q}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDraft(q);
                        document.getElementById("chat-input")?.focus();
                      }}
                    >
                      <Sparkles data-icon="inline-start" className="text-ai-ink" />
                      {q}
                    </Button>
                  ))}
                </div>
              ) : undefined
            }
          />
        ) : (
          <ul className="mx-auto max-w-[72ch]">
            {messages.map((m) => (
              <Message key={m.id} m={m} timeZone={timeZone} liveText={m.id === streaming?.id ? text : undefined} liveNote={m.id === streaming?.id ? note : undefined} />
            ))}
          </ul>
        )}
        <div ref={endRef} />
      </div>
      {canChat ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <StickyActionBar state={state} className="flex-col flex-nowrap items-stretch gap-2 [&>div:first-child]:whitespace-normal [&>div:last-child]:w-full [&>div:last-child]:items-end">
            <label htmlFor="chat-input" className="sr-only">
              Ask AI a question
            </label>
            <Textarea
              id="chat-input"
              rows={2}
              value={draft}
              maxLength={8000}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={streaming ? "AI is answering…" : "Ask about goals, systems or gaps…"}
              className="max-h-40 min-h-[2.75rem] flex-1 resize-y"
              disabled={Boolean(streaming)}
            />
            {streaming ? (
              <Button
                type="button"
                variant="outline"
                aria-label="Stop the reply"
                disabled={stopper.pending}
                onClick={async () => {
                  await stopper.run(stopChatAction, { projectId });
                  router.refresh();
                }}
              >
                {stopper.pending ? <Spinner data-icon="inline-start" /> : <Square data-icon="inline-start" />}
                Stop
              </Button>
            ) : (
              <Button type="submit" variant="node" disabled={sender.pending || !draft.trim()}>
                {sender.pending && <Spinner data-icon="inline-start" />}
                Send
                <Kbd className="ml-1 hidden fine:inline-flex">↵</Kbd>
              </Button>
            )}
          </StickyActionBar>
        </form>
      ) : (
        <p className="mt-8 border-t border-line pt-4 text-body text-ink-2">You can read this conversation. Project members can ask AI questions.</p>
      )}
    </div>
  );
}
