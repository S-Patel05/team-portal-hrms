"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { TaskSquare } from "@/components/shell/glyphs";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { createActionItem } from "../actions";
import { PRIORITY_LABELS } from "../shared";
import type { ActionItemPriority } from "../schema-constants";
import type { AssigneeInput } from "../validation";
import { cn } from "@/lib/utils";
import { useShortcutBindings, useShortcutHandler, useShortcutsOptional } from "@/platform/shortcuts/context";
import { ShortcutKeys } from "@/components/shell/shortcut-keys";
import { usePhone } from "./use-phone";
import { LinkPicker } from "./link-picker";

export interface AssignOptions {
  canAssign: boolean;
  employees: { id: string; name: string; designation: string }[];
  teams: { id: string; name: string }[];
}

export function encodeAssignee(a: AssigneeInput): string {
  return a.type === "self" ? "self" : a.type === "employee" ? `emp:${a.employeeId}` : `team:${a.teamId}`;
}
export function decodeAssignee(v: string): AssigneeInput {
  if (v.startsWith("emp:")) return { type: "employee", employeeId: v.slice(4) };
  if (v.startsWith("team:")) return { type: "team", teamId: v.slice(5) };
  return { type: "self" };
}

export function AssigneeSelect({
  id,
  value,
  onChange,
  options,
  selfId,
  invalid,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  options: AssignOptions;
  selfId: string;
  invalid?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid || undefined}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="self">Me · personal, only you see it</SelectItem>
        {options.employees.filter((e) => e.id !== selfId).length > 0 && (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>People</SelectLabel>
              {options.employees
                .filter((e) => e.id !== selfId)
                .map((e) => (
                  <SelectItem key={e.id} value={`emp:${e.id}`}>
                    {e.name}
                    <span className="text-ink-muted"> · {e.designation}</span>
                  </SelectItem>
                ))}
            </SelectGroup>
          </>
        )}
        {options.teams.length > 0 && (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>Teams · anyone on the team can take it</SelectLabel>
              {options.teams.map((t) => (
                <SelectItem key={t.id} value={`team:${t.id}`}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </>
        )}
      </SelectContent>
    </Select>
  );
}

export function PrioritySelect({ id, value, onChange }: { id?: string; value: ActionItemPriority; onChange: (v: ActionItemPriority) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as ActionItemPriority)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(["urgent", "high", "medium", "low"] as const).map((p) => (
          <SelectItem key={p} value={p}>
            {PRIORITY_LABELS[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Form error (DIRECTION.md §8): Bad word with a slash glyph under the field, `role="alert"`, input kept. */
export function FieldError({ id, messages }: { id: string; messages?: string[] }) {
  if (!messages?.length) return null;
  return (
    <p id={id} role="alert" className="inline-flex items-center gap-1.5 text-cell text-bad">
      <CircleAlert aria-hidden className="size-4 shrink-0" />
      {messages[0]}
    </p>
  );
}

/** Field label in UI type with "optional" / "required" as words, never an asterisk. */
function FieldLabel({ htmlFor, children, note }: { htmlFor: string; children: React.ReactNode; note?: string }) {
  return (
    <Label htmlFor={htmlFor} className="text-ui text-ink">
      {children}
      {note && <span className="font-normal text-ink-muted"> · {note}</span>}
    </Label>
  );
}

/**
 * "New action item" drawer (TASK-01/02): a 480px side panel on desktop and an 82dvh bottom
 * sheet on phones, opened from the node, the palette (?new=1), the phone bar's node or the
 * `n` shortcut. Personal by default; leads and managers can pick a person or team. ⌘↵ adds.
 */
export function NewItemSheet({ options, selfId, today, defaultAssignee = "self" }: { options: AssignOptions; selfId: string; today: string; defaultAssignee?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const phone = usePhone();
  const uid = useId();
  const open = params.get("new") === "1";
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<ActionItemPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [assignee, setAssignee] = useState(defaultAssignee);
  const [link, setLink] = useState("");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const setOpen = (o: boolean) => {
    const next = new URLSearchParams(params.toString());
    if (o) next.set("new", "1");
    else next.delete("new");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  useMobileNode({ label: "New task", icon: Plus, when: ["eod"], onSelect: () => setOpen(true) });

  // "Add an action item here" (registry id tasks.quick-add, N by default; people can change it).
  const shortcuts = useShortcutsOptional();
  useShortcutHandler("tasks.quick-add", () => setOpen(true));
  useEffect(() => {
    if (shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "n" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, shortcuts]);

  const reset = () => {
    setTitle("");
    setDescription("");
    setPriority("medium");
    setDueDate("");
    setAssignee(defaultAssignee);
    setLink("");
    setErrors({});
    setFailed(null);
  };

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!title.trim() || pending) return;
    startTransition(async () => {
      setFailed(null);
      const res = await createActionItem({
        title,
        description: description || undefined,
        priority,
        dueDate: dueDate || null,
        assignee: decodeAssignee(assignee),
        link: link || undefined,
      });
      if (!res.ok) {
        setErrors(res.error.fieldErrors ?? {});
        setFailed(res.error.message);
        formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
        return;
      }
      toast.success(assignee === "self" ? `Added · ${title.trim()}` : `Assigned · ${title.trim()}`, { description: assignee === "self" ? undefined : "They’ve been notified." });
      reset();
      setOpen(false);
      router.refresh();
    });
  };

  const personal = assignee === "self";

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side={phone ? "bottom" : "right"} className="gap-0">
        <SheetHeader className="border-b border-line pb-4">
          <SheetTitle>New task</SheetTitle>
          <SheetDescription>
            {options.canAssign ? "Keep it for yourself or hand it to a person or a team. They are notified at once." : "A to-do for you. Only you can see personal tasks."}
          </SheetDescription>
        </SheetHeader>
        <form
          ref={formRef}
          id={`${uid}-form`}
          onSubmit={submit}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          className="flex-1 space-y-5 overflow-y-auto px-5 py-5"
          noValidate
        >
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${uid}-title`} note="required">
              Title
            </FieldLabel>
            <Input
              id={`${uid}-title`}
              autoFocus={!phone}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Send Atlas the revised onboarding flow"
              maxLength={200}
              required
              aria-invalid={!!errors.title || undefined}
              aria-describedby={errors.title ? `${uid}-title-err` : undefined}
            />
            <FieldError id={`${uid}-title-err`} messages={errors.title} />
          </div>
          {options.canAssign && (
            <div className="space-y-1.5">
              <FieldLabel htmlFor={`${uid}-assignee`}>Assign to</FieldLabel>
              <AssigneeSelect id={`${uid}-assignee`} value={assignee} onChange={setAssignee} options={options} selfId={selfId} invalid={!!errors.assignee} />
              <FieldError id={`${uid}-assignee-err`} messages={errors.assignee} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <FieldLabel htmlFor={`${uid}-priority`}>Priority</FieldLabel>
              <PrioritySelect id={`${uid}-priority`} value={priority} onChange={setPriority} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor={`${uid}-due`} note="optional">
                Due
              </FieldLabel>
              <Input id={`${uid}-due`} type="date" min={today} value={dueDate} onChange={(e) => setDueDate(e.target.value)} aria-invalid={!!errors.dueDate || undefined} className="tabular" />
              <FieldError id={`${uid}-due-err`} messages={errors.dueDate} />
            </div>
          </div>
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${uid}-desc`} note="optional">
              Details
            </FieldLabel>
            <Textarea id={`${uid}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder="Context, what done looks like, who to ask" maxLength={5000} />
          </div>
          <div className="space-y-1.5">
            <p id={`${uid}-link-label`} className="text-ui font-semibold text-ink">
              Linked work <span className="font-normal text-ink-2">(optional)</span>
            </p>
            <LinkPicker value={link} onPick={(t) => setLink(t?.href ?? "")} labelId={`${uid}-link-label`} />
            <details className="group">
              <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-[8px] px-1 text-meta font-semibold text-action-ink outline-none focus-visible:outline-2 focus-visible:outline-focus coarse:min-h-11">
                Link a spec or one requirement instead
              </summary>
              <div className="mt-2 space-y-1.5">
                <FieldLabel htmlFor={`${uid}-link`}>Page address</FieldLabel>
                <Input id={`${uid}-link`} value={link} onChange={(e) => setLink(e.target.value)} placeholder="/projects/…/specs/…?req=REQ-ORD-014" aria-invalid={!!errors.link || undefined} aria-describedby={`${uid}-link-hint`} />
                <p id={`${uid}-link-hint`} className="text-meta text-ink-2">
                  Open the spec, copy the address from the browser, and paste it here.
                </p>
              </div>
            </details>
            <FieldError id={`${uid}-link-err`} messages={errors.link} />
          </div>
        </form>
        <SheetFooter className="flex-row items-center justify-between gap-3">
          <p className="min-w-0 flex-1 truncate text-cell text-ink-muted" aria-live="polite">
            {failed ? <span className="text-bad">{failed}</span> : personal ? "Goes to your list only." : "They see it as soon as you add it."}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} aria-disabled={pending || undefined}>
              Cancel
            </Button>
            <Button type="submit" form={`${uid}-form`} variant="node" aria-disabled={pending || !title.trim() || undefined} onClick={(e) => { if (pending || !title.trim()) e.preventDefault(); }}>
              {pending ? <Spinner /> : null}
              {personal ? "Add task" : "Assign task"}
              <Kbd className="ml-1 hidden fine:inline-flex">⌘↵</Kbd>
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** The page's node: opens the drawer. The `N` keycap shows on fine pointers only. */
export function NewItemButton({ label = "New task", node = true }: { label?: string; node?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const open = params.get("new") === "1";
  // The person's own key for "Add an action item here" (N unless they changed or removed it).
  const shortcuts = useShortcutsOptional();
  const keys = useShortcutBindings("tasks.quick-add", { forHints: true });
  return (
    <Button
      variant={node ? "node" : "outline"}
      className={cn(open && node && "hidden")}
      aria-hidden={open && node ? true : undefined}
      tabIndex={open && node ? -1 : undefined}
      onClick={() => {
        const next = new URLSearchParams(params.toString());
        next.set("new", "1");
        router.replace(`${pathname}?${next.toString()}`, { scroll: false });
      }}
    >
      {label}
      {shortcuts ? (
        keys.length > 0 && <ShortcutKeys bindings={keys} max={1} className="ml-1 hidden text-current fine:inline-flex" />
      ) : (
        <Kbd className="ml-1 hidden fine:inline-flex">N</Kbd>
      )}
    </Button>
  );
}

/** One-line capture for personal items: an empty square on an outline row; type, Enter. */
export function QuickAdd() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const t = title.trim();
        if (!t || pending) return;
        startTransition(async () => {
          setFailed(null);
          const res = await createActionItem({ title: t, assignee: { type: "self" } });
          if (!res.ok) {
            setFailed(res.error.message);
            return;
          }
          setTitle("");
          ref.current?.focus();
          router.refresh();
        });
      }}
      className="slab slab--flush relative flex min-h-11 items-center gap-3 px-4 transition-[border-color] duration-(--dur-ui) ease-out focus-within:border-ink md:px-5"
    >
      <TaskSquare state="todo" />
      <label htmlFor="quick-add" className="sr-only">
        Add a personal task
      </label>
      <input
        ref={ref}
        id="quick-add"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={200}
        placeholder="Add a personal task and press Enter"
        className="h-10 min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-muted coarse:text-base"
        aria-disabled={pending || undefined}
        aria-describedby={failed ? "quick-add-err" : undefined}
        aria-invalid={failed ? true : undefined}
      />
      {failed && (
        <p id="quick-add-err" role="alert" className="inline-flex items-center gap-1.5 text-cell text-bad">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          {failed}
        </p>
      )}
      {pending && <span className="kw-saving" aria-hidden />}
    </form>
  );
}
