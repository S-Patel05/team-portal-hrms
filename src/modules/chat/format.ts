/**
 * Chat message text: mention tokens and a small markdown subset. CLIENT-SAFE, pure.
 *
 * Messages are stored as plain text. Mentions are stored as `<@employee-uuid>` (stable
 * across renames; names are resolved at render time from work names). The parser returns
 * an AST of text runs that the UI renders as React text nodes, so nothing a person types is
 * ever interpreted as HTML. Links are only produced for http(s) and mailto URLs.
 *
 * Supported: **bold**, *italic* / _italic_, ~~strike~~, `code`, ```code blocks```,
 * > quotes, "- " bullet lists, bare https:// links, [label](https://…) links, @mentions.
 */

export const MAX_MESSAGE_LENGTH = 4000;
const MENTION_RE = /<@([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>/gi;

export function mentionToken(employeeId: string): string {
  return `<@${employeeId}>`;
}

/** Distinct mentioned employee ids, in order of first appearance. */
export function parseMentionIds(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(MENTION_RE)) {
    const id = m[1].toLowerCase();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** Plain-text preview (notifications, channel list): mentions become "@Name", markdown marks are dropped. */
export function plainPreview(body: string, nameOf: (id: string) => string | undefined, max = 140): string {
  const text = body
    .replace(MENTION_RE, (_m, id: string) => `@${nameOf(id.toLowerCase()) ?? "someone"}`)
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/\[([^\]\n]{1,200})\]\((?:https?:\/\/|mailto:)[^)\s]+\)/g, "$1")
    .replace(/(\*\*|~~|`)/g, "")
    .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|$|[.,!?])/g, "$1$2")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// ------------------------------------------------------------------ composer text

/** "@Ravi M" in the textarea → `<@id>` tokens, for names picked from the list (longest first). */
export function encodeMentions(text: string, picked: Map<string, string>): string {
  const names = [...picked.keys()].sort((a, b) => b.length - a.length);
  let out = text;
  for (const name of names) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(^|[^\\w@])@${esc}(?![\\w])`, "g"), (_m, pre: string) => `${pre}${mentionToken(picked.get(name)!)}`);
  }
  return out;
}

/** `<@id>` tokens → "@Name" for editing; returns the text and the name → id map. */
export function decodeMentions(body: string, mentions: Record<string, string>): { text: string; picked: Map<string, string> } {
  const picked = new Map<string, string>();
  const text = body.replace(/<@([0-9a-f-]{36})>/gi, (_m, id: string) => {
    const name = mentions[id.toLowerCase()];
    if (!name) return "@former colleague";
    picked.set(name, id.toLowerCase());
    return `@${name}`;
  });
  return { text, picked };
}

// ------------------------------------------------------------------ AST

export type Inline =
  | { t: "text"; v: string }
  | { t: "bold"; c: Inline[] }
  | { t: "italic"; c: Inline[] }
  | { t: "strike"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "mention"; id: string }
  | { t: "br" };

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "quote"; c: Inline[] }
  | { t: "list"; items: Inline[][] }
  | { t: "pre"; v: string };

const SAFE_URL = /^(https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+)$/i;

export function isSafeHref(href: string): boolean {
  return SAFE_URL.test(href);
}

