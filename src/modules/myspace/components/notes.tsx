"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AlarmClock, Check, CircleAlert, EyeOff, Eye, Link2, NotebookText, Pin, PinOff, Plus, Search, Tag, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState } from "@/components/shell/empty-state";
import { cn } from "@/lib/utils";
import { useShortcutHandler } from "@/platform/shortcuts/context";
import { fmtListDay } from "@/platform/time/display";
import { usePhone } from "@/modules/tasks/components/use-phone";
import { NOTE_COLORS, NOTE_COLOR_LABEL, type NoteColor } from "../constants";
import { docToText, type DocNode } from "../doc";
import type { NoteDetail, NoteItem } from "../service";
import { createNoteAction, deleteNoteAction, getNoteAction, restoreAction, setNoteHiddenAction, updateNoteAction } from "../actions";
import { PrivateLine, undoToast } from "./shared";
import { ReminderForm } from "./reminders";

const NoteEditor = dynamic(() => import("./note-editor"), {
  ssr: false,
  loading: () => (
    <div className="space-y-3 py-2" aria-hidden>
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-5 w-4/5" />
      <Skeleton className="h-5 w-3/5" />
    </div>
  ),
});

/** Note colour labels on the card: soft area tiles (meaning comes from the word in the picker). */
const CARD_BG: Record<NoteColor, string> = {
  none: "bg-surface",
  gold: "bg-a-gold-tile",
  green: "bg-a-green-tile",
  blue: "bg-a-blue-tile",
  pink: "bg-a-pink-tile",
  teal: "bg-a-teal-tile",
  red: "bg-a-red-tile",
};
/** The picker shows the card's own tint with the hue's dot, so the swatch looks like the result. */
const SWATCH_DOT: Record<NoteColor, string> = {
  none: "bg-line-strong",
  gold: "bg-a-gold",
  green: "bg-a-green",
  blue: "bg-a-blue",
  pink: "bg-a-pink",
  teal: "bg-a-teal",
  red: "bg-a-red",
};

function edited(iso: string, timeZone: string) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 1) return "Edited just now";
  if (mins < 60) return `Edited ${mins} min ago`;
  if (mins < 24 * 60) return `Edited ${Math.round(mins / 60)} h ago`;
  return `Edited ${fmtListDay(d, timeZone)}`;
}

