"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { EmptyState } from "@/components/shell/empty-state";
import { FileUpload } from "@/components/shell/file-upload";
import { DateTimeText } from "@/components/shell/date-time-text";
import { StatusBadge } from "@/components/shell/status-badge";
import { documentUrlAction, issueAssetAction, removeDocumentAction, returnAssetAction, uploadDocumentAction } from "../actions";
import { DOCUMENT_KINDS, DOCUMENT_KIND_LABELS, type DocumentKind } from "../fields";
import { FormField, NativeSelect, useAction } from "./form-bits";

export interface DocumentRow {
  id: string;
  kind: DocumentKind;
  title: string;
  note: string | null;
  expiresOn: string | null;
  createdAt: Date | string;
  filename: string;
  sizeBytes: number;
  uploadedByName: string | null;
}

function bytes(n: number) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function DownloadButton({ id, title }: { id: string; title: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      aria-label={`Download ${title}`}
      onClick={async () => {
        setBusy(true);
        // The link is minted on click and lives 60 seconds (PITFALLS B2).
        const res = await documentUrlAction({ documentId: id });
        setBusy(false);
        if (!res.ok) {
          toast.error(res.error.message);
          return;
        }
        window.location.assign(res.data.url);
      }}
    >
      {busy ? <Spinner data-icon="inline-start" /> : null}
      Download
    </Button>
  );
}

