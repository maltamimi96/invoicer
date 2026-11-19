import { createElement, StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppServerGuard } from "./app-server-guard";

describe("AppServerGuard hydration boundary", () => {
  it("renders deterministic fail-closed markup before Radix mounts", () => {
    const staleAction = createElement("button", { type: "button" }, "Stale action");
    const tree = createElement(
      StrictMode,
      null,
      createElement(AppServerGuard, null, staleAction),
    );
    const first = renderToString(tree);
    const second = renderToString(tree);

    expect(first).toBe(second);
    expect(first).toContain('data-app-server-content="blocked"');
    expect(first).toContain("inert=\"\"");
    expect(first).not.toContain("aria-hidden");
    expect(first).toContain("Stale action");
    expect(first).toContain('data-app-server-guard="pre-hydration"');
    expect(first).toContain("Checking Kirei…");
    expect(first).not.toContain("role=\"alertdialog\"");
    expect(first).not.toContain("radix-");
  });
});
