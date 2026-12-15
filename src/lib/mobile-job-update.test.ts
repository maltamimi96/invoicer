import { describe, expect, it, vi } from "vitest";
import { setWorkerNotes, setWorkOrderStatus } from "../../mobile/src/lib/jobs";

const api = vi.hoisted(() => {
  const result = vi.fn();
  return {
    result,
    from: vi.fn(() => ({
      update: () => ({
        eq: () => {
          const response = result();
          return Object.assign(response, { select: () => ({ maybeSingle: () => response }) });
        },
      }),
    })),
  };
});
vi.mock("../../mobile/src/lib/supabase", () => ({ supabase: { from: api.from } }));

describe.each([
  ["notes", () => setWorkerNotes("sample", "Work complete")],
  ["status", () => setWorkOrderStatus("sample", "submitted")],
] as const)("mobile job %s update", (_, write) => {
  it("accepts an update receipt", async () => {
    api.result.mockResolvedValueOnce({ data: { id: "sample" }, error: null });
    await expect(write()).resolves.toBeUndefined();
  });

  it("surfaces a zero-row write", async () => {
    api.result.mockResolvedValueOnce({ data: null, error: null });
    await expect(write()).rejects.toThrow("This job could not be updated. Refresh and check your assignment.");
  });

  it("preserves database errors", async () => {
    const error = new Error("Service unavailable");
    api.result.mockResolvedValueOnce({ data: null, error });
    await expect(write()).rejects.toBe(error);
  });
});
