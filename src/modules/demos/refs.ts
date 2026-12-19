/**
 * Referential checks on a demo config (port of the kit validator's `refChecks`, rules
 * identical). Returns blocking problems; pushes non-blocking warnings into `warn`. Pure.
 */
import type { DemoConfig } from "./config";

/**
 * Client-facing tier names = the document's version names, copied exactly as the manager set them, at most 40
 * characters like every version name (demo-config schema); the switcher shortens names over 20 characters for
 * display only and keeps the full name as its tooltip. No word is forced or refused (user decision
 * 2026-11-24: professional names, never a word list): "Essential", "Connect your tools", "Basic" all pass. Only
 * empty and over-long names are refused.
 */
export const TIER_NAME_MAX_CHARS = 40;

/**
 * The demo-config id for a scope-set tier key (schema `$defs/id`: a lowercase letter first, then letters, digits
 * and dashes). Stable and idempotent, and the deterministic fixture's own id normalisation leaves it unchanged,
 * so the prompt, the fixture and the server-side name stamping all agree on the same id.
 */
export function demoTierId(key: string): string {
  let id = key.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!/^[a-z]/.test(id)) id = `t-${id}`;
  return id.slice(0, 30).replace(/-+$/, "") || "tier";
}

/** Why `name` cannot be a client-facing tier name, or null when it is fine. Pure; shared with the request path. */
export function tierNameProblem(name: string): string | null {
  const n = name.trim().replace(/\s+/g, " ");
  if (!n) return "a tier needs a client-facing name";
  if (n.length > TIER_NAME_MAX_CHARS) return `"${n}" is longer than ${TIER_NAME_MAX_CHARS} characters`;
  return null;
}

const BUILTIN_ICONS = ["home", "calendar", "receipt", "chart", "users", "box", "clock", "file", "settings", "lock", "search", "check", "plus", "up", "down", "updown", "info"];

type AnyRec = Record<string, unknown>;

