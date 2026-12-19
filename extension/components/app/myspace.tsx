import { useEffect, useId, useRef, useState } from "react";
import { browser } from "wxt/browser";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, Check, Globe, ListChecks, Lock, NotebookText, Repeat, X } from "lucide-react";
import type { MyParseResponse, MyReminderView, MyTodoView } from "@kw/contract";
import { api } from "@/lib/api";
import { fieldError, messageOf } from "@/lib/errors";
import { isCapturableUrl } from "@/lib/capture";
import { portalUrl } from "@/lib/portal";
import { afterChange, K } from "../data";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Empty, ErrorLine, Group, Pill, SectionHead, Skeleton } from "../ui/display";
import { Field, Input, Select } from "../ui/field";
import { useToast } from "../ui/toast";

type Kind = "todo" | "reminder" | "note";
const KINDS: { value: Kind; label: string }[] = [
  { value: "todo", label: "To-do" },
  { value: "reminder", label: "Reminder" },
  { value: "note", label: "Note" },
];

/** Read the time in the words (on the server, the same reader as the portal), debounced. */
function useParse(text: string, enabled: boolean) {
  const [debounced, setDebounced] = useState(text);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  return useQuery({
    queryKey: ["myspace", "parse", debounced],
    queryFn: () => api("myspaceParse", { body: { text: debounced } }),
    enabled: enabled && debounced.length > 1,
    staleTime: 30_000,
  });
}

/**
 * My space in the extension (ME-01, ME-05): one line to add a private to-do, reminder or note (the
 * time it read is shown as a chip first), optionally with the page you are on; today's to-dos; and
 * reminders that went off, with "Remind me later" and Done. Only the connected person's own items.
 */
