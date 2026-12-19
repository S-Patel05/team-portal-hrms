/**
 * OpenAI strict JSON-schema mode requires every property to be listed in `required` and every
 * object to set `additionalProperties: false`. The engine's schemas are written for Anthropic's
 * structured outputs, where a property may be optional. To keep structured output working
 * when a call fails over to OpenAI, optional properties are sent as required-and-nullable and
 * the nulls the model fills in for them are removed again from the answer, so the caller's
 * zod validator sees the same shape it would get from Anthropic. Pure; unit-tested.
 */
type Schema = Record<string, unknown>;

export function toStrictSchema(schema: Schema): Schema {
  return strict(schema);
}

function strict(s: Schema): Schema {
  if (!s || typeof s !== "object") return s;
  const out: Schema = { ...s };
  if (s.type === "object" || s.properties) {
    const props = (s.properties ?? {}) as Record<string, Schema>;
    const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
    const next: Record<string, Schema> = {};
    for (const [k, v] of Object.entries(props)) {
      const converted = strict(v);
      next[k] = required.has(k) ? converted : nullable(converted);
    }
    out.properties = next;
    out.required = Object.keys(props);
    out.additionalProperties = false;
  }
  if (s.items && typeof s.items === "object") out.items = strict(s.items as Schema);
  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    if (Array.isArray(s[key])) out[key] = (s[key] as Schema[]).map(strict);
  }
  return out;
}

function nullable(s: Schema): Schema {
  if (Array.isArray(s.type)) return (s.type as string[]).includes("null") ? s : { ...s, type: [...(s.type as string[]), "null"] };
  if (typeof s.type === "string") {
    const next: Schema = { ...s, type: [s.type, "null"] };
    if (Array.isArray(s.enum) && !(s.enum as unknown[]).includes(null)) next.enum = [...(s.enum as unknown[]), null];
    return next;
  }
  if (Array.isArray(s.anyOf)) return { ...s, anyOf: [...(s.anyOf as Schema[]), { type: "null" }] };
  return { anyOf: [s, { type: "null" }] };
}

/** Remove `null` values the strict schema forced into properties that were optional in the original. */
export function dropOptionalNulls(value: unknown, schema: Schema): unknown {
  if (Array.isArray(value)) {
    const items = (schema?.items ?? {}) as Schema;
    return value.map((v) => dropOptionalNulls(v, items));
  }
  if (value && typeof value === "object" && schema && typeof schema === "object") {
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null && !required.has(k) && k in props) continue;
      out[k] = k in props ? dropOptionalNulls(v, props[k]) : v;
    }
    return out;
  }
  return value;
}