/** Notes (ME-03): search, tags, pinned first, colour labels, hidden notes, and the editor sheet. */
export function NotesPanel({ notes, tags, q, tag, hidden, timeZone }: { notes: NoteItem[]; tags: string[]; q: string; tag: string | null; hidden: boolean; timeZone: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(q);
  const [openId, setOpenId] = useState<string | null>(params.get("note"));
  const [creating, startCreate] = useTransition();

  const newNote = () =>
    startCreate(async () => {
      const r = await createNoteAction({ title: "" });
      if (!r.ok) return void toast.error(r.error.message);
      setOpenId(r.data.id);
    });

  useShortcutHandler("myspace.search-notes", () => searchRef.current?.focus());
  useShortcutHandler("myspace.quick-add", () => newNote());

  const go = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      next.set("tab", "notes");
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  // Search as you type (debounced); the server does the full-text search.
  useEffect(() => {
    if (query === q) return;
    const t = setTimeout(() => go({ q: query.trim() || null }), 250);
    return () => clearTimeout(t);
  }, [query, q, go]);


  // "New note" from the command bar (?new=1) opens a fresh note once.
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!wantsNew) return;
    go({ new: null });
    newNote();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsNew]);

  const filtered = Boolean(q || tag);
  const pinned = notes.filter((n) => n.pinned);
  const rest = notes.filter((n) => !n.pinned);

  const card = (n: NoteItem) => (
    <li key={n.id} className="min-w-0">
      <button
        type="button"
        onClick={() => setOpenId(n.id)}
        className={cn(
          "kw-press flex h-full w-full flex-col gap-2 rounded-[var(--r-card)] border border-line p-4 text-left shadow-1 outline-none fine:hover:shadow-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
          CARD_BG[n.color],
        )}
      >
        <span className="flex items-start gap-2">
          <span className={cn("min-w-0 flex-1 text-body font-semibold text-ink", !n.title && "font-normal text-ink-2")}>{n.title || "Untitled note"}</span>
          {n.pinned && <Pin aria-label="Pinned" className="mt-0.5 size-4 shrink-0 text-ink-2" />}
        </span>
        {n.excerpt && <span className="line-clamp-5 text-cell whitespace-pre-line text-ink-2">{n.excerpt}</span>}
        <span className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-meta text-ink-2">
          <span>{edited(n.updatedAt, timeZone)}</span>
          {n.reminder && (
            <span className="inline-flex items-center gap-1">
              <AlarmClock aria-hidden className="size-3.5" />
              {n.reminder.when}
            </span>
          )}
          {n.sourceUrl && <Link2 aria-label="Saved from a web page" className="size-3.5" />}
          {n.tags.map((t) => (
            <span key={t} className="inline-flex items-center gap-0.5 rounded-full bg-surface/70 px-2 py-0.5 text-meta text-ink">
              #{t}
            </span>
          ))}
        </span>
      </button>
    </li>
  );

  return (
    <div className="flex flex-col gap-5">
      <PrivateLine>Only you can see your notes. They are never used by AI, search or reports.</PrivateLine>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" />
          <label htmlFor="note-search" className="sr-only">
            Search your notes
          </label>
          <Input ref={searchRef} id="note-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your notes" className="pl-9" />
        </div>
        <Button variant="primary" onClick={newNote} aria-disabled={creating || undefined}>
          {creating ? <Spinner /> : <Plus aria-hidden />}
          New note
        </Button>
      </div>

      {(tags.length > 0 || hidden) && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show notes">
          {tags.map((t) => (
            <Button key={t} size="sm" variant={tag === t ? "tonal" : "outline"} aria-pressed={tag === t} onClick={() => go({ tag: tag === t ? null : t })}>
              <Tag aria-hidden /> {t}
            </Button>
          ))}
          <Button size="sm" variant={hidden ? "tonal" : "ghost"} aria-pressed={hidden} onClick={() => go({ hidden: hidden ? null : "1" })}>
            <EyeOff aria-hidden /> Hidden notes
          </Button>
          {filtered && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQuery("");
                go({ q: null, tag: null });
              }}
            >
              <X aria-hidden /> Clear filters
            </Button>
          )}
        </div>
      )}
      {tags.length === 0 && !hidden && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => go({ hidden: "1" })}>
            <EyeOff aria-hidden /> Hidden notes
          </Button>
        </div>
      )}

      {notes.length === 0 ? (
        filtered ? (
          <EmptyState
            compact
            icon={Search}
            hue="teal"
            title="No note matches."
            description={q ? `Nothing has the words “${q}”${tag ? ` with the tag ${tag}` : ""}.` : `No note has the tag ${tag}.`}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("");
                  go({ q: null, tag: null });
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : hidden ? (
          <EmptyState compact icon={EyeOff} hue="slate" title="No hidden notes." description="Notes you hide leave the main list but stay searchable here." />
        ) : (
          <EmptyState compact icon={NotebookText} hue="teal" title="No notes yet." description="Jot down ideas, call notes or checklists. They save as you type." />
        )
      ) : (
        <div className="flex flex-col gap-5">
          {pinned.length > 0 && (
            <section aria-labelledby="notes-pinned" className="space-y-2.5">
              <h2 id="notes-pinned" className="text-label text-ink-2">
                Pinned
              </h2>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{pinned.map(card)}</ul>
            </section>
          )}
          {rest.length > 0 && (
            <section aria-labelledby="notes-all" className="space-y-2.5">
              {pinned.length > 0 && (
                <h2 id="notes-all" className="text-label text-ink-2">
                  Others
                </h2>
              )}
              <ul aria-labelledby={pinned.length > 0 ? "notes-all" : undefined} aria-label={pinned.length > 0 ? undefined : "Notes"} className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {rest.map(card)}
              </ul>
            </section>
          )}
        </div>
      )}

      {openId && (
        <NoteSheet
          key={openId}
          id={openId}
          timeZone={timeZone}
          onClose={() => {
            setOpenId(null);
            if (params.get("note")) go({ note: null });
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

type SaveState = "idle" | "saving" | "saved" | "error" | "conflict";

/** One note: title, editor, colour, tags, pin, reminder; saves as you type. */
function NoteSheet({ id, timeZone, onClose }: { id: string; timeZone: string; onClose: () => void }) {
  const router = useRouter();
  const phone = usePhone();
  const uid = useId();
  const [note, setNote] = useState<NoteDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [save, setSave] = useState<SaveState>("idle");
  const [tagText, setTagText] = useState("");
  const [remind, setRemind] = useState(false);
  const pendingPatch = useRef<{ title?: string; body?: DocNode }>({});
  const version = useRef(1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const bodyText = useRef("");
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void getNoteAction({ id }).then((r) => {
      if (cancelled) return;
      if (!r.ok) return setLoadError(r.error.message);
      setNote(r.data);
      setTitle(r.data.title);
      bodyText.current = docToText(r.data.body);
      version.current = r.data.version;
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!note || !dirty.current) return true;
    const patch = pendingPatch.current;
    pendingPatch.current = {};
    dirty.current = false;
    setSave("saving");
    const r = await updateNoteAction({ id: note.id, version: version.current, ...patch, body: patch.body as Record<string, unknown> | undefined });
    if (!r.ok) {
      setSave(r.error.code === "CONFLICT" ? "conflict" : "error");
      pendingPatch.current = { ...patch, ...pendingPatch.current };
      dirty.current = true;
      return false;
    }
    version.current = r.data.version;
    setSave("saved");
    return true;
  }, [note]);

  const queue = (patch: { title?: string; body?: DocNode }) => {
    pendingPatch.current = { ...pendingPatch.current, ...patch };
    dirty.current = true;
    setSave("idle");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 800);
  };

  const patchNow = async (patch: { color?: NoteColor; tags?: string[]; pinned?: boolean }) => {
    if (!note) return;
    await flush();
    setNote({ ...note, ...patch });
    setSave("saving");
    const r = await updateNoteAction({ id: note.id, version: version.current, ...patch });
    if (!r.ok) {
      setSave(r.error.code === "CONFLICT" ? "conflict" : "error");
      return;
    }
    version.current = r.data.version;
    setSave("saved");
  };

  // A new (empty) note puts the cursor in Title as soon as it has loaded, so typing goes into the note.
  const loadedId = note?.id ?? null;
  const loadedEmpty = Boolean(note && !note.title);
  useEffect(() => {
    if (!loadedId || !loadedEmpty) return;
    const raf = requestAnimationFrame(() => titleRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [loadedId, loadedEmpty]);

  const close = async () => {
    await flush();
    // A note left empty is not kept (nothing to undo).
    if (note && !title.trim() && !bodyText.current.trim() && !note.tags.length) await deleteNoteAction({ id: note.id });
    onClose();
  };

  const addTag = () => {
    const t = tagText.trim().replace(/^#/, "").toLowerCase().slice(0, 30);
    if (!note || !t || note.tags.includes(t) || note.tags.length >= 10) return setTagText("");
    setTagText("");
    void patchNow({ tags: [...note.tags, t] });
  };

  const hide = async () => {
    if (!note) return;
    await flush();
    const r = await setNoteHiddenAction({ id: note.id, hidden: !note.hidden });
    if (!r.ok) return void toast.error(r.error.message);
    if (!note.hidden) undoToast("Note hidden", () => setNoteHiddenAction({ id: note.id, hidden: false }), () => router.refresh());
    else toast.success("Note shown again");
    onClose();
  };

  const remove = async () => {
    if (!note) return;
    if (timer.current) clearTimeout(timer.current);
    const r = await deleteNoteAction({ id: note.id });
    if (!r.ok) return void toast.error(r.error.message);
    undoToast("Note deleted", () => restoreAction({ kind: "note", id: note.id }), () => router.refresh());
    onClose();
  };

  const status: Record<SaveState, React.ReactNode> = {
    idle: null,
    saving: (
      <span className="inline-flex items-center gap-1.5">
        <Spinner className="size-3.5" /> Saving…
      </span>
    ),
    saved: (
      <span className="inline-flex items-center gap-1.5">
        <Check aria-hidden className="size-3.5 text-ok" /> Saved
      </span>
    ),
    error: (
      <span className="inline-flex items-center gap-1.5 text-bad-ink">
        <CircleAlert aria-hidden className="size-3.5" /> Couldn’t save.{" "}
        <button type="button" className="font-semibold underline" onClick={() => void flush()}>
          Try again
        </button>
      </span>
    ),
    conflict: (
      <span className="inline-flex items-center gap-1.5 text-bad-ink">
        <CircleAlert aria-hidden className="size-3.5" /> Changed in another window. Copy your words, then reopen the note.
      </span>
    ),
  };

  return (
    <Sheet open={Boolean(id)} onOpenChange={(o) => !o && void close()}>
      <SheetContent side={phone ? "bottom" : "right"} className="gap-0 sm:max-w-[44rem]" aria-describedby={`${uid}-desc`}>
        <SheetHeader className="border-b border-line pb-3">
          <SheetTitle className="sr-only">Note</SheetTitle>
          <SheetDescription id={`${uid}-desc`} className="text-cell">
            Only you can see this note. It saves as you type.
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {loadError ? (
            <p role="alert" className="flex items-center gap-2 text-body text-bad-ink">
              <CircleAlert aria-hidden className="size-4" />
              {loadError}
            </p>
          ) : !note ? (
            <div className="space-y-3" aria-hidden>
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <label htmlFor={`${uid}-title`} className="sr-only">
                Title
              </label>
              <input
                ref={titleRef}
                id={`${uid}-title`}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  queue({ title: e.target.value });
                }}
                placeholder="Title"
                maxLength={200}
                className="w-full bg-transparent text-section text-ink outline-none placeholder:text-ink-3"
              />
              <span id={`${uid}-body`} className="sr-only">
                Note text
              </span>
              <NoteEditor initial={note.body} labelledBy={`${uid}-body`} onChange={(body) => {
                  bodyText.current = docToText(body);
                  queue({ body });
                }} />

              {note.sourceUrl && (
                <a href={note.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 text-ui font-semibold text-action-ink fine:hover:underline">
                  <Link2 aria-hidden className="size-4 shrink-0" />
                  <span className="truncate">{note.sourceUrl.replace(/^https?:\/\/(www\.)?/, "")}</span>
                </a>
              )}

              <div className="grid gap-4 border-t border-line pt-4">
                <fieldset>
                  <legend className="mb-2 text-ui font-semibold text-ink">Colour</legend>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
                    {NOTE_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={note.color === c}
                        aria-label={NOTE_COLOR_LABEL[c]}
                        title={NOTE_COLOR_LABEL[c]}
                        onClick={() => void patchNow({ color: c })}
                        className={cn(
                          "grid size-9 place-items-center rounded-full border border-line-strong outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus coarse:size-11",
                          CARD_BG[c],
                          note.color === c && "ring-2 ring-ink ring-offset-2 ring-offset-overlay",
                        )}
                      >
                        {note.color === c ? <Check aria-hidden className="size-4 text-ink" /> : <span aria-hidden className={cn("size-2.5 rounded-full", SWATCH_DOT[c])} />}
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <label htmlFor={`${uid}-tag`} className="mb-2 block text-ui font-semibold text-ink">
                    Tags
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {note.tags.map((t) => (
                      <span key={t} className="inline-flex items-center gap-1 rounded-full bg-raised py-1 pr-1 pl-2.5 text-meta font-semibold text-ink">
                        #{t}
                        <button type="button" aria-label={`Remove tag ${t}`} onClick={() => void patchNow({ tags: note.tags.filter((x) => x !== t) })} className="grid size-6 place-items-center rounded-full fine:hover:bg-surface">
                          <X aria-hidden className="size-3.5" />
                        </button>
                      </span>
                    ))}
                    <Input
                      id={`${uid}-tag`}
                      value={tagText}
                      onChange={(e) => setTagText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === ",") {
                          e.preventDefault();
                          addTag();
                        }
                      }}
                      onBlur={addTag}
                      placeholder="Add a tag"
                      className="h-9 w-36"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => void patchNow({ pinned: !note.pinned })} aria-pressed={note.pinned}>
                    {note.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                    {note.pinned ? "Unpin" : "Pin to the top"}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => void hide()}>
                    {note.hidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
                    {note.hidden ? "Show again" : "Hide from the list"}
                  </Button>
                </div>

                <div className="space-y-2">
                  <h3 className="text-ui font-semibold text-ink">Reminder</h3>
                  {note.reminder ? (
                    <p className="flex items-center gap-2 text-body text-ink">
                      <AlarmClock aria-hidden className="size-4 text-a-teal" />
                      {note.reminder.when}
                    </p>
                  ) : remind ? (
                    <ReminderForm
                      timeZone={timeZone}
                      initialTitle={title || "Look at this note"}
                      noteId={note.id}
                      compact
                      onDone={() => {
                        setRemind(false);
                        void getNoteAction({ id: note.id }).then((r) => r.ok && setNote((n) => (n ? { ...n, reminder: r.data.reminder } : n)));
                      }}
                    />
                  ) : (
                    <Button type="button" variant="outline" size="sm" onClick={() => setRemind(true)}>
                      <AlarmClock aria-hidden /> Remind me about this note
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        <SheetFooter className="flex-row flex-wrap items-center gap-2">
          <p className="mr-auto min-w-0 text-cell text-ink-2" aria-live="polite">
            {status[save]}
          </p>
          {note && (
            <Button type="button" variant="danger" size="sm" onClick={() => void remove()}>
              <Trash2 aria-hidden /> Delete
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => void close()}>
            Done
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
