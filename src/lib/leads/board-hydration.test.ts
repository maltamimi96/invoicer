import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Leads board hydration", () => {
  it("gives dnd-kit a stable React-generated context id", () => {
    const source = readFileSync("src/components/leads/leads-board.tsx", "utf8");
    expect(source).toContain('import { useId, useState } from "react"');
    expect(source).toContain("const dndContextId = useId()");
    expect(source).toContain("id={dndContextId}");
    expect(source).not.toContain("suppressHydrationWarning");
  });
});
