/**
 * Tests for the MCP argument coercion layer.
 *
 * The bug being fixed: some clients serialise every argument as a string, so
 * `create_quote` received `line_items: "[{...}]"` and Zod rejected it with
 * "Expected array, received string". 94 of 278 tools take an array or number.
 *
 * The tests that matter most here are the NEGATIVE ones. Making stringified
 * arrays work is easy; doing it without turning a customer's phone number into
 * a float is the actual engineering. Every "must NOT be coerced" case below
 * corresponds to a real field in the registry.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { coerceArgs, coerceRpcBody, declaredKind } from "./coerce";

/** The real create_quote shape, copied from register-tools.ts. */
const quoteShape = {
  customer_id: z.string().uuid(),
  line_items: z.array(z.object({
    name: z.string(), description: z.string().optional(), quantity: z.number().optional(),
    unit_price: z.number(), tax_rate: z.number().optional(), discount_percent: z.number().optional(),
  })).min(1),
  expiry_days: z.number().int().optional(),
  notes: z.string().optional(),
};

describe("declaredKind", () => {
  it("sees through optional, nullable and default wrappers", () => {
    expect(declaredKind(z.array(z.string()).optional())).toBe("array");
    expect(declaredKind(z.number().nullable())).toBe("number");
    expect(declaredKind(z.number().int().default(30))).toBe("number");
    expect(declaredKind(z.array(z.string()).optional().nullable())).toBe("array");
  });

  it("treats a nullable number union as a number — real money fields look like this", () => {
    // set_member_rate.hourly_rate, update_settings.platform_fee_percent
    expect(declaredKind(z.union([z.number(), z.null()]))).toBe("number");
  });

  it("refuses a union that also accepts a string — that is a documented either/or", () => {
    // create_content_brand.services: "List, or a comma-separated string".
    // Parsing it would attack the API contract, not rescue it.
    expect(declaredKind(z.union([z.array(z.string()), z.string()]))).toBeNull();
  });

  it("leaves ordinary scalars alone", () => {
    expect(declaredKind(z.string())).toBeNull();
    expect(declaredKind(z.boolean())).toBeNull();
    expect(declaredKind(z.enum(["a", "b"]))).toBeNull();
  });
});

describe("coerceArgs — the reported bug", () => {
  it("parses a stringified line_items array", () => {
    const out = coerceArgs(quoteShape, {
      customer_id: "c1",
      line_items: '[{"name":"Unit 2 roof","unit_price":25140}]',
      expiry_days: "14",
    }) as Record<string, unknown>;
    expect(Array.isArray(out.line_items)).toBe(true);
    expect(out.line_items).toEqual([{ name: "Unit 2 roof", unit_price: 25140 }]);
    expect(out.expiry_days).toBe(14);
  });

  it("validates cleanly afterwards — the end the user actually cares about", () => {
    const coerced = coerceArgs(quoteShape, {
      customer_id: "3f1a2b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b",
      line_items: '[{"name":"Roof","unit_price":100}]',
      expiry_days: "14",
    });
    expect(z.object(quoteShape).safeParse(coerced).success).toBe(true);
  });

  it("leaves already-correct arguments untouched, by identity", () => {
    const args = { customer_id: "c1", line_items: [{ name: "x", unit_price: 1 }] };
    expect(coerceArgs(quoteShape, args)).toBe(args);
  });
});

describe("coerceArgs — data that must NOT be touched", () => {
  const contactShape = {
    phone: z.string().optional(),
    postcode: z.string().optional(),
    abn: z.string().optional(),
    template_id: z.string().nullable().optional(),
    name: z.string(),
  };

  it("never turns a numeric-looking STRING field into a number", () => {
    const args = {
      name: "Susan", phone: "0400123456", postcode: "2000", abn: "51824753556",
      template_id: "12345",
    };
    const out = coerceArgs(contactShape, args) as Record<string, unknown>;
    expect(out).toBe(args); // identity: nothing changed at all
    expect(out.phone).toBe("0400123456");   // NOT 400123456
    expect(out.postcode).toBe("2000");      // NOT 2000 the number
    expect(out.abn).toBe("51824753556");
    expect(out.template_id).toBe("12345");
  });

  it("ignores fields the shape does not declare", () => {
    const args = { unknown_field: '["a","b"]', name: "x" };
    expect(coerceArgs(contactShape, args)).toBe(args);
  });

  it("passes malformed JSON through so the real Zod error still fires", () => {
    const out = coerceArgs(quoteShape, { line_items: "[{oops" }) as Record<string, unknown>;
    expect(out.line_items).toBe("[{oops");
    const res = z.object(quoteShape).safeParse(out);
    expect(res.success).toBe(false);
    expect(JSON.stringify(res)).toContain("Expected array, received string");
  });

  it("will not substitute a parsed value of the wrong shape", () => {
    // Declares an array; the string parses to an object. Handing that over
    // would produce a more confusing error than the honest one.
    const out = coerceArgs(quoteShape, { line_items: '{"name":"x"}' }) as Record<string, unknown>;
    expect(out.line_items).toBe('{"name":"x"}');
  });

  it("rejects numeric strings that are not finite numbers", () => {
    const out = coerceArgs({ n: z.number() }, { n: "1e400" }) as Record<string, unknown>;
    expect(out.n).toBe("1e400");
    expect(coerceArgs({ n: z.number() }, { n: "" })).toEqual({ n: "" });
    expect(coerceArgs({ n: z.number() }, { n: "12abc" })).toEqual({ n: "12abc" });
  });
});

describe("coerceRpcBody", () => {
  const lookup = (name: string) => (name === "create_quote" ? { shape: quoteShape } : undefined);

  it("coerces a tools/call body", () => {
    const body = {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "create_quote", arguments: { line_items: '[{"name":"a","unit_price":1}]' } },
    };
    const out = coerceRpcBody(body, lookup) as typeof body;
    expect(Array.isArray(out.params.arguments.line_items as unknown)).toBe(true);
  });

  it("leaves tools/list and other methods completely alone", () => {
    for (const method of ["tools/list", "initialize", "ping"]) {
      const body = { jsonrpc: "2.0", id: 1, method, params: {} };
      expect(coerceRpcBody(body, lookup)).toBe(body);
    }
  });

  it("handles a JSON-RPC batch", () => {
    const body = [
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { jsonrpc: "2.0", id: 2, method: "tools/call",
        params: { name: "create_quote", arguments: { expiry_days: "7" } } },
    ];
    const out = coerceRpcBody(body, lookup) as Array<{
      params: { arguments: Record<string, unknown> };
    }>;
    expect(out[1]!.params.arguments.expiry_days).toBe(7);
  });

  it("passes an unknown tool through untouched", () => {
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "no_such_tool", arguments: { x: "[1]" } } };
    expect(coerceRpcBody(body, lookup)).toBe(body);
  });

  it("never throws on junk", () => {
    for (const junk of [null, undefined, 42, "str", [], {}, { method: "tools/call" }]) {
      expect(() => coerceRpcBody(junk, lookup)).not.toThrow();
    }
  });
});

describe("the real registry", () => {
  it("classifies the live create_quote shape correctly", async () => {
    const { TOOL_SPECS_BY_NAME } = await import("./collect");
    const spec = TOOL_SPECS_BY_NAME["create_quote"];
    expect(spec).toBeTruthy();
    expect(declaredKind(spec.shape.line_items)).toBe("array");
    expect(declaredKind(spec.shape.expiry_days)).toBe("number");
    expect(declaredKind(spec.shape.customer_id)).toBeNull(); // uuid string
    expect(declaredKind(spec.shape.notes)).toBeNull();
  });
});
