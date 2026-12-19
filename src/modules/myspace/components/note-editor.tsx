"use client";

import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Bold, Code, Heading2, Heading3, Italic, Link2, List, ListChecks, ListOrdered, SquareCode } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocNode } from "../doc";

/**
 * The note editor (ME-03): headings, lists, checkboxes, links and code, on Tiptap. Loaded only when
 * a note is opened (next/dynamic), so the editor never weighs on the rest of the app. Reports every
 * change; the sheet saves it (autosave).
 */
export default function NoteEditor({ initial, onChange, labelledBy }: { initial: DocNode; onChange: (doc: DocNode) => void; labelledBy: string }) {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, protocols: ["http", "https", "mailto"], HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" } },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Write anything. Type “- ” for a list or “[] ” for a checkbox." }),
    ],
    content: initial as never,
    editorProps: {
      attributes: {
        class: "kw-note-prose min-h-[16rem] px-1 py-2 text-read text-ink outline-none",
        "aria-labelledby": labelledBy,
        "aria-multiline": "true",
        role: "textbox",
      },
    },
    onUpdate: ({ editor: e }) => latest.current(e.getJSON() as DocNode),
  });

  return (
    <div className="flex flex-col gap-2">
      {editor && <Toolbar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      task: e.isActive("taskList"),
      code: e.isActive("code"),
      codeBlock: e.isActive("codeBlock"),
      link: e.isActive("link"),
    }),
  });
  const [linking, setLinking] = useState(false);
  const [href, setHref] = useState("");

  const items: { key: keyof typeof s; label: string; icon: typeof Bold; run: () => void }[] = [
    { key: "h2", label: "Heading", icon: Heading2, run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { key: "h3", label: "Small heading", icon: Heading3, run: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
    { key: "bold", label: "Bold", icon: Bold, run: () => editor.chain().focus().toggleBold().run() },
    { key: "italic", label: "Italic", icon: Italic, run: () => editor.chain().focus().toggleItalic().run() },
    { key: "bullet", label: "Bulleted list", icon: List, run: () => editor.chain().focus().toggleBulletList().run() },
    { key: "ordered", label: "Numbered list", icon: ListOrdered, run: () => editor.chain().focus().toggleOrderedList().run() },
    { key: "task", label: "Checkboxes", icon: ListChecks, run: () => editor.chain().focus().toggleTaskList().run() },
    { key: "code", label: "Code", icon: Code, run: () => editor.chain().focus().toggleCode().run() },
    { key: "codeBlock", label: "Code block", icon: SquareCode, run: () => editor.chain().focus().toggleCodeBlock().run() },
  ];

  const applyLink = () => {
    const url = href.trim();
    if (!url) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else if (/^(https?:\/\/|mailto:)/i.test(url)) editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: `https://${url}` }).run();
    setLinking(false);
    setHref("");
  };

  return (
    <div className="flex flex-col gap-2">
      <div role="toolbar" aria-label="Formatting" className="-mx-1 flex flex-wrap items-center gap-0.5 border-b border-line pb-2">
        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={it.run}
            aria-pressed={s[it.key]}
            aria-label={it.label}
            title={it.label}
            className={cn(
              "grid size-9 place-items-center rounded-[10px] text-ink-2 outline-none fine:hover:bg-raised fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-focus coarse:size-11",
              s[it.key] && "bg-action-tint text-action-tint-ink",
            )}
          >
            <it.icon aria-hidden className="size-4" />
          </button>
        ))}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setHref((editor.getAttributes("link").href as string | undefined) ?? "");
            setLinking((v) => !v);
          }}
          aria-pressed={s.link}
          aria-expanded={linking}
          aria-label="Link"
          title="Link"
          className={cn(
            "grid size-9 place-items-center rounded-[10px] text-ink-2 outline-none fine:hover:bg-raised fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-focus coarse:size-11",
            s.link && "bg-action-tint text-action-tint-ink",
          )}
        >
          <Link2 aria-hidden className="size-4" />
        </button>
      </div>
      {linking && (
        <div className="flex items-center gap-2">
          <label htmlFor="note-link" className="sr-only">
            Link address
          </label>
          <input
            id="note-link"
            autoFocus
            value={href}
            onChange={(e) => setHref(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
              if (e.key === "Escape") setLinking(false);
            }}
            placeholder="https://…"
            className="h-9 min-w-0 flex-1 rounded-[10px] border border-line-control bg-input-fill px-3 text-ui text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
          />
          <button type="button" onClick={applyLink} className="h-9 rounded-[10px] bg-action-tint px-3 text-ui font-semibold text-action-tint-ink">
            {href.trim() ? "Add link" : "Remove link"}
          </button>
        </div>
      )}
    </div>
  );
}
