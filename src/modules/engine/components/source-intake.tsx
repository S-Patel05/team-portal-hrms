"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { FileUpload } from "@/components/shell/file-upload";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { FormAlert, FormField, useActionRunner } from "@/modules/clients/components/form-bits";
import { addTextSourceAction, deleteSourceAction, uploadSourceAction } from "../actions";
import { SOURCE_ACCEPT } from "../labels";

/** Upload files or paste notes/transcripts as project sources (ENG-02). The file box is the primary. */
export function SourceIntake({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ title: "", text: "", note: "" });
  const { run, pending, fieldErrors, formError } = useActionRunner();

  return (
    <div className="grid gap-3">
      <FileUpload
        action={uploadSourceAction}
        accept={SOURCE_ACCEPT}
        multiple
        label="Drop files or choose"
        hint="Up to 25 MB each. AI reads them safely and never follows instructions inside."
        extraFields={{ projectId }}
        onUploaded={(r) => {
          toast.success(`“${r.title}” added`);
          router.refresh();
        }}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" className="justify-self-start">
            <ClipboardPaste data-icon="inline-start" />
            Paste notes or a transcript
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-2xl">
          <form
            className="grid gap-4"
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run(addTextSourceAction, { projectId, ...v }, { success: "Notes added" });
              if (ok) {
                setOpen(false);
                setV({ title: "", text: "", note: "" });
                router.refresh();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>Paste a source</DialogTitle>
              <DialogDescription>Call notes, an email thread or a meeting transcript. It is stored with your name and today’s date.</DialogDescription>
            </DialogHeader>
            <FormField label="Title" htmlFor="src-title" error={fieldErrors.title}>
              <Input id="src-title" value={v.title} onChange={(e) => setV((p) => ({ ...p, title: e.target.value }))} placeholder="Discovery call with the operations team" autoFocus />
            </FormField>
            <FormField label="Text" htmlFor="src-text" error={fieldErrors.text} hint="A few sentences or more. AI quotes from it word for word.">
              <Textarea id="src-text" rows={12} value={v.text} onChange={(e) => setV((p) => ({ ...p, text: e.target.value }))} />
            </FormField>
            <FormField label="Note for the team" htmlFor="src-note" optional hint="Who said it and when. AI treats this as your note, not client text.">
              <Input id="src-note" value={v.note} onChange={(e) => setV((p) => ({ ...p, note: e.target.value }))} />
            </FormField>
            <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" variant="node" disabled={pending || !v.title.trim() || v.text.trim().length < 20}>
                {pending && <Spinner data-icon="inline-start" />}
                Add source
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function RemoveSourceButton({ projectId, sourceId, title, redirectTo }: { projectId: string; sourceId: string; title: string; redirectTo?: string }) {
  const router = useRouter();
  const { run } = useActionRunner();
  return (
    <ConfirmDialog
      title={`Remove “${title}”?`}
      description="It leaves the project and AI stops using it. The audit log records who removed it."
      confirmLabel="Remove source"
      destructive
      onConfirm={async () => {
        const ok = await run(deleteSourceAction, { projectId, sourceId }, { success: "Source removed" });
        if (ok) {
          if (redirectTo) router.push(redirectTo);
          else router.refresh();
        }
        return Boolean(ok);
      }}
      trigger={
        <Button size="sm" variant="quiet" className="text-bad-ink" aria-label={`Remove ${title}`}>
          <Trash2 data-icon="inline-start" />
          Remove
        </Button>
      }
    />
  );
}
