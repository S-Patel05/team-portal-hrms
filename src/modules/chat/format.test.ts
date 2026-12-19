import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeMentions, encodeMentions, isSafeHref, isValidReaction, parseInline, parseMentionIds, parseMessage, plainPreview } from "./format";
import { MessageBody } from "./components/message-body";
import { canModerateChannel, canPostInChannel, canReadChannel, dmKeyFor, parseChannelRef } from "./policy";
import { fakeActor } from "../../../tests/helpers/actor";

const A = "0190f5a0-0000-7000-8000-00000000000a";
const B = "0190f5a0-0000-7000-8000-00000000000b";

const render = (body: string, mentions: Record<string, string> = {}) => renderToStaticMarkup(createElement(MessageBody, { body, mentions }));

describe("chat message rendering escapes everything a person types (XSS)", () => {
  const attacks = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    "[click](javascript:alert(1))",
    "[click](JaVaScRiPt:alert(1))",
    "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    'https://ok.example.com/"onmouseover="alert(1)',
    "```\n</pre><script>alert(1)</script>\n```",
    "**<svg onload=alert(1)>**",
    "`<iframe src=javascript:alert(1)>`",
    "> <a href='javascript:alert(1)'>quote</a>",
  ];
  for (const a of attacks) {
    it(`renders ${JSON.stringify(a).slice(0, 40)} as inert text`, () => {
      const html = render(a);
      // Only the renderer's own tags and attributes exist; everything typed is escaped text.
      for (const [, tag, attrs] of html.matchAll(/<\/?([a-z0-9]+)([^>]*)>/gi)) {
        expect(["div", "p", "strong", "em", "s", "code", "a", "span", "br", "blockquote", "ul", "li", "pre", "mark"]).toContain(tag.toLowerCase());
        for (const [, name] of attrs.matchAll(/\s([a-z-]+)=/gi)) expect(["class", "href", "target", "rel"]).toContain(name.toLowerCase());
      }
      expect(html).not.toMatch(/<(script|img|svg|iframe)/i);
      expect(html).not.toMatch(/href="(?!https?:\/\/|mailto:)/i);
      expect(html).not.toMatch(/href="(javascript|data):/i);
    });
  }

  it("only produces http(s) and mailto links", () => {
    expect(isSafeHref("https://portal.example.com/x")).toBe(true);
    expect(isSafeHref("mailto:ops@example.com")).toBe(true);
    expect(isSafeHref("javascript:alert(1)")).toBe(false);
    expect(isSafeHref("data:text/html,hi")).toBe(false);
    expect(isSafeHref("//evil.example.com")).toBe(false);
    const html = render("see [the PR](https://github.com/example-org/atlas-web/pull/412) and https://example.com/a.");
    expect(html).toContain('href="https://github.com/example-org/atlas-web/pull/412"');
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  it("supports the markdown subset", () => {
    const blocks = parseMessage("**Bold** and *it* and ~~old~~ and `code`\n\n- one\n- two\n\n> quoted\n\n```\nconst x = 1;\n```");
    expect(blocks.map((b) => b.t)).toEqual(["p", "list", "quote", "pre"]);
    const inl = parseInline("**Bold** and *it* and ~~old~~ and `code`");
    expect(inl.map((n) => n.t)).toEqual(["bold", "text", "italic", "text", "strike", "text", "code"]);
    expect(render("line one\nline two")).toContain("<br/>");
  });

  it("renders mentions from work names and never from the raw token", () => {
    const html = render(`ping <@${A}> please`, { [A]: "Ravi M" });
    expect(html).toContain("@Ravi M");
    expect(html).not.toContain(A);
    expect(render(`ping <@${B}>`)).toContain("@former colleague");
  });
});

describe("mentions", () => {
  it("parses distinct mention ids", () => {
    expect(parseMentionIds(`<@${A}> and <@${B}> and <@${A.toUpperCase()}>`)).toEqual([A, B]);
    expect(parseMentionIds("@Ravi M without a token")).toEqual([]);
  });
  it("round-trips the composer's @Name text", () => {
    const picked = new Map([["Ravi M", A], ["Ravi", B]]);
    const enc = encodeMentions("@Ravi M and @Ravi, not email@Ravi M", picked);
    expect(enc).toBe(`<@${A}> and <@${B}>, not email@Ravi M`);
    const dec = decodeMentions(enc, { [A]: "Ravi M", [B]: "Ravi" });
    expect(dec.text).toBe("@Ravi M and @Ravi, not email@Ravi M");
  });
  it("previews as plain text", () => {
    expect(plainPreview(`**Hi** <@${A}>, see [PR](https://x.example.com)`, (id) => (id === A ? "Ivy A" : undefined))).toBe("Hi @Ivy A, see PR");
  });
});

describe("reactions", () => {
  it("accepts single emoji only", () => {
    for (const e of ["👍", "❤️", "👍🏽", "👩‍💻", "🎉"]) expect(isValidReaction(e)).toBe(true);
    for (const e of ["", "a", "<b>", "1", "👍".repeat(9), "javascript:"]) expect(isValidReaction(e)).toBe(false);
  });
});

describe("channel policy (pure)", () => {
  const employee = { ...fakeActor("employee", { id: A }), teamIds: ["t1"] };
  const other = fakeActor("employee", { id: B });
  const manager = fakeActor("manager");
  it("project: members, owner and projects.manage", () => {
    const f = { kind: "project" as const, projectId: "p", ownerId: "owner", memberIds: [A] };
    expect(canReadChannel(employee, f)).toBe(true);
    expect(canReadChannel(other, f)).toBe(false);
    expect(canReadChannel(manager, f)).toBe(true);
    expect(canModerateChannel(employee, f)).toBe(false);
    expect(canModerateChannel(manager, f)).toBe(true);
    expect(canPostInChannel(employee, { ...f, archived: true })).toBe(false);
  });
  it("team: members only; dm: the two participants; read-only never posts", () => {
    expect(canReadChannel(employee, { kind: "team", teamId: "t1" })).toBe(true);
    expect(canReadChannel(manager, { kind: "team", teamId: "t1" })).toBe(false);
    const dm = { kind: "dm" as const, participantIds: dmKeyFor(A, B).split(":") };
    expect(canReadChannel(employee, dm) && canReadChannel(other, dm)).toBe(true);
    expect(canReadChannel(manager, dm)).toBe(false);
    expect(canModerateChannel(employee, dm)).toBe(false);
    expect(canPostInChannel(fakeActor("employee", { id: A, readOnly: true }), dm)).toBe(false);
  });
  it("parses channel refs strictly", () => {
    expect(parseChannelRef(`project:${A}`)).toEqual({ kind: "project", id: A });
    expect(parseChannelRef(`dm:${A}`)?.kind).toBe("dm");
    expect(parseChannelRef("project:../../etc")).toBeNull();
    expect(parseChannelRef(`evil:${A}`)).toBeNull();
    expect(dmKeyFor(B, A)).toBe(dmKeyFor(A, B));
  });
});
