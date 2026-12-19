"use client";

import { useId, useRef, useState, type DragEvent } from "react";
import { FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/http/result";

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Drag-and-drop / browse file picker that submits to a module server action taking
 * FormData (field "file" plus `extraFields`). The server re-validates type and size by
 * sniffing bytes; `accept`/`maxBytes` here are only UX hints.
 */
export function FileUpload<T>({
  action,
  accept,
  maxBytes = 25 * 1024 * 1024,
  label = "Upload a file",
  hint,
  extraFields,
  onUploaded,
  multiple = false,
  disabled,
  className,
}: {
  action: (formData: FormData) => Promise<ActionResult<T>>;
  accept?: string;
  maxBytes?: number;
  label?: string;
  hint?: string;
  extraFields?: Record<string, string>;
  onUploaded?: (result: T) => void;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (list: FileList | null) => {
    if (!list) return;
    const arr = Array.from(list).slice(0, multiple ? 10 : 1);
    const tooBig = arr.find((f) => f.size > maxBytes);
    if (tooBig) {
      setError(`${tooBig.name} is larger than ${formatBytes(maxBytes)}.`);
      return;
    }
    setError(null);
    setFiles(arr);
  };

  const upload = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const file of files) {
        const fd = new FormData();
        fd.set("file", file);
        for (const [k, v] of Object.entries(extraFields ?? {})) fd.set(k, v);
        const res = await action(fd);
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        onUploaded?.(res.data);
      }
      setFiles([]);
      if (inputRef.current) inputRef.current.value = "";
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!disabled) pick(e.dataTransfer.files);
  };

  return (
    <div className={cn("space-y-2", className)}>
      <label
        htmlFor={id}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex min-h-[7.5rem] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-sm border border-dashed border-line-strong px-4 py-6 text-center transition-[border-color,background-color] duration-(--dur-ui) ease-out",
          "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
          dragging && "border-ink bg-wash",
          disabled && "cursor-not-allowed opacity-45",
        )}
      >
        <Upload className="size-4 stroke-[1.5] text-ink-muted" aria-hidden />
        <span className="text-ui text-ink">{label}</span>
        <span className="text-cell text-ink-muted">{hint ?? `Drop files or choose · up to ${formatBytes(maxBytes)}`}</span>
        <input
          ref={inputRef}
          id={id}
          type="file"
          className="sr-only"
          accept={accept}
          multiple={multiple}
          disabled={disabled || busy}
          onChange={(e) => pick(e.target.files)}
        />
      </label>
      {files.length > 0 && (
        <ul className="ledger">
          {files.map((f) => (
            <li key={f.name} className="relative flex min-h-10 items-center gap-2 text-body">
              <FileText className="size-4 shrink-0 stroke-[1.5] text-ink-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span>
              <span className="tabular text-cell text-ink-muted">{formatBytes(f.size)}</span>
              {busy && <span className="kw-saving" aria-hidden />}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${f.name}`}
                onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                aria-disabled={busy || undefined}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-2 text-cell text-bad">
          <span className="glyph" data-shape="slash" aria-hidden />
          {error}
        </p>
      )}
      {files.length > 0 && (
        <Button type="button" variant="outline" size="sm" onClick={upload} aria-disabled={busy || undefined}>
          {busy && <Spinner data-icon="inline-start" />}
          {busy ? "Uploading…" : files.length > 1 ? `Upload ${files.length} files` : "Upload"}
        </Button>
      )}
    </div>
  );
}
