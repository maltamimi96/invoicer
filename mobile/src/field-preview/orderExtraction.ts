export type CatalogueProduct = {
  id: string;
  name: string;
  unit: string | null;
  sku?: string | null;
};
export type OrderLine = {
  id: string;
  item: string;
  quantity: string;
  unit: string;
  spec: string;
  productId: string | null;
  reviewed: boolean;
};
const words: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};
const tokens = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
export function matchProducts(
  item: string,
  products: CatalogueProduct[],
): CatalogueProduct[] {
  const terms = tokens(item).filter((w) => !["of", "the"].includes(w));
  if (!terms.length) return [];
  const exact = products.filter(
    (p) =>
      tokens(p.name).join(" ") === terms.join(" ") ||
      (!!p.sku && p.sku.toLowerCase() === item.trim().toLowerCase()),
  );
  if (exact.length) return exact;
  return products.filter((p) =>
    terms.every((w) => tokens(`${p.name} ${p.sku || ""}`).includes(w)),
  );
}
export function extractOrder(
  text: string,
  products: CatalogueProduct[],
): OrderLine[] {
  const source = text.trim().slice(0, 4000);
  if (!source) return [];
  const matches = [
    ...source.matchAll(
      /\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?=[a-z])/gi,
    ),
  ].filter(
    (m) =>
      !/^(?:x\b|mm\b|cm\b)/i.test(source.slice(m.index! + m[0].length)) &&
      !/\b(?:x|by)\s*$/i.test(source.slice(0, m.index)),
  );
  const segments = matches.length
    ? matches.map((m, i) => ({
        quantity:
          (/[-.]/.test(source[(m.index || 0) - 1] || "")
            ? source[(m.index || 0) - 1]
            : "") + String(words[m[1].toLowerCase()] ?? m[1]),
        item: source.slice(
          m.index! + m[0].length,
          matches[i + 1]?.index ?? source.length,
        ),
      }))
    : [{ quantity: "", item: source }];
  return segments.slice(0, 30).map((part, i) => {
    let item = part.item
      .replace(/^[\s,;]+|[\s,;.]+$/g, "")
      .replace(/\s+(?:and|plus)$/i, "")
      .replace(/\s+(?:for|delivered|deliver|get them|please)\b.*$/i, "")
      .trim();
    if (!matches.length) item = source;
    let unit = "";
    const unitMatch = item.match(
      /^(metres?|meters?|m|boxes?|packs?|kg|litres?)\s+(?:of\s+)?(.+)$/i,
    );
    if (unitMatch) {
      unit = unitMatch[1];
      item = unitMatch[2];
    }
    const candidates = matchProducts(item, products),
      match = candidates.length === 1 ? candidates[0] : null;
    return {
      id: `line-${i + 1}`,
      item,
      quantity: part.quantity,
      unit: unit || match?.unit || "",
      spec: "",
      productId: match?.id || null,
      reviewed: false,
    };
  });
}
export function lineIssues(line: OrderLine): string[] {
  const issues: string[] = [];
  if (!line.item.trim()) issues.push("Item is missing");
  if (
    !/^\d+(?:\.\d{1,3})?$/.test(line.quantity) ||
    Number(line.quantity) <= 0 ||
    Number(line.quantity) > 1000000
  )
    issues.push("Confirm a positive quantity (up to 1,000,000)");
  if (!line.unit.trim()) issues.push("Unit is unconfirmed");
  if (!line.productId) issues.push("Catalogue product is unconfirmed");
  if (/sheet/i.test(line.item) && !line.spec.trim())
    issues.push("Confirm sheet dimensions and specification");
  if (/corner|screw/i.test(line.item) && !line.spec.trim())
    issues.push("Confirm size and specification");
  return issues;
}
export function orderText(lines: OrderLine[]): string {
  return (
    "PRELIMINARY ORDER — FOR REVIEW ONLY\nNot approved, saved or placed. Confirm product specifications, pricing and delivery before ordering.\n\n" +
    lines
      .map(
        (l, i) =>
          `${i + 1}. ${l.quantity || "?"} ${l.unit || "[unit unconfirmed]"} — ${l.item || "[item missing]"}${l.spec ? " · " + l.spec : ""}\n${lineIssues(l).length ? "   TO CONFIRM: " + lineIssues(l).join("; ") : "   Reviewed details"}`,
      )
      .join("\n\n")
  );
}
export function emailDraft(address: string, body: string): string | null {
  const email = address.trim();
  if (
    email.length > 254 ||
    !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(
      email,
    ) ||
    /[\r\n,;?&#%]/.test(email)
  )
    return null;
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Preliminary materials order — review requested")}&body=${encodeURIComponent(body)}`;
}