/** Employee documents (ORG-07). Upload and remove are People-team only; download for the employee too. */
export function DocumentsPanel({ employeeId, documents, canManage, timeZone }: { employeeId: string; documents: DocumentRow[]; canManage: boolean; timeZone: string }) {
  const { run } = useAction();
  const router = useRouter();
  const [kind, setKind] = useState<DocumentKind>("contract");
  const [title, setTitle] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      {documents.length === 0 ? (
        <EmptyState
          compact
          piece="node"
          title="No documents yet."
          description={canManage ? "Attach the contract, NDA and ID copy below. The employee can download them from their profile." : "Your contract, NDA and other documents appear here once the People team adds them."}
        />
      ) : (
        <ul className="ledger slab px-5 py-1">
          {documents.map((d) => {
            const expired = d.expiresOn && d.expiresOn < today;
            return (
              <li key={d.id} className="ledger-row ledger-row--two">
                <div className="flex min-w-0 items-center gap-3">
                  <FileText className="size-4 shrink-0 text-ink-muted" aria-hidden />
                  <div className="min-w-0">
                    <p className="truncate text-body text-ink">{d.title}</p>
                    <p className="truncate text-cell text-ink-muted">
                      {DOCUMENT_KIND_LABELS[d.kind]} · {d.filename} · {bytes(d.sizeBytes)} · added <DateTimeText value={d.createdAt} timeZone={timeZone} format="date" />
                      {d.uploadedByName ? ` by ${d.uploadedByName}` : ""}
                      {d.expiresOn && <span className={expired ? "font-medium text-bad" : ""}> · {expired ? "expired" : "expires"} {d.expiresOn}</span>}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                <DownloadButton id={d.id} title={d.title} />
                {canManage && (
                  <ConfirmDialog
                    trigger={
                      <Button className="text-bad fine:hover:bg-bad-soft" size="sm" variant="outline" aria-label={`Remove ${d.title}`}>
                        Remove
                      </Button>
                    }
                    title={`Remove “${d.title}”?`}
                    description="The employee will no longer see it. The removal is recorded in the audit log."
                    confirmLabel="Remove document"
                    destructive
                    onConfirm={async () => Boolean(await run(() => removeDocumentAction({ documentId: d.id }), { success: "Document removed" }))}
                  />
                )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {canManage && (
        <div className="slab space-y-4 p-5">
          <h3 className="kw-sub kw-sub--dense text-ink">Attach a document</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Type" htmlFor="doc-kind">
              <NativeSelect id="doc-kind" value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>
                {DOCUMENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {DOCUMENT_KIND_LABELS[k]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Title" htmlFor="doc-title" required>
              <Input id="doc-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${DOCUMENT_KIND_LABELS[kind]} — signed copy`} />
            </FormField>
            <FormField label="Expires" htmlFor="doc-exp" description="Optional, e.g. for ID copies.">
              <Input id="doc-exp" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
            </FormField>
          </div>
          <FileUpload
            action={uploadDocumentAction}
            accept=".pdf,.png,.jpg,.jpeg,.webp,.docx"
            maxBytes={15 * 1024 * 1024}
            label="Upload the file"
            hint="PDF, image or DOCX · up to 15 MB · stored privately"
            extraFields={{ employeeId, kind, title: title || `${DOCUMENT_KIND_LABELS[kind]}`, expiresOn }}
            onUploaded={() => {
              toast.success("Document attached");
              setTitle("");
              setExpiresOn("");
              router.refresh();
            }}
          />
        </div>
      )}
    </div>
  );
}

export interface AssetRow {
  id: string;
  name: string;
  assetTag: string | null;
  serialNumber: string | null;
  issuedOn: string;
  returnedOn: string | null;
  condition: string | null;
}

/** Company equipment issued to the employee (drives offboarding "return" tasks). */
export function AssetsPanel({ employeeId, assets, canManage }: { employeeId: string; assets: AssetRow[]; canManage: boolean }) {
  const { run, pending, errorFor } = useAction();
  const today = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [serial, setSerial] = useState("");
  const [issuedOn, setIssuedOn] = useState(today);
  return (
    <div className="space-y-4">
      {assets.length === 0 ? (
        <EmptyState compact piece="node" title="No equipment recorded." description="Laptops and keys you add here become return tasks when someone leaves." />
      ) : (
        <ul className="ledger slab px-5 py-1">
          {assets.map((a) => (
            <li key={a.id} className="ledger-row ledger-row--two">
              <div className="min-w-0">
                <p className="truncate text-body text-ink">
                  {a.name}
                  {a.assetTag && <span className="tabular text-cell text-ink-muted"> · {a.assetTag}</span>}
                </p>
                <p className="truncate text-cell text-ink-muted">
                  Issued {a.issuedOn}
                  {a.serialNumber ? ` · S/N ${a.serialNumber}` : ""}
                  {a.returnedOn ? ` · returned ${a.returnedOn}${a.condition ? ` (${a.condition})` : ""}` : ""}
                </p>
              </div>
              {a.returnedOn ? (
                <StatusBadge tone="muted">Returned</StatusBadge>
              ) : canManage ? (
                <span className="flex items-center gap-3">
                  <StatusBadge tone="success">Issued</StatusBadge>
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => returnAssetAction({ assetId: a.id, returnedOn: today }), { success: `${a.name} marked returned` })}>
                    Mark returned
                  </Button>
                </span>
              ) : (
                <StatusBadge tone="success">With you</StatusBadge>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <form
          className="grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => issueAssetAction({ employeeId, data: { name, assetTag: tag, serialNumber: serial, issuedOn } }), { success: "Equipment recorded" });
            if (ok) {
              setName("");
              setTag("");
              setSerial("");
            }
          }}
        >
          <FormField label="Equipment" htmlFor="as-name" error={errorFor("data.name")}>
            <Input id="as-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="MacBook Pro 14" />
          </FormField>
          <FormField label="Asset tag" htmlFor="as-tag">
            <Input id="as-tag" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="EX-LT-020" />
          </FormField>
          <FormField label="Serial" htmlFor="as-serial">
            <Input id="as-serial" value={serial} onChange={(e) => setSerial(e.target.value)} />
          </FormField>
          <FormField label="Issued" htmlFor="as-issued">
            <Input id="as-issued" type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </FormField>
          <Button type="submit" variant="outline" disabled={pending || name.trim().length < 2}>
            Add
          </Button>
        </form>
      )}
    </div>
  );
}
