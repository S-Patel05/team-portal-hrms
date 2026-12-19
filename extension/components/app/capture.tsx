import { useEffect, useId, useRef, useState } from "react";
import { browser } from "wxt/browser";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookmarkPlus, Globe, MousePointerClick } from "lucide-react";
import { api } from "@/lib/api";
import { CAPTURE_MENU_TITLE, draftFromTab, isCapturableUrl } from "@/lib/capture";
import { fieldError, messageOf } from "@/lib/errors";
import { addDays, formatDay } from "@/lib/format";
import { captureDraftItem, type CaptureDraft } from "@/lib/storage";
import { afterChange, K } from "../data";
import { useStorageItem } from "../hooks";
import { Button } from "../ui/button";
import { ErrorLine } from "../ui/display";
import { Field, Input, Select, Textarea } from "../ui/field";
import { useToast } from "../ui/toast";
import { dueDateFor, PRIORITIES, type DueChoice, type Priority } from "./tasks";

/** A draft older than this (from a right-click long ago) is not reopened. */
const DRAFT_TTL_MS = 30 * 60_000;

async function shortcutFor(command: string): Promise<string | null> {
  try {
    const all = await browser.commands.getAll();
    return all.find((c) => c.name === command)?.shortcut || null;
  } catch {
    return null;
  }
}

/**
 * Save the current page as an action item (EXT-04): from the right-click menu, Alt+Shift+S, or
 * this button. Always a prefilled draft the person reviews (title, due date, priority), never a
 * silent save.
 */
