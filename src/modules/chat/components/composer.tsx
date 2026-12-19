"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AtSign, FileText, ImageIcon, Paperclip, SendHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cn } from "@/lib/utils";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_MESSAGE } from "../constants";
import { decodeMentions, encodeMentions, MAX_MESSAGE_LENGTH } from "../format";

export { decodeMentions, encodeMentions };
import { sendChatTyping } from "../actions";
import type { AttachmentDTO, ChatPerson } from "../service";

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

interface Pending {
  key: string;
  name: string;
  size: number;
  status: "uploading" | "done" | "error";
  attachment?: AttachmentDTO;
}

/**
 * Message composer: autosizing textarea, Enter sends (Shift+Enter for a new line), @mention
 * autocomplete from the channel's members (arrow keys + Enter/Tab), file attach with upload
 * progress, and a throttled typing signal.
 */
export function Composer({
  channelId,
  members,
  selfId,
  disabled,
  placeholder,
  onSend,
  initial,
  onCancel,
  submitLabel = "Send",
  autoFocus,
}: {
  channelId: string;
  members: ChatPerson[];
  selfId: string;
  disabled?: boolean;
  placeholder: string;
  onSend: (body: string, attachmentIds: string[]) => Promise<boolean>;
  initial?: { text: string; picked: Map<string, string> };
  onCancel?: () => void;
  submitLabel?: string;
  autoFocus?: boolean;
}) {
  const editing = Boolean(initial);
  const [text, setText] = useState(initial?.text ?? "");
  const [picked, setPicked] = useState<Map<string, string>>(initial?.picked ?? new Map());
  const [pending, setPending] = useState<Pending[]>([]);
  const [sending, setSending] = useState(false);
  const [query, setQuery] = useState<{ q: string; start: number } | null>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);
  const listId = useId();
  const hintId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const candidates = useMemo(() => {
    if (!query) return [];
    const q = query.q.toLowerCase();
    return members.filter((m) => m.id !== selfId && m.name.toLowerCase().includes(q)).slice(0, 6);
  }, [query, members, selfId]);

  const detectMention = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const m = before.match(/(^|[\s(])@([\p{L}\p{N} .'-]{0,24})$/u);
    if (m && !/\s{2}/.test(m[2])) {
      setQuery({ q: m[2], start: caret - m[2].length - 1 });
      setActive(0);
    } else setQuery(null);
  };

  const choose = (p: ChatPerson) => {
    const el = ref.current;
    if (!el || !query) return;
    const caret = el.selectionStart ?? text.length;
    const next = `${text.slice(0, query.start)}@${p.name} ${text.slice(caret)}`;
    setText(next);
    setPicked((prev) => new Map(prev).set(p.name, p.id));
    setQuery(null);
    const pos = query.start + p.name.length + 2;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  /** The visible @ button: types "@" at the caret (with a space before it when needed) and opens the picker. */
  const insertAt = () => {
    const el = ref.current;
    if (!el) return;
    const caret = el.selectionStart ?? text.length;
    const lead = caret > 0 && !/\s/.test(text[caret - 1] ?? "") ? " @" : "@";
    const next = `${text.slice(0, caret)}${lead}${text.slice(caret)}`;
    const pos = caret + lead.length;
    setText(next);
    detectMention(next, pos);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const signalTyping = () => {
    if (editing) return;
    const now = Date.now();
    if (now - lastTyping.current < 3000) return;
    lastTyping.current = now;
    void sendChatTyping({ channelId });
  };

  const upload = async (list: FileList | File[]) => {
    const filesIn = [...list];
    const room = MAX_ATTACHMENTS_PER_MESSAGE - pending.length;
    if (filesIn.length > room) toast.error(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files to one message.`);
    for (const f of filesIn.slice(0, Math.max(room, 0))) {
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2)}`;
      if (f.size > MAX_ATTACHMENT_BYTES) {
        toast.error(`${f.name} is larger than ${formatBytes(MAX_ATTACHMENT_BYTES)}.`);
        continue;
      }
      setPending((p) => [...p, { key, name: f.name, size: f.size, status: "uploading" }]);
      const fd = new FormData();
      fd.set("channelId", channelId);
      fd.set("file", f);
      try {
        const res = await fetch("/api/chat/attachments", { method: "POST", body: fd });
        const json = (await res.json().catch(() => ({}))) as { attachment?: AttachmentDTO; error?: { message?: string } };
        if (!res.ok || !json.attachment) throw new Error(json.error?.message ?? "Upload failed. Please try again.");
        setPending((p) => p.map((x) => (x.key === key ? { ...x, status: "done", attachment: json.attachment } : x)));
      } catch (e) {
        setPending((p) => p.filter((x) => x.key !== key));
        toast.error(`${f.name}: ${(e as Error).message}`);
      }
    }
  };

  const uploading = pending.some((p) => p.status === "uploading");
  const ready = pending.filter((p) => p.status === "done" && p.attachment);
  const canSubmit = !disabled && !sending && !uploading && (text.trim().length > 0 || ready.length > 0);

  const submit = async () => {
    if (!canSubmit) return;
    setSending(true);
    const submittedText = text;
    const submittedPicked = picked;
    const submittedPending = pending;
    const body = encodeMentions(text, picked);
    const attachmentIds = ready.map((p) => p.attachment!.id);
    // Clear optimistically so anything typed while the send is in flight is kept.
    if (!editing) {
      setText("");
      setPicked(new Map());
      setPending([]);
      lastTyping.current = 0;
    }
    const ok = await onSend(body, attachmentIds);
    setSending(false);
    if (!ok && !editing) {
      // Restore the failed message, keeping anything typed meanwhile after it.
      setText((cur) => (cur.trim().length ? `${submittedText}\n${cur}` : submittedText));
      setPicked((cur) => new Map([...submittedPicked, ...cur]));
      setPending((cur) => [...submittedPending, ...cur]);
    }
    ref.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (query && candidates.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((a) => (a + 1) % candidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive((a) => (a - 1 + candidates.length) % candidates.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        choose(candidates[active]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setQuery(null);
        return;
      }
    }
    if (e.key === "Escape" && onCancel) {
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const over = text.length > MAX_MESSAGE_LENGTH;

  return (
    <div
      className={cn(
        "relative rounded-[var(--r-tile)] border border-line-control bg-surface shadow-1 transition-[border-color,box-shadow] duration-[var(--dur-hover)] focus-within:border-action focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
        disabled && "opacity-70",
      )}
      onDragOver={(e) => {
        if (!editing && e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (editing || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void upload(e.dataTransfer.files);
      }}
    >
      {query && candidates.length > 0 && (
        <ul id={listId} role="listbox" aria-label="People to mention" className="absolute bottom-full left-2 z-20 mb-2 w-80 max-w-[calc(100%-1rem)] overflow-hidden rounded-[var(--r-overlay)] border border-line bg-popover p-1 shadow-3">
          {candidates.map((p, i) => (
            <li
              key={p.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(p);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-[10px] px-2 py-1.5 text-ui text-ink", i === active && "bg-action-tint")}
            >
              <UserAvatar name={p.name} src={p.image} size="sm" />
              <span className="truncate font-semibold">{p.name}</span>
            </li>
          ))}
        </ul>
      )}

      {pending.length > 0 && (
        <ul className="flex flex-wrap gap-2 border-b border-line px-3 pt-3 pb-2.5" aria-label="Attachments">
          {pending.map((p) => (
            <li key={p.key} className="flex min-h-10 max-w-64 items-center gap-2 rounded-full border border-line bg-raised py-1 pr-1 pl-3 text-meta text-ink">
              {p.status === "uploading" ? <Spinner className="size-3.5" /> : p.attachment?.isImage ? <ImageIcon className="size-3.5 text-ink-2" aria-hidden /> : <FileText className="size-3.5 text-ink-2" aria-hidden />}
              <span className="truncate">{p.name}</span>
              <span className="shrink-0 text-ink-2 tabular-nums">{p.status === "uploading" ? "Uploading…" : formatBytes(p.size)}</span>
              <button
                type="button"
                onClick={() => setPending((x) => x.filter((y) => y.key !== p.key))}
                className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 fine:hover:bg-surface fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                aria-label={`Remove ${p.name}`}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <label className="sr-only" htmlFor={`${listId}-input`}>
        {editing ? "Edit message" : placeholder}
      </label>
      <textarea
        id={`${listId}-input`}
        ref={ref}
        rows={1}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        aria-describedby={hintId}
        aria-autocomplete="list"
        aria-controls={query && candidates.length ? listId : undefined}
        aria-activedescendant={query && candidates.length ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setText(e.target.value);
          detectMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
          if (e.target.value.trim()) signalTyping();
        }}
        onKeyDown={onKeyDown}
        onClick={(e) => detectMention(text, e.currentTarget.selectionStart ?? text.length)}
        onBlur={() => setTimeout(() => setQuery(null), 120)}
        onPaste={(e) => {
          if (!editing && e.clipboardData.files.length) {
            e.preventDefault();
            void upload(e.clipboardData.files);
          }
        }}
        className="block max-h-[220px] min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-body text-ink outline-none placeholder:text-ink-3 disabled:cursor-not-allowed coarse:text-read"
      />
      <div className="flex items-center gap-1 px-2 pb-2">
        {!editing && (
          <>
            <input ref={fileRef} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => e.target.files && void upload(e.target.files).finally(() => (e.target.value = ""))} />
            <button
              type="button"
              disabled={disabled}
              onClick={() => fileRef.current?.click()}
              className="grid size-10 place-items-center rounded-[10px] text-ink-2 transition-colors duration-[var(--dur-hover)] fine:hover:bg-raised fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-disabled-ink coarse:size-11"
              aria-label="Attach files"
              title="Attach files"
            >
              <Paperclip className="size-[1.125rem]" />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={insertAt}
              className="grid size-10 place-items-center rounded-[10px] text-ink-2 transition-colors duration-[var(--dur-hover)] fine:hover:bg-raised fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-disabled-ink coarse:size-11"
              aria-label="Mention someone"
              title="Mention someone"
            >
              <AtSign className="size-[1.125rem]" />
            </button>
          </>
        )}
        <p id={hintId} className={cn("ml-1 hidden min-w-0 flex-1 truncate text-meta text-ink-2 fine:sm:block", over && "block text-bad-ink")}>
          {over
            ? `${(text.length - MAX_MESSAGE_LENGTH).toLocaleString("en-US")} characters over the limit`
            : editing
              ? "Enter to save · Esc to cancel"
              : "Type @ to mention someone. Press Enter to send, Shift + Enter for a new line."}
        </p>
        <div className="ml-auto flex items-center gap-1.5">
          {onCancel && (
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button onClick={() => void submit()} disabled={!canSubmit || over} aria-disabled={!canSubmit || over} title={over ? "Shorten the message to send it" : !canSubmit ? "Write a message or attach a file first" : undefined}>
            {sending ? <Spinner data-icon="inline-start" /> : !editing && <SendHorizontal data-icon="inline-start" aria-hidden />}
            {sending ? (editing ? "Saving…" : "Sending…") : submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
