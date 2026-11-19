import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createTaskInputSchema, updateTaskInputSchema } from "./input";

const uuid = {
  lead: "11111111-1111-4111-8111-111111111111",
  assignee: "22222222-2222-4222-8222-222222222222",
  task: "33333333-3333-4333-8333-333333333333",
};

describe("Lead follow-up task inputs", () => {
  it("requires both due date and assignee when creating a Lead follow-up", () => {
    expect(createTaskInputSchema.safeParse({ title: "Call back", related_lead_id: uuid.lead }).success).toBe(false);
    expect(createTaskInputSchema.safeParse({
      title: "Call back", related_lead_id: uuid.lead,
      due_date: "2026-10-25", assignee_user_id: uuid.assignee,
    }).success).toBe(true);
  });

  it("requires a complete assignment when an update adds Lead provenance", () => {
    expect(updateTaskInputSchema.safeParse({ id: uuid.task, related_lead_id: uuid.lead }).success).toBe(false);
    expect(updateTaskInputSchema.safeParse({
      id: uuid.task, related_lead_id: uuid.lead,
      due_date: "2026-10-25", assignee_user_id: uuid.assignee,
    }).success).toBe(true);
    expect(updateTaskInputSchema.safeParse({ id: uuid.task, title: "Rename existing follow-up" }).success).toBe(true);
  });

  it("still permits ordinary tasks without Lead provenance", () => {
    expect(createTaskInputSchema.safeParse({ title: "Office supplies" }).success).toBe(true);
    expect(updateTaskInputSchema.safeParse({ id: uuid.task, related_lead_id: null }).success).toBe(true);
  });
});

describe("Lead follow-up database and MCP boundaries", () => {
  const migration = readFileSync("supabase/migrations/20261022120000_lead_followup_tasks.sql", "utf8");
  const tools = readFileSync("src/lib/mcp/register-tools.ts", "utf8");
  const actions = readFileSync("src/lib/actions/tasks.ts", "utf8");

  it("enforces same-business Lead and active same-business assignee at the database", () => {
    expect(migration).toContain("l.id=NEW.related_lead_id AND l.business_id=NEW.business_id");
    expect(migration).toContain("bm.business_id=NEW.business_id");
    expect(migration).toContain("bm.status='active'");
    expect(migration).toContain("b.user_id=NEW.assignee_user_id");
    expect(migration).toContain("BEFORE INSERT OR UPDATE OF business_id,related_lead_id,due_date,assignee_user_id");
  });

  it("writes Lead provenance through cookie and MCP create/update adapters", () => {
    expect(actions).toContain("related_lead_id: args.related_lead_id ?? null");
    expect(actions).toContain('"related_lead_id"');
    expect(tools).toContain("related_lead_id: args.related_lead_id ?? null");
    expect(tools).toContain("assignee_user_id: args.assignee_user_id ?? null");
    expect(tools).toContain("Setting a Lead follow-up requires both due_date and assignee_user_id.");
  });
});