export function MySpaceTab({ origin }: { origin: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const uid = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>("todo");
  const [text, setText] = useState("");
  const [ignore, setIgnore] = useState(false);
  const [page, setPage] = useState<{ url: string; title: string } | null>(null);
  const [pageHint, setPageHint] = useState<string | null>(null);
  const parsed = useParse(text, kind !== "note" && !ignore);
  const when: MyParseResponse["when"] = kind !== "note" && !ignore && parsed.data && text.trim().length > 1 ? parsed.data.when : null;

  const data = useQuery({ queryKey: K.myspace, queryFn: () => api("myspaceGet") });

  const save = useMutation({
    mutationFn: () =>
      api("myspaceCapture", {
        body: {
          kind,
          text: text.trim(),
          when: when ? { date: when.date, time: kind === "reminder" || when.explicitTime ? when.time : null, repeat: when.repeat } : null,
          ignoreTime: ignore,
          url: page?.url ?? null,
        },
      }),
    onSuccess: (res) => {
      toast({ message: res.message });
      setText("");
      setIgnore(false);
      setPage(null);
      afterChange(qc, K.myspace);
      inputRef.current?.focus();
    },
  });

  const attachPage = async () => {
    setPageHint(null);
    let tab: { url?: string; title?: string } | undefined;
    try {
      [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    } catch {
      tab = undefined;
    }
    if (tab?.url && isCapturableUrl(tab.url)) {
      setPage({ url: tab.url, title: tab.title ?? tab.url });
      if (!text.trim()) setText(tab.title ?? "");
      inputRef.current?.focus();
    } else setPageHint("Only web pages (http or https) can be saved.");
  };

  const needsTime = kind === "reminder" && !when;
  const canSave = text.trim().length > 0 && !needsTime;

  return (
    <div className="grid gap-5">
      <p className="flex items-start gap-2 text-cell text-muted-foreground">
        <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
        Only you can see My space. Not your manager, not admins.
      </p>

      <form
        aria-label="Add to My space"
        className="grid gap-3 rounded-lg border border-border bg-card p-3 shadow-slab"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) save.mutate();
        }}
      >
        <div role="radiogroup" aria-label="Add as" className="grid grid-cols-3 gap-1 rounded-sm bg-muted p-1">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              role="radio"
              aria-checked={kind === k.value}
              onClick={() => setKind(k.value)}
              className={cn("h-9 rounded-xs text-ui font-medium", kind === k.value ? "bg-card text-foreground shadow-node" : "text-muted-foreground hover:text-foreground")}
            >
              {k.label}
            </button>
          ))}
        </div>
        <Field label={kind === "reminder" ? "Remind me to…" : kind === "note" ? "Note" : "To-do"} error={fieldError(save.error, "text")}>
          {({ id, describedBy, invalid }) => (
            <Input
              ref={inputRef}
              id={id}
              aria-describedby={[describedBy, `${uid}-chip`].filter(Boolean).join(" ")}
              aria-invalid={invalid || undefined}
              value={text}
              maxLength={2000}
              placeholder={kind === "reminder" ? "Call the bank tomorrow 3pm" : kind === "note" ? "Idea, link or anything to keep" : "Pay the bill on Friday"}
              onChange={(e) => {
                setText(e.target.value);
                if (!e.target.value) setIgnore(false);
              }}
            />
          )}
        </Field>
        <div id={`${uid}-chip`} aria-live="polite" className="flex flex-wrap items-center gap-2">
          {when && (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-primary/10 py-1 pr-1 pl-2.5 text-2xs font-semibold text-foreground">
              {when.repeat === "none" ? <AlarmClock aria-hidden className="size-3.5" /> : <Repeat aria-hidden className="size-3.5" />}
              <span className="truncate">{when.text}</span>
              <button type="button" onClick={() => setIgnore(true)} aria-label={`Not a time: keep “${when.matched}” in the words`} className="grid size-6 place-items-center rounded-full hover:bg-muted">
                <X aria-hidden className="size-3.5" />
              </button>
            </span>
          )}
          {needsTime && text.trim().length > 2 && <span className="text-2xs text-muted-foreground">Add when, like “tomorrow 3pm” or “in 2 hours”.</span>}
          {page && (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted py-1 pr-1 pl-2.5 text-2xs font-medium text-foreground">
              <Globe aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{page.url.replace(/^https?:\/\/(www\.)?/, "")}</span>
              <button type="button" onClick={() => setPage(null)} aria-label="Don’t save the page link" className="grid size-6 place-items-center rounded-full hover:bg-card">
                <X aria-hidden className="size-3.5" />
              </button>
            </span>
          )}
        </div>
        {pageHint && <p className="text-2xs text-muted-foreground">{pageHint}</p>}
        {save.error && !fieldError(save.error, "text") && <ErrorLine message={messageOf(save.error)} />}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" className="flex-1" busy={save.isPending} disabled={!canSave}>
            {kind === "reminder" ? "Set reminder" : kind === "note" ? "Save note" : "Add to-do"}
          </Button>
          {!page && (
            <Button variant="outline" onClick={() => void attachPage()}>
              <Globe aria-hidden />
              Add this page
            </Button>
          )}
        </div>
      </form>

      {data.isPending ? (
        <Group>
          {[0, 1].map((i) => (
            <div key={i} className="border-b border-border px-3 py-3 last:border-0">
              <Skeleton className="h-4 w-4/5" />
            </div>
          ))}
        </Group>
      ) : data.isError ? (
        <ErrorLine message={`Couldn’t load My space. ${messageOf(data.error)}`} onRetry={() => void data.refetch()} />
      ) : (
        <>
          {data.data.wentOff.length > 0 && <WentOff items={data.data.wentOff} />}
          <TodayTodos items={data.data.today} origin={origin} />
          <Upcoming items={data.data.reminders} origin={origin} />
        </>
      )}
    </div>
  );
}

