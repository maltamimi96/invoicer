import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("task editor responsive metadata rows", () => {
  const source = readFileSync("src/components/tasks/kanban-board.tsx", "utf8");

  it("stacks both three-field rows on phone widths and preserves desktop columns", () => {
    expect(source.match(/grid grid-cols-1 sm:grid-cols-3 gap-3/g)).toHaveLength(2);
    expect(source).not.toContain('className="grid grid-cols-3 gap-3"');
  });

  it("allows every metadata cell to shrink inside the dialog", () => {
    const rows = source.match(/<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">[\s\S]*?<\/div>\s*<\/div>/g) ?? [];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toContain('className="min-w-0"');
  });

  it("uses a React-stable drag-and-drop context id for SSR hydration", () => {
    expect(source).toContain("const dndContextId = useId()");
    expect(source).toContain("id={dndContextId}");
  });
});
