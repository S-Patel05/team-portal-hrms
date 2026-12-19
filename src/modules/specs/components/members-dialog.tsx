"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setMemberAction } from "../actions";
import type { MemberDTO, PersonOption } from "../model/dto";
import { useAction } from "./use-action";

/** Who works on this document. Members with self-scope permissions see and edit it. */
export function MembersDialog({
  documentId,
  ownerId,
  members,
  people,
  trigger,
  open,
  onOpenChange,
}: {
  documentId: string;
  ownerId: string;
  members: MemberDTO[];
  people: PersonOption[];
  /** Omit when the dialog is opened from elsewhere (e.g. a menu item) via `open`. */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [adding, setAdding] = useState("");
  const { run, pending } = useAction();
  const memberIds = new Set(members.map((m) => m.employeeId));
  const candidates = people.filter((p) => !memberIds.has(p.id));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>People on this specification</DialogTitle>
          <DialogDescription>Editors can change the working draft; viewers can read and comment. Team leads and managers can already see every specification.</DialogDescription>
        </DialogHeader>
        <ul className="border-y border-line">
          {members.map((m) => (
            <li key={m.employeeId} className="flex min-h-10 items-center gap-3 border-b border-line py-1.5 text-body last:border-b-0">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{m.name}</span>
                <span className="block truncate text-cell text-ink-muted">{m.designation}</span>
              </span>
              {m.employeeId === ownerId ? (
                <span className="text-cell text-ink-muted">Owner</span>
              ) : (
                <>
                  <Select value={m.role} onValueChange={(v) => run(setMemberAction, { documentId, employeeId: m.employeeId, role: v as "editor" | "viewer" }, { success: "Access updated" })}>
                    <SelectTrigger className="h-8 w-28" aria-label={`Access for ${m.name}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="editor">Editor</SelectItem>
                      <SelectItem value="viewer">Viewer</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="quiet"
                    size="icon-sm"
                    aria-label={`Remove ${m.name}`}
                    disabled={pending}
                    onClick={() => run(setMemberAction, { documentId, employeeId: m.employeeId, role: null }, { success: `${m.name} removed` })}
                  >
                    <X />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!adding) return;
            const r = await run(setMemberAction, { documentId, employeeId: adding, role: "editor" }, { success: "Added as editor" });
            if (r.ok) setAdding("");
          }}
        >
          <Select value={adding} onValueChange={setAdding}>
            <SelectTrigger className="flex-1" aria-label="Person to add">
              <SelectValue placeholder="Add a colleague" />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name} · {p.designation}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" variant="node" disabled={!adding || pending}>
            Add
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
