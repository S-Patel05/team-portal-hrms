/**
 * Minimal JSON Schema (draft 2020-12 subset) validator for the demo config contract.
 * Supports exactly the keywords `kit/demo-config.schema.json` uses — type, enum, const,
 * pattern, min/maxLength, minimum, maximum, exclusiveMinimum, items, min/maxItems,
 * uniqueItems, properties, required, additionalProperties, propertyNames,
 * min/maxProperties, local $ref, allOf, anyOf, oneOf, not, if/then/else. `format` and annotations are
 * ignored. Pure. The demo pipeline validates with Ajv 2020 (`validate.ts`, like the kit validator); this
 * dependency-free subset is kept for its unit tests and for any browser-side preview check.
 */
export type JsonSchema = Record<string, unknown>;

export interface SchemaError {
  path: string;
  message: string;
}

const typeOf = (v: unknown): string => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
};

const matchesType = (v: unknown, t: string) => {
  const actual = typeOf(v);
  return actual === t || (t === "number" && actual === "integer");
};

const regexCache = new Map<string, RegExp>();
const re = (p: string) => {
  let r = regexCache.get(p);
  if (!r) {
    r = new RegExp(p, "u");
    regexCache.set(p, r);
  }
  return r;
};

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function compileSchema(root: JsonSchema) {
  const resolve = (ref: string): JsonSchema => {
    if (!ref.startsWith("#/")) throw new Error(`Unsupported $ref ${ref}`);
    let node: unknown = root;
    for (const part of ref.slice(2).split("/")) node = (node as Record<string, unknown>)[part.replace(/~1/g, "/").replace(/~0/g, "~")];
    if (!node || typeof node !== "object") throw new Error(`Unresolved $ref ${ref}`);
    return node as JsonSchema;
  };

  function validate(schema: JsonSchema | boolean, value: unknown, path: string, errors: SchemaError[]): void {
    if (schema === true) return;
    if (schema === false) {
      errors.push({ path, message: "is not allowed" });
      return;
    }
    const s = schema;
    if (typeof s.$ref === "string") validate(resolve(s.$ref), value, path, errors);
    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? (s.type as string[]) : [s.type as string];
      if (!types.some((t) => matchesType(value, t))) {
        errors.push({ path, message: `must be ${types.join(" or ")}` });
        return;
      }
    }
    if (Array.isArray(s.enum) && !s.enum.some((e) => deepEqual(e, value))) errors.push({ path, message: `must be one of ${(s.enum as unknown[]).map(String).join(", ")}` });
    if ("const" in s && !deepEqual(s.const, value)) errors.push({ path, message: `must equal ${JSON.stringify(s.const)}` });

    if (typeof value === "string") {
      if (typeof s.minLength === "number" && [...value].length < s.minLength) errors.push({ path, message: `must have at least ${s.minLength} characters` });
      if (typeof s.maxLength === "number" && [...value].length > s.maxLength) errors.push({ path, message: `must have at most ${s.maxLength} characters` });
      if (typeof s.pattern === "string" && !re(s.pattern).test(value)) errors.push({ path, message: `must match pattern ${s.pattern}` });
    }
    if (typeof value === "number") {
      if (typeof s.minimum === "number" && value < s.minimum) errors.push({ path, message: `must be >= ${s.minimum}` });
      if (typeof s.maximum === "number" && value > s.maximum) errors.push({ path, message: `must be <= ${s.maximum}` });
      if (typeof s.exclusiveMinimum === "number" && value <= s.exclusiveMinimum) errors.push({ path, message: `must be > ${s.exclusiveMinimum}` });
    }
    if (Array.isArray(value)) {
      if (typeof s.minItems === "number" && value.length < s.minItems) errors.push({ path, message: `must have at least ${s.minItems} items` });
      if (typeof s.maxItems === "number" && value.length > s.maxItems) errors.push({ path, message: `must have at most ${s.maxItems} items` });
      if (s.uniqueItems === true && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) errors.push({ path, message: "must not contain duplicates" });
      if (s.items !== undefined) value.forEach((v, i) => validate(s.items as JsonSchema, v, `${path}/${i}`, errors));
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj);
      const props = (s.properties ?? {}) as Record<string, JsonSchema>;
      if (Array.isArray(s.required)) for (const k of s.required as string[]) if (!(k in obj)) errors.push({ path, message: `must have property ${k}` });
      if (typeof s.minProperties === "number" && keys.length < s.minProperties) errors.push({ path, message: `must have at least ${s.minProperties} properties` });
      if (typeof s.maxProperties === "number" && keys.length > s.maxProperties) errors.push({ path, message: `must have at most ${s.maxProperties} properties` });
      if (s.propertyNames !== undefined) for (const k of keys) validate(s.propertyNames as JsonSchema, k, `${path}/${k}`, errors);
      for (const k of keys) {
        if (k in props) validate(props[k], obj[k], `${path}/${k}`, errors);
        else if (s.additionalProperties === false) errors.push({ path, message: `must not have additional property ${k}` });
        else if (s.additionalProperties && typeof s.additionalProperties === "object") validate(s.additionalProperties as JsonSchema, obj[k], `${path}/${k}`, errors);
      }
    }
    if (Array.isArray(s.allOf)) for (const sub of s.allOf as JsonSchema[]) validate(sub, value, path, errors);
    if (Array.isArray(s.anyOf)) {
      const ok = (s.anyOf as JsonSchema[]).some((sub) => {
        const e: SchemaError[] = [];
        validate(sub, value, path, e);
        return e.length === 0;
      });
      if (!ok) errors.push({ path, message: "must match one of the allowed shapes" });
    }
    if (Array.isArray(s.oneOf)) {
      const results = (s.oneOf as JsonSchema[]).map((sub) => {
        const e: SchemaError[] = [];
        validate(sub, value, path, e);
        return e;
      });
      const passing = results.filter((e) => e.length === 0).length;
      if (passing !== 1) {
        // Report the closest alternative's errors so the model gets actionable feedback.
        const best = results.reduce((a, b) => (b.length < a.length ? b : a), results[0] ?? []);
        if (passing === 0 && best.length) errors.push(...best.slice(0, 3));
        else errors.push({ path, message: passing === 0 ? "must match exactly one allowed shape" : "matches more than one allowed shape" });
      }
    }
    if (s.not !== undefined) {
      const e: SchemaError[] = [];
      validate(s.not as JsonSchema, value, path, e);
      if (e.length === 0) errors.push({ path, message: "matches a forbidden pattern" });
    }
    if (s.if !== undefined) {
      const e: SchemaError[] = [];
      validate(s.if as JsonSchema, value, path, e);
      if (e.length === 0 && s.then !== undefined) validate(s.then as JsonSchema, value, path, errors);
      if (e.length !== 0 && s.else !== undefined) validate(s.else as JsonSchema, value, path, errors);
    }
  }

  return (value: unknown): SchemaError[] => {
    const errors: SchemaError[] = [];
    validate(root, value, "", errors);
    return errors;
  };
}