export function CaptureSection({ today, canTasks = true, canMySpace = false }: { today: string; canTasks?: boolean; canMySpace?: boolean }) {
  const stored = useStorageItem(captureDraftItem);
  const [local, setLocal] = useState<CaptureDraft | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const draft = local ?? stored.value;

  // A draft left from a right-click long ago is dropped rather than reopened.
  useEffect(() => {
    if (stored.value && Date.now() - stored.value.at > DRAFT_TTL_MS) void captureDraftItem.removeValue();
  }, [stored.value]);

  const fromActiveTab = async () => {
    setHint(null);
    let tab: { url?: string; title?: string } | undefined;
    try {
      [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    } catch {
      tab = undefined;
    }
    if (tab?.url && isCapturableUrl(tab.url)) {
      setLocal(draftFromTab(tab, "panel"));
      return;
    }
    const key = await shortcutFor("capture-page");
    setHint(
      tab?.url
        ? "Only web pages (http or https) can be saved."
        : `The portal can’t see this page from here. Right-click the page and choose “${CAPTURE_MENU_TITLE}”${key ? `, or press ${key}` : ""}.`,
    );
  };

  const close = () => {
    setLocal(null);
    setHint(null);
    void captureDraftItem.removeValue();
  };

  if (draft) return <CaptureForm key={draft.at} draft={draft} today={today} onClose={close} canTasks={canTasks} canMySpace={canMySpace} />;

  return (
    <div>
      <Button variant="outline" size="lg" className="w-full justify-start" onClick={() => void fromActiveTab()}>
        <BookmarkPlus aria-hidden />
        {canTasks ? "Save this page as a task" : "Save this page to My space"}
      </Button>
      {hint && (
        <p role="status" className="kw-enter mt-2 flex items-start gap-2 text-cell text-muted-foreground">
          <MousePointerClick aria-hidden className="mt-0.5 size-4 shrink-0" />
          {hint}
        </p>
      )}
    </div>
  );
}

type SaveAs = "action" | "todo" | "note";

function CaptureForm({ draft, today, onClose, canTasks, canMySpace }: { draft: CaptureDraft; today: string; onClose: () => void; canTasks: boolean; canMySpace: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const headId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState(draft.title);
  const [selection, setSelection] = useState(draft.selection ?? "");
  const [due, setDue] = useState<DueChoice>("today");
  const [picked, setPicked] = useState(addDays(today, 2));
  const [priority, setPriority] = useState<Priority>("medium");
  const [saveAs, setSaveAs] = useState<SaveAs>(canTasks ? "action" : "todo");
  const priv = saveAs !== "action";

  useEffect(() => {
    formRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    titleRef.current?.focus();
    titleRef.current?.select();
  }, []);

  const save = useMutation({
    mutationFn: async () => {
      if (saveAs === "action") {
        const res = await api("taskCapture", {
          body: { url: draft.url!, title: title.trim(), selection: selection.trim() || null, dueDate: dueDateFor(due, today, picked), priority },
        });
        return res.message;
      }
      // A private to-do or note in My space: only this person ever sees it.
      const dueDate = saveAs === "todo" ? dueDateFor(due, today, picked) : null;
      const res = await api("myspaceCapture", {
        body: { kind: saveAs, text: title.trim(), url: draft.url!, selection: selection.trim() || null, ignoreTime: true, when: dueDate ? { date: dueDate, time: null, repeat: "none" } : null },
      });
      return res.message;
    },
    onSuccess: (message) => {
      toast({ message });
      afterChange(qc, K.tasks, K.myspace);
      onClose();
    },
  });

  if (!draft.url) {
    return (
      <div className="rounded-lg border border-border bg-card p-3">
        <p className="text-cell text-foreground">This page can’t be saved. Only web pages (http or https) can become tasks.</p>
        <Button variant="link" className="mt-1" onClick={onClose}>
          OK
        </Button>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      aria-labelledby={headId}
      className="kw-enter grid gap-3 rounded-lg border border-primary/40 bg-card p-3 shadow-slab"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) save.mutate();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div>
        <h3 id={headId} className="text-ui font-semibold text-foreground">
          {saveAs === "action" ? "Save this page as a task" : saveAs === "todo" ? "Save this page as a private to-do" : "Save this page as a private note"}
        </h3>
        <p className="mt-1 flex items-center gap-1.5 text-2xs text-muted-foreground">
          <Globe aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate" title={draft.url}>
            {draft.url.replace(/^https?:\/\/(www\.)?/, "")}
          </span>
        </p>
      </div>
      {canMySpace && (
        <Field label="Save as" hint={priv ? "Only you can see it, in My space." : "Your team can see tasks."}>
          {({ id, describedBy }) => (
            <Select id={id} aria-describedby={describedBy} value={saveAs} onChange={(e) => setSaveAs(e.target.value as SaveAs)}>
              {canTasks && <option value="action">Task</option>}
              <option value="todo">Private to-do (My space)</option>
              <option value="note">Private note (My space)</option>
            </Select>
          )}
        </Field>
      )}
      <Field label="Title" error={fieldError(save.error, "title") ?? fieldError(save.error, "text")}>
        {({ id, describedBy, invalid }) => (
          <Input ref={titleRef} id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        )}
      </Field>
      {draft.selection !== null && (
        <Field label="Selected text" hint="Saved in the item’s notes.">
          {({ id, describedBy }) => <Textarea id={id} aria-describedby={describedBy} rows={3} value={selection} maxLength={2000} onChange={(e) => setSelection(e.target.value)} />}
        </Field>
      )}
      <div className={saveAs === "note" ? "hidden" : "grid grid-cols-2 gap-2"}>
        <Field label="Due">
          {({ id }) => (
            <Select id={id} value={due} onChange={(e) => setDue(e.target.value as DueChoice)}>
              <option value="today">Today</option>
              <option value="tomorrow">Tomorrow</option>
              <option value="pick">Pick a date</option>
              <option value="none">No due date</option>
            </Select>
          )}
        </Field>
        <Field label="Priority" className={priv ? "hidden" : undefined}>
          {({ id }) => (
            <Select id={id} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {due === "pick" && saveAs !== "note" && (
        <Field label="Date" hint={picked ? formatDay(picked) : undefined}>
          {({ id, describedBy }) => <Input id={id} type="date" aria-describedby={describedBy} value={picked} min={today} onChange={(e) => setPicked(e.target.value)} />}
        </Field>
      )}
      {save.error && !fieldError(save.error, "title") && <ErrorLine message={messageOf(save.error)} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" className="flex-1" busy={save.isPending} disabled={!title.trim()}>
          {saveAs === "action" ? "Save item" : saveAs === "todo" ? "Save to-do" : "Save note"}
        </Button>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