export function refChecks(c: DemoConfig, viewIds: string[], warn: string[]): string[] {
  const out: string[] = [];
  const mods = c.modules ?? [];
  const ids = new Set(mods.map((m) => m.id));
  const roles = new Set((c.roles ?? []).map((r) => r.id));
  const tiers = new Set((c.tiers ?? []).map((t) => t.id));
  const ds = Object.keys(c.datasets ?? {});
  const reqs = new Set(Object.keys(c.requirements ?? {}));
  const used = new Set<string>();
  const icons = new Set([...BUILTIN_ICONS, ...Object.keys(c.icons ?? {})]);
  const arr = (v: unknown): string[] => (v == null ? [] : Array.isArray(v) ? (v as string[]) : String(v).split(/\s+/).filter(Boolean));
  const need = (ok: unknown, msg: string) => {
    if (!ok) out.push(msg);
  };
  const reqRef = (v: unknown, where: string) =>
    arr(v).forEach((id) => {
      used.add(id);
      need(reqs.has(id), `${where}: requirement ${id} is not in requirements`);
    });
  const roleRef = (v: unknown, where: string) => ((v as string[] | undefined) ?? []).forEach((r) => need(roles.has(r), `${where}: unknown role ${r}`));

  need(!c.defaultRole || roles.has(c.defaultRole), `defaultRole ${c.defaultRole} unknown`);
  need(!c.defaultTier || tiers.has(c.defaultTier), `defaultTier ${c.defaultTier} unknown`);
  need(!c.meta?.tier || c.meta.tier === c.defaultTier, "meta.tier must equal defaultTier");
  (c.tiers ?? []).forEach((t) => {
    const problem = tierNameProblem(t.name ?? "");
    need(!problem, `tier ${t.id}: ${problem}`);
  });
  (c.tiers ?? []).forEach((t) => t.modules.forEach((m) => need(ids.has(m), `tier ${t.id}: unknown module ${m}`)));
  mods.forEach((m) => need((c.tiers ?? []).some((t) => t.modules.includes(m.id)), `module ${m.id} is in no tier`));
  (c.roles ?? []).forEach((r) => {
    need(!r.home || ids.has(r.home), `role ${r.id}: unknown home ${r.home}`);
    Object.keys(r.scope ?? {}).forEach((d) => need(ds.includes(d), `role ${r.id}: scope on unknown dataset ${d}`));
  });
  Object.entries(c.datasets ?? {}).forEach(([name, d], i) =>
    Object.entries(d.generate?.fields ?? {}).forEach(([k, f]) => {
      const ref = (f as AnyRec).ref;
      if (typeof ref === "string") {
        const src = ref.split(".")[0];
        need(ds.indexOf(src) > -1 && ds.indexOf(src) < i, `dataset ${name}.${k}: ref ${ref} must point at a dataset declared earlier`);
      }
    }),
  );
  mods.forEach((m) => {
    const w = `module ${m.id}`;
    need(!m.icon || icons.has(m.icon), `${w}: unknown icon ${m.icon}`);
    need(!m.parent || ids.has(m.parent), `${w}: unknown parent ${m.parent}`);
    roleRef(m.roles, w);
    reqRef(m.reqs, w);
    (m.actions ?? []).forEach((a) => {
      need(ids.has(a.route as string), `${w}: action route ${String(a.route)} unknown`);
      roleRef(a.roles, w);
      need(!a.icon || icons.has(a.icon as string), `${w}: unknown icon ${String(a.icon)}`);
    });
    need((m.actions ?? []).filter((a) => a.primary).length <= 1, `${w}: more than one primary action`);
    if (!arr(m.reqs).length && !(m.blocks ?? []).some((b) => b.req)) warn.push(`${w}: no requirement IDs, so the hotspot overlay shows nothing here`);
    if (m.nav !== false && !m.blurb && (c.tiers ?? []).some((t) => !t.modules.includes(m.id))) warn.push(`${w}: locked in some tier but has no blurb for its lock card`);
    (m.blocks ?? []).forEach((b, i) => {
      const bw = `${w} block ${i} (${String(b.type)})`;
      roleRef(b.roles, bw);
      reqRef(b.req, bw);
      ((b.tiers as string[] | undefined) ?? []).forEach((t) => need(tiers.has(t), `${bw}: unknown tier ${t}`));
      const items = (b.items as AnyRec[] | undefined) ?? [];
      const dsets = [b.dataset, ...items.map((x) => x.dataset)].filter(Boolean) as string[];
      dsets.forEach((d) => need(ds.includes(d), `${bw}: unknown dataset ${d}`));
      items.forEach((x) => reqRef(x.req, bw));
      ((b.columns as AnyRec[] | undefined) ?? []).forEach((x) => reqRef(x.req, bw));
      ((b.fields as AnyRec[] | undefined) ?? []).forEach((f) => {
        reqRef(f.req, bw);
        if (typeof f.optionsFrom === "string") need(ds.includes(f.optionsFrom.split(".")[0]), `${bw}: optionsFrom ${f.optionsFrom} unknown`);
        need(f.type !== "select" || f.options || f.optionsFrom, `${bw}: select ${String(f.key)} has no options`);
      });
      (["then", "cancel"] as const).forEach((k) => need(!b[k] || ids.has(b[k] as string), `${bw}: ${k} route ${String(b[k])} unknown`));
      need(!b.headAction || ids.has((b.headAction as AnyRec).route as string), `${bw}: headAction route unknown`);
      ((b.actions as AnyRec[] | undefined) ?? []).forEach((a) => roleRef(a.roles, bw));
      if (b.type === "custom") need(viewIds.includes(b.view as string), `${bw}: view ${String(b.view)} is not registered in #kw-views`);
      if (b.type === "chart") need(Boolean(b.labels || b.dataset), `${bw}: needs labels+series or a dataset`);
      if (b.type === "chart" && b.dataset) need(Boolean(b.groupBy || b.byDate), `${bw}: dataset charts need groupBy or byDate`);
    });
  });
  reqs.forEach((id) => {
    if (!used.has(id)) warn.push(`requirement ${id} is listed but never shown`);
  });
  return out;
}

/** Extra rule (DEMO-01): every requirement ID in the demo must exist in the spec version. */
export function unknownSpecIds(c: DemoConfig, specKeys: ReadonlySet<string>): string[] {
  return Object.keys(c.requirements ?? {}).filter((k) => !specKeys.has(k));
}
