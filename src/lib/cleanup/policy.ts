type CleanupEntity = "customers" | "contacts" | "leads" | "invoices" | "quotes" | "products" | "work_orders" | "team_profiles";

type Rule = {
  table: string;
  ops: readonly string[];
  fields: readonly string[];
  fks: readonly string[];
};

const RULES: Record<CleanupEntity, Rule> = {
  customers: { table: "customers", ops: ["update", "delete", "merge"], fields: ["archived", "name", "email", "phone"], fks: ["invoices.customer_id", "quotes.customer_id", "work_orders.customer_id", "leads.customer_id", "contacts.customer_id", "sites.account_id"] },
  contacts: { table: "contacts", ops: ["update", "delete", "merge"], fields: ["archived", "name", "email"], fks: [] },
  leads: { table: "leads", ops: ["update", "delete"], fields: ["status", "name", "email"], fks: [] },
  invoices: { table: "invoices", ops: ["update", "delete"], fields: ["status"], fks: [] },
  quotes: { table: "quotes", ops: ["update", "delete"], fields: ["status"], fks: [] },
  products: { table: "products", ops: ["update", "merge"], fields: ["archived", "name"], fks: [] },
  work_orders: { table: "work_orders", ops: ["update"], fields: ["status", "property_address"], fks: [] },
  team_profiles: { table: "member_profiles", ops: ["update", "merge"], fields: ["name", "email"], fks: ["work_orders.assigned_to_profile_id", "work_order_assignments.member_profile_id"] },
};

const STATUS_VALUES: Partial<Record<CleanupEntity, readonly string[]>> = {
  leads: ["lost"],
  invoices: ["overdue"],
  quotes: ["expired"],
  work_orders: ["cancelled"],
};

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Unsupported cleanup payload");
  return value as Record<string, unknown>;
};

export function validateCleanupChanges(entity: CleanupEntity, changes: unknown[]): void {
  const rule = RULES[entity];
  for (const raw of changes) {
    const change = object(raw);
    const payload = object(change.payload ?? raw);
    const op = String(change.op ?? payload.op ?? "");
    if (payload.table !== rule.table || payload.op !== op || !rule.ops.includes(op)) throw new Error("Unsupported cleanup operation");
    if (op === "update") {
      const patch = object(payload.patch);
      if (!String(payload.id ?? "") || Object.keys(patch).length === 0 || Object.keys(patch).some((key) => !rule.fields.includes(key))) {
        throw new Error("Unsupported cleanup field");
      }
      if ("status" in patch && !STATUS_VALUES[entity]?.includes(String(patch.status))) {
        throw new Error("Unsupported cleanup status");
      }
    } else if (op === "delete") {
      if (!String(payload.id ?? "")) throw new Error("Unsupported cleanup target");
    } else {
      const survivor = String(payload.survivor_id ?? "");
      const duplicates = Array.isArray(payload.duplicate_ids) ? payload.duplicate_ids.map(String) : [];
      const fks = Array.isArray(payload.fk_columns) ? payload.fk_columns.map((fk) => {
        const row = object(fk); return `${row.table}.${row.column}`;
      }) : [];
      const uniqueFks = new Set(fks);
      if (!survivor || duplicates.length === 0 || duplicates.includes(survivor) || new Set(duplicates).size !== duplicates.length
        || uniqueFks.size !== fks.length || uniqueFks.size !== rule.fks.length || rule.fks.some((fk) => !uniqueFks.has(fk))) {
        throw new Error("Unsupported cleanup merge");
      }
    }
  }
}

export function assertCleanupAuditTenant(rows: unknown[], businessId: string): void {
  const inspect = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach(inspect);
    const row = value as Record<string, unknown>;
    if ("business_id" in row && row.business_id !== businessId) throw new Error("Cleanup audit tenant mismatch");
    Object.values(row).forEach(inspect);
  };
  rows.forEach(inspect);
}

export function validateCleanupAuditLog(entity: CleanupEntity, entries: Array<Record<string, unknown>>, businessId: string): void {
  assertCleanupAuditTenant(entries, businessId);
  const rule = RULES[entity];
  for (const entry of entries) {
    const op = String(entry.op ?? "");
    if (entry.table !== rule.table || !rule.ops.includes(op)) throw new Error("Unsupported cleanup audit operation");
    const before = entry.before as Record<string, unknown> | Record<string, unknown>[] | null;
    const after = entry.after as Record<string, unknown> | null;
    const beforeRow = Array.isArray(before) ? null : before;
    if (op === "update") {
      if (!beforeRow?.id || !after) throw new Error("Incomplete cleanup audit update");
      const changed = Object.keys(after).filter((key) => key !== "id" && key !== "updated_at" && beforeRow[key] !== after[key]);
      if (changed.length === 0 || changed.some((key) => !rule.fields.includes(key))) throw new Error("Unsupported cleanup audit field");
      if ("status" in after) {
        const validTransition = (entity === "leads" && beforeRow.status === "new" && after.status === "lost")
          || (entity === "invoices" && ["sent", "partial"].includes(String(beforeRow.status)) && after.status === "overdue")
          || (entity === "quotes" && beforeRow.status === "sent" && after.status === "expired")
          || (entity === "work_orders" && beforeRow.status === "in_progress" && after.status === "cancelled");
        if (!validTransition) throw new Error("Unsupported cleanup audit status transition");
      }
    } else if (op === "delete") {
      if (!beforeRow?.id || beforeRow.business_id !== businessId) throw new Error("Incomplete cleanup audit delete");
    } else if (op === "merge") {
      const duplicates = Array.isArray(before) ? before : [];
      if (!after?.survivor_id || duplicates.length === 0 || duplicates.some((row) => !row.id || row.business_id !== businessId)) {
        throw new Error("Incomplete cleanup audit merge");
      }
      const captured = (entry.fk_updates as Array<Record<string, unknown>> | undefined) ?? [];
      const duplicateIds = new Set(duplicates.map((row) => String(row.id)));
      const survivorId = String(after.survivor_id);
      const fks = captured.map((fk) => `${fk.table}.${fk.column}`);
      const capturedFkKinds = new Set(fks);
      const capturedRows = captured.map((fk) => `${fk.table}.${fk.column}.${fk.row_id}`);
      if (new Set(capturedRows).size !== capturedRows.length
        || [...capturedFkKinds].some((fk) => !rule.fks.includes(fk))
        || captured.some((fk) => !String(fk.row_id ?? "")
          || !duplicateIds.has(String(fk.from ?? ""))
          || String(fk.to ?? "") !== survivorId)) throw new Error("Unsupported cleanup audit FK");
    }
  }
}