function WentOff({ items }: { items: MyReminderView[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const headId = useId();
  const later = useMutation({
    mutationFn: (v: { id: string; choice: "10m" | "1h" | "tomorrow" }) => api("myspaceReminderLater", { id: v.id, body: { choice: v.choice } }),
    onSuccess: (res) => {
      toast({ message: res.message });
      afterChange(qc, K.myspace, ["notifications"]);
    },
    onError: (err) => toast({ message: messageOf(err), tone: "error" }),
  });
  const done = useMutation({
    mutationFn: (id: string) => api("myspaceReminderDone", { id }),
    onSuccess: (res) => {
      toast({ message: res.message });
      afterChange(qc, K.myspace, ["notifications"]);
    },
    onError: (err) => toast({ message: messageOf(err), tone: "error" }),
  });
  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="Reminders that went off" count={items.length} />
      <Group as="ul" className="mt-2">
        {items.map((r) => (
          <li key={r.id} className="grid gap-2 border-b border-border px-3 py-3 last:border-0">
            <div>
              <p className="text-body font-medium text-foreground">{r.title}</p>
              <p className="text-2xs text-muted-foreground">Went off {r.whenText.charAt(0).toLowerCase() + r.whenText.slice(1)}</p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor={`later-${r.id}`} className="sr-only">
                Remind me later
              </label>
              <Select
                id={`later-${r.id}`}
                value=""
                onChange={(e) => {
                  const v = e.target.value as "10m" | "1h" | "tomorrow" | "";
                  if (v) later.mutate({ id: r.id, choice: v });
                }}
                className="h-9 flex-1"
              >
                <option value="">Remind me later…</option>
                <option value="10m">In 10 minutes</option>
                <option value="1h">In 1 hour</option>
                <option value="tomorrow">Tomorrow at 9:00 AM</option>
              </Select>
              <Button variant="outline" size="sm" onClick={() => done.mutate(r.id)} busy={done.isPending && done.variables === r.id}>
                <Check aria-hidden /> Done
              </Button>
            </div>
          </li>
        ))}
      </Group>
    </section>
  );
}

function TodayTodos({ items, origin }: { items: MyTodoView[]; origin: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const headId = useId();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const mark = (id: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const reopen = useMutation({
    mutationFn: (t: MyTodoView) => api("myspaceTodoReopen", { id: t.id }),
    onSuccess: (res, t) => {
      mark(t.id, false);
      toast({ message: res.message });
      afterChange(qc, K.myspace);
    },
  });
  const complete = useMutation({
    mutationFn: (t: MyTodoView) => api("myspaceTodoDone", { id: t.id }),
    onMutate: (t) => mark(t.id, true),
    onSuccess: (res, t) => {
      toast({ message: res.message, action: { label: "Undo", onClick: () => reopen.mutate(t) } });
      setTimeout(() => afterChange(qc, K.myspace), 1200);
    },
    onError: (err, t) => {
      mark(t.id, false);
      toast({ message: messageOf(err), tone: "error" });
    },
  });
  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="My to-dos for today" count={items.length} />
      {items.length === 0 ? (
        <Group className="mt-2">
          <Empty icon={ListChecks} title="Nothing for today" body="Private to-dos due today or earlier show here." />
        </Group>
      ) : (
        <Group as="ul" className="mt-2" aria-labelledby={headId}>
          {items.map((t) => {
            const on = ticked.has(t.id);
            return (
              <li key={t.id} className="flex items-start gap-1 border-b border-border py-1 pr-3 pl-1 last:border-0">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={on ? `Mark “${t.title}” not done` : `Mark “${t.title}” done`}
                  onClick={() => (on ? reopen.mutate(t) : complete.mutate(t))}
                  className="group grid size-11 shrink-0 place-items-center rounded-sm"
                >
                  <span className={cn("grid size-5 place-items-center rounded-xs border-2", on ? "border-success bg-success text-card" : "border-input bg-card group-hover:border-foreground")}>
                    {on && <Check aria-hidden strokeWidth={3} className="size-3.5" />}
                  </span>
                </button>
                <div className="min-w-0 flex-1 py-1.5">
                  <a href={portalUrl(origin, t.href)} target="_blank" rel="noreferrer" className={cn("line-clamp-2 text-body text-foreground hover:underline", on && "text-muted-foreground line-through")}>
                    {t.title}
                  </a>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {t.dueText && <Pill tone={t.late ? "danger" : "neutral"}>{t.dueText}</Pill>}
                    {t.reminderText && (
                      <Pill tone="info" icon={AlarmClock}>
                        {t.reminderText}
                      </Pill>
                    )}
                    {t.stepsText && <span className="text-2xs text-muted-foreground">{t.stepsText}</span>}
                  </div>
                </div>
              </li>
            );
          })}
        </Group>
      )}
    </section>
  );
}

function Upcoming({ items, origin }: { items: MyReminderView[]; origin: string }) {
  const headId = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="Coming up" />
      <Group as="ul" className="mt-2">
        {items.slice(0, 5).map((r) => (
          <li key={r.id} className="flex items-start gap-2.5 border-b border-border px-3 py-2.5 last:border-0">
            {r.repeatText ? <Repeat aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <AlarmClock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
            <div className="min-w-0">
              <a href={portalUrl(origin, r.href)} target="_blank" rel="noreferrer" className="line-clamp-2 text-body text-foreground hover:underline">
                {r.title}
              </a>
              <p className="text-2xs text-muted-foreground">
                {r.whenText}
                {r.repeatText ? ` · ${r.repeatText}` : ""}
              </p>
            </div>
          </li>
        ))}
      </Group>
      <a href={portalUrl(origin, "/me?tab=notes")} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-ui font-semibold text-signal-text hover:underline">
        <NotebookText aria-hidden className="size-4" />
        Your notes in the portal
      </a>
    </section>
  );
}