/** Trailing punctuation is not part of a bare URL ("see https://x.com." → link to x.com). */
function trimUrl(url: string): { url: string; rest: string } {
  const m = url.match(/[).,!?;:'"]+$/);
  if (!m) return { url, rest: "" };
  // Keep a closing paren that balances one inside the URL.
  let cut = m[0];
  if (cut.startsWith(")") && (url.match(/\(/g)?.length ?? 0) > (url.slice(0, -cut.length).match(/\)/g)?.length ?? 0)) cut = cut.slice(1);
  return { url: url.slice(0, url.length - cut.length), rest: cut };
}

const INLINE_RE =
  /(<@[0-9a-f-]{36}>)|(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(~~[^~\n]+?~~)|(\[[^\]\n]{1,200}\]\((?:https?:\/\/|mailto:)[^)\s]+\))|(https?:\/\/[^\s<>"']+)|((?:^|(?<=[\s(]))[*_][^*_\n]+?[*_](?=$|[\s.,!?;:)]))/gi;

export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  const pushText = (v: string) => {
    if (!v) return;
    const parts = v.split("\n");
    parts.forEach((p, i) => {
      if (i > 0) out.push({ t: "br" });
      if (!p) return;
      const last = out[out.length - 1];
      if (last && last.t === "text") last.v += p;
      else out.push({ t: "text", v: p });
    });
  };
  let idx = 0;
  for (const m of src.matchAll(INLINE_RE)) {
    const start = m.index ?? 0;
    pushText(src.slice(idx, start));
    const [whole, mention, code, bold, strike, link, url, italic] = m;
    if (mention) out.push({ t: "mention", id: mention.slice(2, -1).toLowerCase() });
    else if (code) out.push({ t: "code", v: code.slice(1, -1) });
    else if (bold) out.push({ t: "bold", c: depth < 3 ? parseInline(bold.slice(2, -2), depth + 1) : [{ t: "text", v: bold.slice(2, -2) }] });
    else if (strike) out.push({ t: "strike", c: depth < 3 ? parseInline(strike.slice(2, -2), depth + 1) : [{ t: "text", v: strike.slice(2, -2) }] });
    else if (link) {
      const close = link.indexOf("](");
      const label = link.slice(1, close);
      const href = link.slice(close + 2, -1);
      if (isSafeHref(href)) out.push({ t: "link", href, c: depth < 3 ? parseInline(label, depth + 1) : [{ t: "text", v: label }] });
      else pushText(link);
    } else if (url) {
      const { url: clean, rest } = trimUrl(url);
      if (isSafeHref(clean)) out.push({ t: "link", href: clean, c: [{ t: "text", v: clean.replace(/^https?:\/\//i, "") }] });
      else pushText(clean);
      pushText(rest);
    } else if (italic) out.push({ t: "italic", c: depth < 3 ? parseInline(italic.slice(1, -1), depth + 1) : [{ t: "text", v: italic.slice(1, -1) }] });
    else pushText(whole);
    idx = start + whole.length;
  }
  pushText(src.slice(idx));
  return out;
}

export function parseMessage(body: string): Block[] {
  const blocks: Block[] = [];
  const text = body.replace(/\r\n?/g, "\n").slice(0, MAX_MESSAGE_LENGTH);
  // Split out fenced code blocks first.
  const segments = text.split(/```/);
  segments.forEach((seg, i) => {
    if (i % 2 === 1 && i < segments.length - 1) {
      blocks.push({ t: "pre", v: seg.replace(/^[a-z0-9-]*\n/i, "").replace(/\n$/, "") });
      return;
    }
    const raw = i % 2 === 1 ? "```" + seg : seg; // an unclosed fence is plain text
    let para: string[] = [];
    let quote: string[] = [];
    let list: string[] = [];
    const flush = () => {
      if (para.length) blocks.push({ t: "p", c: parseInline(para.join("\n")) });
      if (quote.length) blocks.push({ t: "quote", c: parseInline(quote.join("\n")) });
      if (list.length) blocks.push({ t: "list", items: list.map((l) => parseInline(l)) });
      para = [];
      quote = [];
      list = [];
    };
    for (const line of raw.split("\n")) {
      const q = line.match(/^\s*>\s?(.*)$/);
      const li = line.match(/^\s*[-*•]\s+(.+)$/);
      if (q) {
        if (para.length || list.length) flush();
        quote.push(q[1]);
      } else if (li) {
        if (para.length || quote.length) flush();
        list.push(li[1]);
      } else if (!line.trim()) {
        flush();
      } else {
        if (quote.length || list.length) flush();
        para.push(line);
      }
    }
    flush();
  });
  return blocks;
}

// ------------------------------------------------------------------ reactions

/** One emoji (with skin tones / ZWJ sequences), max 16 UTF-16 units. */
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️)+$/u;

export function isValidReaction(emoji: string): boolean {
  return emoji.length >= 1 && emoji.length <= 16 && EMOJI_RE.test(emoji) && /\p{Extended_Pictographic}/u.test(emoji);
}

export const QUICK_REACTIONS = ["👍", "❤️", "🎉", "😄", "👀", "✅", "🙏", "🔥"] as const;
