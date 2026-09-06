/**
 * Tolerate well-formed arguments that arrived wearing quotes.
 *
 * THE PROBLEM. Kirei advertises correct, fully-typed JSON Schema for all ~278
 * tools — `create_quote.line_items` is a typed array with minItems, and
 * `expiry_days` is an integer. Some MCP clients nonetheless serialise every
 * argument as a string, so the server receives
 *
 *     line_items: "[{\"name\":\"Roof\",\"unit_price\":25140}]"
 *     expiry_days: "14"
 *
 * and Zod rejects both ("Expected array, received string"). 94 of the 278 tools
 * take an array or a number, including create_quote, create_invoice,
 * send_quote_email and create_task — i.e. the ones that write money.
 *
 * WHY HERE AND NOT IN THE SHAPE. The obvious fix is to wrap each field in
 * `z.preprocess`. That rewrites the Zod shape the JSON Schema is generated
 * from, so the thing every well-behaved client depends on becomes collateral
 * in a fix aimed at misbehaving ones. (Measured against the installed
 * zod-to-json-schema, preprocess happens to render identically — but "happens
 * to" is the operative phrase, and it would need re-proving on every upgrade.)
 * Coercing the incoming VALUES instead leaves the shape object untouched, so
 * the advertised schema cannot move: it is guaranteed by construction rather
 * than by a passing test.
 *
 * THE SAFETY RULE, which is the whole design:
 *
 *   Only ever coerce a field the schema DECLARES as array / object / number,
 *   and only substitute the parsed value if it actually matches that
 *   declaration.
 *
 * A blanket "numeric-looking strings become numbers" rule would silently
 * corrupt real data — phone numbers, postcodes, ABNs and invoice numbers are
 * legitimately strings, and `"0400123456"` must survive as typed. Turning a
 * confusing error message into a wrong phone number would be a far worse bug
 * than the one being fixed.
 *
 * Anything uncertain is passed through untouched so the normal Zod error still
 * fires. This layer never throws and never rejects: it can only ever turn a
 * request that was going to fail into one that succeeds.
 */

import type { z } from "zod";

