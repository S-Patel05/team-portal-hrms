"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { createClientAction, updateClientAction } from "../actions";
import { FormAlert, FormField, selectClass, useActionRunner } from "./form-bits";

export interface ClientFormValues {
  id?: string;
  name: string;
  industry: string;
  website: string;
  location: string;
  status: "prospect" | "active" | "archived";
  notes: string;
}

const EMPTY: ClientFormValues = { name: "", industry: "", website: "", location: "", status: "active", notes: "" };

/** Create or edit a client (ENG-01). New clients can include a primary contact. */
export function ClientFormDialog({ trigger, initial }: { trigger: ReactNode; initial?: ClientFormValues }) {
  const router = useRouter();
  const editing = Boolean(initial?.id);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<ClientFormValues>(initial ?? EMPTY);
  const [contact, setContact] = useState({ name: "", title: "", email: "", phone: "" });
  const { run, pending, fieldErrors, formError } = useActionRunner();
  const set = (k: keyof ClientFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editing) {
      const res = await run(updateClientAction, { ...v, id: v.id! }, { success: "Client updated" });
      if (res) {
        setOpen(false);
        router.refresh();
      }
      return;
    }
    const res = await run(createClientAction, { ...v, contact: contact.name.trim() ? contact : null }, { success: "Client added" });
    if (res) {
      setOpen(false);
      setV(EMPTY);
      setContact({ name: "", title: "", email: "", phone: "" });
      router.push(`/clients/${res.id}`);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o && initial) setV(initial);
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${initial?.name}` : "New client"}</DialogTitle>
            <DialogDescription>{editing ? "Update the company details." : "Add the company you are talking to. You can add projects and more contacts next."}</DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[60vh] gap-4 overflow-y-auto pr-1">
            <FormField label="Company name" htmlFor="client-name" error={fieldErrors.name}>
              <Input id="client-name" value={v.name} onChange={set("name")} required autoFocus aria-invalid={Boolean(fieldErrors.name)} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Industry" htmlFor="client-industry" optional>
                <Input id="client-industry" value={v.industry} onChange={set("industry")} placeholder="Insurance" />
              </FormField>
              <FormField label="Location" htmlFor="client-location" optional>
                <Input id="client-location" value={v.location} onChange={set("location")} placeholder="New York, NY" />
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Website" htmlFor="client-website" optional error={fieldErrors.website}>
                <Input id="client-website" value={v.website} onChange={set("website")} placeholder="example.com" inputMode="url" />
              </FormField>
              <FormField label="Status" htmlFor="client-status">
                <select id="client-status" className={selectClass} value={v.status} onChange={set("status")}>
                  <option value="prospect">Prospect</option>
                  <option value="active">Active</option>
                  {editing && <option value="archived">Archived</option>}
                </select>
              </FormField>
            </div>
            <FormField label="Notes" htmlFor="client-notes" optional hint="Internal context: how they found us, what they want fixed.">
              <Textarea id="client-notes" rows={3} value={v.notes} onChange={set("notes")} />
            </FormField>
            {!editing && (
              <fieldset className="grid gap-3 rounded-lg border p-3">
                <legend className="px-1 text-[0.8125rem] font-medium">Primary contact (optional)</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Name" htmlFor="contact-name">
                    <Input id="contact-name" value={contact.name} onChange={(e) => setContact((c) => ({ ...c, name: e.target.value }))} />
                  </FormField>
                  <FormField label="Title" htmlFor="contact-title">
                    <Input id="contact-title" value={contact.title} onChange={(e) => setContact((c) => ({ ...c, title: e.target.value }))} />
                  </FormField>
                  <FormField label="Email" htmlFor="contact-email" error={fieldErrors["contact.email"]}>
                    <Input id="contact-email" type="email" value={contact.email} onChange={(e) => setContact((c) => ({ ...c, email: e.target.value }))} />
                  </FormField>
                  <FormField label="Phone" htmlFor="contact-phone">
                    <Input id="contact-phone" type="tel" value={contact.phone} onChange={(e) => setContact((c) => ({ ...c, phone: e.target.value }))} />
                  </FormField>
                </div>
              </fieldset>
            )}
            <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !v.name.trim()}>
              {pending && <Spinner data-icon="inline-start" />}
              {editing ? "Save changes" : "Add client"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
