import { describe, expect, it } from "vitest";
import { sanitizeSvg, svgDataUrl, SvgRejected } from "./svg-sanitize";

const wrap = (inner: string, attrs = 'id="kwd-1" width="100%" viewBox="0 0 320.5 120" style="max-width: 320.5px;"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`;

describe("sanitizeSvg (diagram defence in depth)", () => {
  it("keeps drawing markup, gives the root an intrinsic size and drops Mermaid's 100% width", () => {
    const out = sanitizeSvg(wrap('<style>#kwd-1 .node rect{fill:#F2EEE6}</style><g><rect width="10" height="10" marker-end="url(#kwd-1_arrow)"/><text>Order received</text></g>'));
    expect(out.width).toBe(321);
    expect(out.height).toBe(120);
    expect(out.svg).toMatch(/^<svg width="321" height="120"/);
    expect(out.svg).not.toContain('width="100%"');
    expect(out.svg).not.toContain("max-width");
    expect(out.svg).toContain("<text>Order received</text>");
    expect(out.svg).toContain('marker-end="url(#kwd-1_arrow)"');
  });

  it("removes scripts, foreign content, animation and embedded documents", () => {
    const out = sanitizeSvg(
      wrap(
        '<script>alert(1)</script><script href="x.js"/><foreignObject><div>html</div></foreignObject><animate attributeName="href" to="javascript:alert(1)"/><set attributeName="x"/><image href="https://evil.test/p.png"/><iframe src="x"></iframe><text>ok</text>',
      ),
    ).svg;
    for (const s of ["<script", "foreignObject", "<animate", "<set", "<image", "<iframe", "evil.test"]) expect(out).not.toContain(s);
    expect(out).toContain("<text>ok</text>");
  });

  it("removes event handlers and external links, keeps same-document references", () => {
    const out = sanitizeSvg(wrap('<g onclick="alert(1)" onload=alert(2)><a href="https://evil.test"><text>x</text></a><use xlink:href="#shape"/><a href="#node-1"><text>y</text></a></g>')).svg;
    expect(out).not.toMatch(/onclick|onload|evil\.test/);
    expect(out).toContain('xlink:href="#shape"');
    expect(out).toContain('href="#node-1"');
  });

  it("neutralises external CSS: @import and url() to anything but #ids", () => {
    const out = sanitizeSvg(wrap("<style>@import url(https://evil.test/a.css); .a{background:url(https://evil.test/b.png)} .b{fill:url(#grad)} .c{width:expression(alert(1))}</style>")).svg;
    expect(out).not.toContain("evil.test");
    expect(out).not.toContain("@import");
    expect(out).toContain("url(#grad)");
    expect(out).not.toMatch(/expression\s*\(/);
  });

  it("rejects what it cannot make safe", () => {
    expect(() => sanitizeSvg("<div>not svg</div>")).toThrow(SvgRejected);
    expect(() => sanitizeSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>')).toThrow(SvgRejected);
    expect(() => sanitizeSvg(wrap('<text style="behavior:url(javascript:alert(1))">x</text>'.replace("url(", "u rl(")))).toThrow(SvgRejected);
    expect(() => sanitizeSvg(wrap(`<text>${"x".repeat(1_600_000)}</text>`))).toThrow(/too large/);
  });

  it("encodes a data: URL for <img> use", () => {
    expect(svgDataUrl("<svg/>")).toBe(`data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`);
  });
});
