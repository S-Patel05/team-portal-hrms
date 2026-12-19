"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { UserAvatar } from "@/components/shell/user-avatar";
import { addContactAction, removeContactAction } from "../actions";
import { FormAlert, FormField, useActionRunner } from "./form-bits";

export interface ContactView {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
}

/** Contacts as ledger rows (DIRECTION.md §5.3): name · title · email and phone underlined · Primary as an Ink tag. */
export function ContactsPanel({ clientId, contacts, canManage }: { clientId: string; contacts: ContactView[]; canManage: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [c, setC] = useState({ name: "", title: "", email: "", phone: "", isPrimary: false });
  const { run, pending, fieldErrors, formError } = useActionRunner();
  const remover = useActionRunner();

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await run(addContactAction, { clientId, ...c }, { success: "Contact added" });
    if (res) {
      setOpen(false);
      setC({ name: "", title: "", email: "", phone: "", isPrimary: false });
      router.refresh();
    }
  };

  return (
    <Section
      id="contacts"
      title="Contacts"
      count={contacts.length || undefined}
      index={4}
      actions={
        canManage ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="quiet">
                <Plus data-icon="inline-start" />
                Add contact
              </Button>
            </DialogTrigger>
            <DialogContent>
              <form onSubmit={add} className="grid gap-4" noValidate>
                <DialogHeader>
                  <DialogTitle>Add a contact</DialogTitle>
                  <DialogDescription>Someone at the client the team talks to.</DialogDescription>
                </DialogHeader>
                <FormField label="Name" htmlFor="ct-name" error={fieldErrors.name}>
                  <Input id="ct-name" value={c.name} onChange={(e) => setC((p) => ({ ...p, name: e.target.value }))} autoFocus />
                </FormField>
                <FormField label="Title" htmlFor="ct-title" optional>
                  <Input id="ct-title" value={c.title} onChange={(e) => setC((p) => ({ ...p, title: e.target.value }))} />
                </FormField>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Email" htmlFor="ct-email" optional error={fieldErrors.email}>
                    <Input id="ct-email" type="email" value={c.email} onChange={(e) => setC((p) => ({ ...p, email: e.target.value }))} />
                  </FormField>
                  <FormField label="Phone" htmlFor="ct-phone" optional>
                    <Input id="ct-phone" type="tel" value={c.phone} onChange={(e) => setC((p) => ({ ...p, phone: e.target.value }))} />
                  </FormField>
                </div>
                <label className="flex min-h-9 items-center gap-2 text-body text-ink">
                  <Checkbox checked={c.isPrimary} onCheckedChange={(v) => setC((p) => ({ ...p, isPrimary: Boolean(v) }))} />
                  Main contact
                </label>
                <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="node" disabled={pending || !c.name.trim()}>
                    {pending && <Spinner data-icon="inline-start" />}
                    Add contact
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : undefined
      }
    >
      {contacts.length === 0 ? (
        <p className="text-body text-ink-2">No contacts yet. Add the people at the client you talk to, so everyone knows who to ask.</p>
      ) : (
        <Ledger>
          {contacts.map((ct) => (
            <LedgerRow
              key={ct.id}
              lines={2}
              label={
                <span className="flex items-center gap-3">
                  <UserAvatar name={ct.name} size="sm" />
                  <span className="truncate">{ct.name}</span>
                  {ct.isPrimary && <Badge variant="outline">Main contact</Badge>}
                </span>
              }
              meta={
                <span className="flex flex-wrap gap-x-3 pl-11">
                  {ct.title && <span>{ct.title}</span>}
                  {ct.email && (
                    <a href={`mailto:${ct.email}`} className="underline underline-offset-[0.2em] decoration-line-strong fine:hover:text-ink">
                      {ct.email}
                    </a>
                  )}
                  {ct.phone && (
                    <a href={`tel:${ct.phone.replace(/\s+/g, "")}`} className="tabular underline underline-offset-[0.2em] decoration-line-strong fine:hover:text-ink">
                      {ct.phone}
                    </a>
                  )}
                </span>
              }
              action={
                canManage ? (
                  <ConfirmDialog
                    title={`Remove ${ct.name}?`}
                    description="They will no longer be listed as a contact for this client."
                    confirmLabel="Remove"
                    destructive
                    onConfirm={async () => {
                      const ok = await remover.run(removeContactAction, { clientId, contactId: ct.id }, { success: "Contact removed" });
                      if (ok) router.refresh();
                      return Boolean(ok);
                    }}
                    trigger={
                      <Button size="icon-sm" variant="ghost" aria-label={`Remove ${ct.name}`}>
                        <Trash2 />
                      </Button>
                    }
                  />
                ) : undefined
              }
            />
          ))}
        </Ledger>
      )}
    </Section>
  );
}