/** Wrappers that carry an inner schema we should look through. */
const OPTIONALISH = new Set([
  "ZodOptional", "ZodNullable", "ZodDefault", "ZodReadonly", "ZodBranded", "ZodCatch",
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyZod = any;

/** Unwrap optional/nullable/default/effects/pipeline to the underlying schema. */
function unwrap(t: AnyZod, depth = 0): AnyZod {
  if (!t?._def || depth > 10) return t;
  const n = t._def.typeName;
  if (OPTIONALISH.has(n)) return unwrap(t._def.innerType, depth + 1);
  if (n === "ZodEffects") return unwrap(t._def.schema, depth + 1);
  if (n === "ZodPipeline") return unwrap(t._def.in, depth + 1);
  if (n === "ZodLazy") {
    try { return unwrap(t._def.getter(), depth + 1); } catch { return t; }
  }
  return t;
}

/** What a field declares, when it is something a JSON string could stand in for. */
export type DeclaredKind = "array" | "object" | "number" | null;

/**
 * The kind this field declares, or null for "leave it alone".
 *
 * Unions need care in both directions. A nullable number renders as
 * `anyOf: [integer, null]` — several real money fields look like this
 * (`set_member_rate.hourly_rate`, `update_settings.platform_fee_percent`), and
 * missing them would leave exactly the fields this fix exists for still broken.
 * But a union that includes a STRING member is a deliberate either/or:
 * `create_content_brand.services` is documented "List, or a comma-separated
 * string", so parsing it would attack a real API contract. Hence: coerce only
 * when every non-null member agrees on one kind.
 */
export function declaredKind(t: AnyZod): DeclaredKind {
  const base = unwrap(t);
  const n = base?._def?.typeName;
  if (n === "ZodArray" || n === "ZodTuple" || n === "ZodSet") return "array";
  if (n === "ZodObject" || n === "ZodRecord" || n === "ZodMap") return "object";
  if (n === "ZodNumber" || n === "ZodBigInt") return "number";
  if (n === "ZodUnion" || n === "ZodDiscriminatedUnion") {
    const opts: AnyZod[] = n === "ZodUnion"
      ? base._def.options
      : [...base._def.options.values()];
    const kinds = new Set<DeclaredKind>();
    for (const o of opts) {
      const un = unwrap(o)?._def?.typeName;
      if (un === "ZodNull" || un === "ZodUndefined") continue; // nullable sugar
      const k = declaredKind(o);
      if (k === null) return null; // a string member makes it ambiguous
      kinds.add(k);
    }
    return kinds.size === 1 ? [...kinds][0]! : null;
  }
  return null; // strings, enums, booleans, literals, unknown, any
}

/** Strict enough that "1e400" (Infinity) and "" never sneak through. */
const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

const isPlainObject = (v: unknown): boolean =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Coerce one string. Returns the ORIGINAL on any doubt whatsoever. */
function coerceValue(value: string, kind: Exclude<DeclaredKind, null>): unknown {
  const s = value.trim();

  if (kind === "number") {
    if (s === "" || !NUMERIC.test(s)) return value;
    const n = Number(s);
    return Number.isFinite(n) ? n : value;
  }

  if (!(s.startsWith("[") || s.startsWith("{"))) return value;
  let parsed: unknown;
  try { parsed = JSON.parse(s); } catch { return value; }

  // Substitute only if the parsed value matches what was DECLARED. Handing an
  // object to a field declaring an array would just produce a more confusing
  // error than the honest "Expected array, received string".
  if (kind === "array" && !Array.isArray(parsed)) return value;
  if (kind === "object" && !isPlainObject(parsed)) return value;
  return parsed;
}

/**
 * Coerce top-level arguments against a tool's Zod shape.
 *
 * Returns the SAME object by identity when nothing changed, so callers can
 * skip work cheaply. Only top-level arguments are considered — nested values
 * inside an already-parsed array are the client's own business, and Zod
 * validates them properly once the outer shape is right.
 */
export function coerceArgs(
  shape: z.ZodRawShape | undefined,
  args: unknown,
): unknown {
  if (!shape || !isPlainObject(args)) return args;
  const src = args as Record<string, unknown>;
  let out: Record<string, unknown> | null = null;

  for (const [key, value] of Object.entries(src)) {
    if (typeof value !== "string") continue;
    if (!Object.prototype.hasOwnProperty.call(shape, key)) continue;
    let kind: DeclaredKind;
    try { kind = declaredKind(shape[key]); } catch { kind = null; }
    if (!kind) continue;
    const next = coerceValue(value, kind);
    if (next === value) continue;
    if (!out) out = { ...src };
    out[key] = next;
  }
  return out ?? args;
}

/** Look a tool up by name and return something carrying its shape. */
export type ShapeLookup = (name: string) => { shape?: z.ZodRawShape } | undefined;

/**
 * Rewrite a JSON-RPC body, single or batch. Only `tools/call` is touched —
 * `tools/list`, `initialize` and everything else pass through by identity.
 */
export function coerceRpcBody(body: unknown, lookup: ShapeLookup): unknown {
  if (Array.isArray(body)) {
    let changed = false;
    const next = body.map((m) => {
      const c = coerceOne(m, lookup);
      if (c !== m) changed = true;
      return c;
    });
    return changed ? next : body;
  }
  return coerceOne(body, lookup);
}

function coerceOne(msg: unknown, lookup: ShapeLookup): unknown {
  if (!isPlainObject(msg)) return msg;
  const m = msg as Record<string, unknown>;
  if (m.method !== "tools/call") return msg;
  if (!isPlainObject(m.params)) return msg;
  const params = m.params as Record<string, unknown>;
  if (typeof params.name !== "string") return msg;

  let spec: { shape?: z.ZodRawShape } | undefined;
  try { spec = lookup(params.name); } catch { return msg; }
  if (!spec?.shape) return msg;

  const coerced = coerceArgs(spec.shape, params.arguments);
  if (coerced === params.arguments) return msg;
  return { ...m, params: { ...params, arguments: coerced } };
}
