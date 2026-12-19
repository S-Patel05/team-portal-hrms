"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CLASSIFICATION_HINT, CLASSIFICATION_LABEL, CLASSIFICATIONS, type Classification } from "@/modules/specs/model/blocks";
import { useAction } from "@/modules/specs/components/use-action";
import { confirmModulesAction, saveTeamNotesAction } from "../actions";
import type { ModuleDTO } from "../model/dto";

interface Row {
  key: number;
  code: string;
  name: string;
  classification: Classification;
  purpose: string;
}

/**
 * The team confirms which modules the spec covers and how (Keep / Connect / Automate /
 * Build). The engine proposes; a person decides. Rows sit on hairlines; Confirm is outline
 * because the screen's node is the next step above.
 */
export function ModulesEditor({ projectId, initial, proposed, confirmed, canRun }: { projectId: string; initial: ModuleDTO[]; proposed: boolean; confirmed: string | null; canRun: boolean }) {
  const { run, pending, error } = useAction();
  const [rows, setRows] = useState<Row[]>(initial.map((m, i) => ({ key: i, code: m.code, name: m.name, classification: m.classification, purpose: m.purpose })));
  const [next, setNext] = useState(initial.length);
  const update = (key: number, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        await run(confirmModulesAction, { projectId, modules: rows.map(({ key: _k, ...m }) => ({ ...m, code: m.code.toUpperCase() })) }, { success: "Modules confirmed." });
      }}
    >
      <p className="max-w-[60ch] text-cell text-ink-muted">
        {confirmed ? `Confirmed ${confirmed}. Change and confirm again to update.` : proposed ? "Proposed from the understanding. Check each one, then confirm." : "Add the modules this project needs."}
      </p>
      <ul>
        {rows.map((r) => (
          <li key={r.key} className="grid gap-3 border-t border-line py-4 first:border-0 first:pt-0 sm:grid-cols-[5.5rem_minmax(0,1fr)_9rem_auto] sm:items-start">
            <div className="grid gap-1.5">
              <Label htmlFor={`code-${r.key}`} className="text-ui text-ink">
                Code
              </Label>
              <Input id={`code-${r.key}`} value={r.code} maxLength={6} className="tabular uppercase" disabled={!canRun} onChange={(e) => update(r.key, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`name-${r.key}`} className="text-ui text-ink">
                Module
              </Label>
              <Input id={`name-${r.key}`} value={r.name} disabled={!canRun} onChange={(e) => update(r.key, { name: e.target.value })} />
              <Textarea aria-label={`Purpose of ${r.name || "this module"}`} rows={1} placeholder="Purpose · optional" value={r.purpose} disabled={!canRun} onChange={(e) => update(r.key, { purpose: e.target.value })} className="min-h-9" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`cls-${r.key}`} className="text-ui text-ink">
                Approach
              </Label>
              <Select value={r.classification} onValueChange={(v) => update(r.key, { classification: v as Classification })} disabled={!canRun}>
                <SelectTrigger id={`cls-${r.key}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CLASSIFICATIONS.map((c) => (
                    <SelectItem key={c} value={c}>
                      {CLASSIFICATION_LABEL[c]}
                      <span className="sr-only">: {CLASSIFICATION_HINT[c]}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {canRun && (
              <Button type="button" variant="ghost" size="icon" className="sm:mt-6" aria-label={`Remove ${r.name || "module"}`} onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}>
                <Trash2 />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-cell text-bad">
          <span className="glyph" data-shape="slash" aria-hidden />
          {error.message}
        </p>
      )}
      {canRun && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
          <Button
            type="button"
            variant="quiet"
            onClick={() => {
              setRows((r) => [...r, { key: next, code: "", name: "", classification: "build", purpose: "" }]);
              setNext((n) => n + 1);
            }}
          >
            <Plus data-icon="inline-start" />
            Add module
          </Button>
          <Button type="submit" variant="outline" disabled={pending || rows.length === 0}>
            {pending && <Spinner data-icon="inline-start" />}
            Confirm modules
          </Button>
        </div>
      )}
    </form>
  );
}

export function TeamNotes({ projectId, initial, canRun }: { projectId: string; initial: string; canRun: boolean }) {
  const { run, pending } = useAction();
  const [value, setValue] = useState(initial);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="team-notes" className="text-ui text-ink">
        Team notes
      </Label>
      <p className="text-cell text-ink-muted">Trusted context for me, never client text: who decides, what the team learned in calls, what to be careful about.</p>
      <Textarea id="team-notes" rows={4} value={value} disabled={!canRun} onChange={(e) => setValue(e.target.value)} />
      {canRun && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-cell text-ink-muted" aria-live="polite">
            {value === initial ? "Saved" : "Unsaved changes"}
          </span>
          <Button size="sm" variant="outline" disabled={pending || value === initial} onClick={() => run(saveTeamNotesAction, { projectId, notes: value }, { success: "Notes saved." })}>
            {pending && <Spinner data-icon="inline-start" />}
            Save notes
          </Button>
        </div>
      )}
    </div>
  );
}
