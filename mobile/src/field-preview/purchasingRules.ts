export type PurchaseStatus =
  | "draft"
  | "approved"
  | "ordered"
  | "partial"
  | "received"
  | "cancelled";
export type PurchaseSnapshot = {
  products: {
    id: string;
    name: string;
    unit: string | null;
    stock: number;
    unit_cost: number;
    sku: string | null;
  }[];
  offers: {
    id: string;
    product_id: string;
    supplier: string;
    unit_cost: number;
    lead_days: number | null;
  }[];
  orders: {
    id: string;
    product_id: string;
    supplier: string;
    unit_cost: number;
    quantity: number;
    received: number;
    status: PurchaseStatus;
    due_date: string | null;
    reference: string | null;
    created_at: string;
  }[];
  movements: {
    id: string;
    product_id: string;
    delta: number;
    reason: string;
    created_at: string;
    note: string | null;
  }[];
};
const planned = new Set<PurchaseStatus>([
  "draft",
  "approved",
  "ordered",
  "partial",
]);
const committed = new Set<PurchaseStatus>(["approved", "ordered", "partial"]);
const round = (n: number) => Math.round(n * 1e6) / 1e6;
export function quantity(value: string, zero = false): number | null {
  if (!/^\d+(?:\.\d{1,3})?$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n <= 1000000 && (zero ? n >= 0 : n > 0)
    ? n
    : null;
}
export function validDue(value: string) {
  return (
    !value ||
    (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value)
  );
}
export function parsePurchaseSeed(seed = "") {
  const match = seed.match(
    /\b(?:another|need(?:\s+another)?|order|require)\s+(\d+(?:\.\d{1,3})?)\s+([^.!?\n]+)/i,
  );
  if (!match) return { quantity: null, term: "" };
  return {
    quantity: quantity(match[1]),
    term: match[2].replace(/\s+(?:for|at|by|from|please|to)\b.*$/i, "").trim(),
  };
}
export function suggestedProduct(
  products: PurchaseSnapshot["products"],
  term: string,
) {
  const words = term
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  if (!words.length) return null;
  const candidates = products.filter((p) =>
    words.every((w) =>
      `${p.name} ${p.unit || ""} ${p.sku || ""}`.toLowerCase().includes(w),
    ),
  );
  return candidates.length === 1 ? candidates[0].id : null;
}
export function remaining(order: PurchaseSnapshot["orders"][number]) {
  return Math.max(0, round(order.quantity - order.received));
}
export function stockPlan(
  snapshot: PurchaseSnapshot,
  productId: string,
  requested: number,
) {
  const stock = Math.max(
    0,
    snapshot.products.find((p) => p.id === productId)?.stock || 0,
  );
  const outstanding = round(
    snapshot.orders
      .filter((o) => o.product_id === productId && planned.has(o.status))
      .reduce((sum, o) => sum + remaining(o), 0),
  );
  return {
    stock,
    outstanding,
    missing: Math.max(0, round(requested - stock - outstanding)),
  };
}
export function rankedOffers(snapshot: PurchaseSnapshot, productId: string) {
  return snapshot.offers
    .filter(
      (o) =>
        o.product_id === productId &&
        Number.isFinite(o.unit_cost) &&
        o.unit_cost >= 0,
    )
    .slice()
    .sort(
      (a, b) =>
        a.unit_cost - b.unit_cost ||
        (a.lead_days ?? Infinity) - (b.lead_days ?? Infinity) ||
        a.id.localeCompare(b.id),
    );
}
export function purchaseCosts(orders: PurchaseSnapshot["orders"]) {
  return orders.reduce(
    (sum, o) => ({
      draft: round(
        sum.draft + (o.status === "draft" ? remaining(o) * o.unit_cost : 0),
      ),
      committed: round(
        sum.committed +
          (committed.has(o.status) ? remaining(o) * o.unit_cost : 0),
      ),
      received: round(sum.received + o.received * o.unit_cost),
    }),
    { draft: 0, committed: 0, received: 0 },
  );
}
export function canReceive(
  order: PurchaseSnapshot["orders"][number],
  amount: number,
) {
  return (
    ["ordered", "partial"].includes(order.status) &&
    amount > 0 &&
    Number.isFinite(amount) &&
    amount <= remaining(order)
  );
}
export function canUse(stock: number, amount: number) {
  return Number.isFinite(amount) && amount > 0 && amount <= stock;
}
