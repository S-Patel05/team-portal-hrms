import "server-only";
/**
 * Demo kit assets (DEMO-01): the prebuilt the portal demo skeleton (engine + CSS + shell),
 * the brand fonts block, the config JSON Schema, and the canonical example used as the
 * few-shot exemplar. Read once from `src/modules/demos/kit/` (worker/scripts). The engine
 * block is never edited per demo; only #kw-fonts, #kw-config and #kw-views are replaced.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { JsonSchema } from "./json-schema";

const DIR = path.join(process.cwd(), "src", "modules", "demos", "kit");

export interface DemoKit {
  skeleton: string;
  fontsCss: string;
  schema: JsonSchema;
  exampleConfig: Record<string, unknown>;
  exampleViews: string;
  engineBlock: string;
}

let kit: Promise<DemoKit> | null = null;

export function loadDemoKit(): Promise<DemoKit> {
  kit ??= (async () => {
    const [skeleton, fontsCss, schema, example, views] = await Promise.all([
      readFile(path.join(DIR, "demo-skeleton.html"), "utf8"),
      readFile(path.join(DIR, "demo-fonts.css"), "utf8"),
      readFile(path.join(DIR, "demo-config.schema.json"), "utf8"),
      readFile(path.join(DIR, "example-config.json"), "utf8"),
      readFile(path.join(DIR, "example-views.txt"), "utf8"),
    ]);
    const engineBlock = scriptBlock(skeleton, "kw-engine");
    if (!engineBlock) throw new Error("Demo skeleton is missing #kw-engine");
    const { $schema: _s, ...exampleConfig } = JSON.parse(example) as Record<string, unknown>;
    return { skeleton, fontsCss, schema: JSON.parse(schema) as JsonSchema, exampleConfig, exampleViews: views, engineBlock };
  })().catch((err) => {
    kit = null;
    throw err;
  });
  return kit;
}

export function scriptBlock(html: string, id: string): string | null {
  return (html.match(new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`)) ?? [])[1] ?? null;
}

const CONFIG_RE = /(<script type="application\/json" id="kw-config">)[\s\S]*?(<\/script>)/;
const VIEWS_RE = /(<script id="kw-views">)[\s\S]*?(<\/script>)/;
const FONTS_MARK = "/*@@KW_FONTS@@*/";

/** Pure string surgery on the skeleton (port of the kit's assemble-demo.mjs). */
export function assembleDemo({ skeletonHtml, config, viewsJs = "", fontsCss = "" }: { skeletonHtml: string; config: unknown; viewsJs?: string; fontsCss?: string }): string {
  if (!CONFIG_RE.test(skeletonHtml) || !VIEWS_RE.test(skeletonHtml) || !skeletonHtml.includes(FONTS_MARK)) {
    throw new Error("Skeleton is missing #kw-config, #kw-views or the fonts marker");
  }
  // Escaping "<" keeps any "</script>" or "<!--" inside string values from closing the JSON block.
  const json = JSON.stringify(config).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  if (/<\/script|<!--/i.test(viewsJs)) throw new Error('Custom views must not contain "</script" or "<!--"');
  if (/<\/style/i.test(fontsCss)) throw new Error('Fonts css must not contain "</style"');
  return skeletonHtml
    .replace(CONFIG_RE, (_, a: string, b: string) => `${a}\n${json}\n${b}`)
    .replace(VIEWS_RE, (_, a: string, b: string) => `${a}\n${viewsJs.trim()}\n${b}`)
    .replace(FONTS_MARK, () => fontsCss.trim());
}
