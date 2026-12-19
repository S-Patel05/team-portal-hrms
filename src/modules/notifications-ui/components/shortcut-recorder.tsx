"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ShortcutKeys } from "@/components/shell/shortcut-keys";
import { cn } from "@/lib/utils";
import { bindingsClashAnywhere, checkBinding, type CheckAction } from "@/platform/shortcuts/conflicts";
import { bindingToString, eventToPress, formatBinding, spokenBinding, type Binding, type Press } from "@/platform/shortcuts/keys";
import { useShortcuts } from "@/platform/shortcuts/context";
import type { ShortcutAction } from "@/platform/shortcuts/registry";

/** Taking keys from this many actions or more needs a second, explicit confirmation. */
const BIG_TAKEOVER = 3;

/**
 * The key recorder (KEY-02): press a combination (⌘K, Ctrl+Shift+L) or two keys one after the
 * other (G then L). Keycaps appear as you press; clashes and browser keys are explained in
 * plain words before anything is saved; Save is explicit (button or Enter). Enter never takes
 * keys from another action: when the keys are in use it moves to "Use it here instead", which
 * has to be pressed on purpose. Esc cancels, Backspace removes the last key. Every other
 * shortcut is paused while this is open.
 */
export function ShortcutRecorder({
  action,
  editIndex,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  action: ShortcutAction;
  /** Which of the action's bindings is being changed; null adds a new one. */
  editIndex: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes when the recorder closes (the button that opened it may be gone). */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const ctx = useShortcuts();
  const [steps, setSteps] = useState<Press[]>([]);
  const [saving, setSaving] = useState(false);
  // For a takeover from many actions: the list has been shown and the person agreed to it.
  const [confirmBig, setConfirmBig] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const takeOverRef = useRef<HTMLButtonElement>(null);
  const current = useMemo(() => ctx.bindings.get(action.id) ?? [], [ctx.bindings, action.id]);
  const replacing = editIndex !== null ? current[editIndex] : undefined;

  // Pause every other shortcut while recording, so pressing ⌘K records it instead of opening the bar.
  useEffect(() => {
    if (!open) return;
    return ctx.pause();
  }, [open, ctx]);

  const others: CheckAction[] = useMemo(() => ctx.actions.map((a) => ({ id: a.id, label: a.label, scope: a.scope, bindings: ctx.bindings.get(a.id) ?? [] })), [ctx.actions, ctx.bindings]);
  const check = useMemo(
    () =>
      steps.length
        ? checkBinding(steps, { id: action.id, scope: action.scope, allowInInputs: action.allowInInputs, allowInDialogs: action.allowInDialogs, editIndex }, others, {
            platform: ctx.platform,
            singleKeyEnabled: ctx.prefs.singleKey,
          })
        : null,
    [steps, action.id, action.scope, action.allowInInputs, action.allowInDialogs, editIndex, others, ctx.platform, ctx.prefs.singleKey],
  );
  const blocked = check ? !check.allowed : true;
  const clash = check ? check.clashesWith.length > 0 : false;
  const bigTakeover = (check?.clashesWith.length ?? 0) >= BIG_TAKEOVER;
  const labelOf = (id: string) => ctx.actions.find((a) => a.id === id)?.label ?? id;

  const record = (next: (s: Press[]) => Press[]) => {
    setSteps(next);
    setConfirmBig(false);
  };
  const reset = () => record(() => []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab" || e.key === "Escape") return; // move on / close the dialog
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (!steps.length) return;
      // Enter only saves keys nobody else uses. Taking them from another action is a separate,
      // deliberate press of "Use it here instead", so move there instead of saving.
      if (clash) takeOverRef.current?.focus();
      else void save(false);
      return;
    }
    if (e.key === "Backspace" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      record((s) => s.slice(0, -1));
      return;
    }
    const press = eventToPress(e.nativeEvent, ctx.platform);
    if (!press) return;
    e.preventDefault();
    e.stopPropagation();
    record((s) => (s.length >= 2 ? [press] : [...s, press]));
  };

  const nextList = (b: Binding | null): string[] => {
    const list = current.map(bindingToString);
    if (b === null) return editIndex === null ? list : list.filter((_, i) => i !== editIndex);
    const s = bindingToString(b);
    if (editIndex === null) return [...list.filter((x) => x !== s), s];
    const out = [...list];
    out[editIndex] = s;
    return [...new Set(out)];
  };

  const save = async (takeOver: boolean) => {
    if (!steps.length || blocked || (clash && !takeOver) || saving) return;
    if (takeOver && bigTakeover && !confirmBig) {
      setConfirmBig(true);
      return;
    }
    setSaving(true);
    let others: Record<string, string[]> | undefined;
    // What the affected actions had before, for Undo.
    const before: Record<string, string[]> = {};
    if (takeOver && check) {
      others = {};
      for (const id of check.clashesWith) {
        const theirs = ctx.bindings.get(id) ?? [];
        before[id] = theirs.map(bindingToString);
        // Clashes count on a Mac and on Windows: the keys follow the person.
        others[id] = theirs.filter((b) => !bindingsClashAnywhere(b, steps)).map(bindingToString);
      }
    }
    const ownBefore = current.map(bindingToString);
    const r = await ctx.saveBinding(action.id, nextList(steps), others);
    setSaving(false);
    if (!r.ok) {
      toast.error(r.message ?? "Couldn’t save that shortcut.");
      return;
    }
    const takenFrom = takeOver ? (check?.clashesWith ?? []) : [];
    const moved = takenFrom.length ? ` ${takenFrom.map((id) => `“${labelOf(id)}”`).join(" and ")} no longer ${takenFrom.length === 1 ? "uses" : "use"} these keys.` : "";
    toast.success(`${action.label}: ${formatBinding(steps, ctx.platform)}.${moved}`, {
      action: takenFrom.length
        ? {
            label: "Undo",
            onClick: () => {
              void ctx.saveBinding(action.id, ownBefore, before).then((u) => {
                if (u.ok) toast.success("Shortcuts put back as they were.");
                else toast.error(u.message ?? "Couldn’t undo. Use Reset on each shortcut instead.");
              });
            },
          }
        : undefined,
    });
    onOpenChange(false);
  };

  const remove = async () => {
    setSaving(true);
    const r = await ctx.saveBinding(action.id, nextList(null));
    setSaving(false);
    if (!r.ok) return void toast.error(r.message ?? "Couldn’t remove that shortcut.");
    toast.success(`${action.label}: shortcut removed.`);
    onOpenChange(false);
  };

  // One live region, always on the page, so screen readers hear the keys AND why they can't be used.
  const firstProblem = check?.problems.find((p) => p.severity === "block") ?? check?.problems.find((p) => p.severity === "replaceable") ?? check?.problems[0];
  const nextStep = !check ? "" : blocked ? "" : clash ? "Press Use it here instead to move them, or press other keys." : "Press Enter or Save.";
  const summary = steps.length ? `Recorded ${spokenBinding(steps, ctx.platform)}. ${firstProblem ? `${firstProblem.message} ` : ""}${nextStep}`.trim() : "";
  const confirmText = confirmBig && check ? `This takes the keys from ${check.clashesWith.length} shortcuts: ${check.clashesWith.map((id) => `“${labelOf(id)}”`).join(", ")}. They will have no shortcut until you give them new keys.` : "";

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent
        className="sm:max-w-lg"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          boxRef.current?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{replacing ? "Change shortcut" : "Add a shortcut"}</DialogTitle>
          <DialogDescription>
            For <span className="font-semibold text-ink">{action.label}</span>
            {replacing ? (
              <>
                {" "}
                · now <ShortcutKeys bindings={[replacing]} className="align-middle" />
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div
          ref={boxRef}
          tabIndex={0}
          role="group"
          aria-label="Press the new keys"
          aria-describedby="recorder-help"
          onKeyDown={onKeyDown}
          className={cn(
            "flex min-h-20 flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed px-4 py-4 text-center outline-none focus-visible:border-solid focus-visible:border-signal",
            check && blocked ? "border-bad" : clash ? "border-warn-dot" : "border-line-strong",
          )}
        >
          {steps.length ? (
            <ShortcutKeys bindings={[steps]} className="text-ui" capClassName="h-8 min-w-8 px-2 text-ui" />
          ) : (
            <span className="text-body text-ink-muted">Press the keys now…</span>
          )}
        </div>
        <p aria-live="polite" aria-atomic="true" className="sr-only">
          {confirmText || summary}
        </p>
        <p id="recorder-help" className="text-cell text-ink-muted">
          Hold {ctx.platform === "mac" ? "⌘ (Command)" : "Ctrl"} with a key, or press two keys one after the other, like G then L. <span className="whitespace-nowrap">Backspace removes a key.</span>{" "}
          <span className="whitespace-nowrap">Enter saves new keys. Esc cancels.</span>
        </p>

        {check && check.problems.length > 0 && (
          <ul className="space-y-2">
            {check.problems.map((p, i) => (
              <li
                key={i}
                id={p === firstProblem ? "recorder-problem" : undefined}
                className={cn(
                  "flex items-start gap-2 rounded-sm px-3 py-2 text-cell",
                  p.severity === "block" ? "bg-bad-soft text-bad" : p.severity === "replaceable" ? "bg-warn-soft text-warn" : "bg-slab-2 text-ink-muted",
                )}
              >
                {p.severity === "block" ? <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> : p.severity === "replaceable" ? <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> : <Info aria-hidden className="mt-0.5 size-4 shrink-0" />}
                <span>{p.message}</span>
              </li>
            ))}
          </ul>
        )}
        {confirmText && (
          <p id="recorder-confirm" className="flex items-start gap-2 rounded-sm border border-warn-dot px-3 py-2 text-cell text-ink">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
            <span>{confirmText}</span>
          </p>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex gap-2">
            {replacing && (
              <Button variant="ghost" onClick={() => void remove()} disabled={saving}>
                Remove this shortcut
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            {steps.length > 0 && !blocked && clash ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    reset();
                    boxRef.current?.focus();
                  }}
                  disabled={saving}
                >
                  Try other keys
                </Button>
                <Button ref={takeOverRef} onClick={() => void save(true)} disabled={saving} aria-describedby={confirmText ? "recorder-confirm" : "recorder-problem"}>
                  {saving ? <Spinner data-icon="inline-start" /> : null}
                  {confirmBig ? `Take them from all ${check?.clashesWith.length ?? 0}` : "Use it here instead"}
                </Button>
              </>
            ) : (
              <Button onClick={() => void save(false)} disabled={saving || blocked} aria-describedby={steps.length > 0 && blocked ? "recorder-problem" : undefined}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
