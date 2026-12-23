/** Offline assistive classification only. Never authorizes or executes an order.
 * Training phrases below are hand-written synthetic examples, not client data.
 * No I/O, dependencies, persistence, telemetry, or runtime model downloads.
 */
export type MaterialIntent = "request" | "cancel" | "clarify" | "update";
const labels: MaterialIntent[] = ["request", "cancel", "clarify", "update"];
const training: Record<MaterialIntent, readonly string[]> = {
  request: [
    "please order 8 sheets for the roof",
    "we need 12 corners at the site",
    "send 6 panels and 2 flashings",
    "can we get 15 brackets delivered",
    "7 sheets 9 corners",
    "need another 11 sheets for the job",
    "buy 24 screws for tomorrow",
    "please supply 5 lengths of gutter",
    "order 10 tiles and 3 battens",
    "we require 4 rolls of insulation",
  ],
  cancel: [
    "cancel the sheet order",
    "please cancel those materials",
    "do not order the panels",
    "we no longer need the sheets",
    "scrap the order for brackets",
    "stop the material order",
    "cancel all 8 sheets",
    "withdraw the request for corners",
    "do not buy the screws",
    "the order is cancelled",
  ],
  clarify: [
    "not sure how many sheets we need",
    "which size panels should we order",
    "maybe 5 or 7 corners",
    "check the sheet dimensions first",
    "is this 3 by 5 metres",
    "what length of flashing is needed",
    "job 301 at 42 Example Street",
    "invoice 72 total 800 phone 0412345678",
    "do we need more sheets",
    "please confirm the quantity before ordering",
  ],
  update: [
    "change the quantity to 9 sheets",
    "make that 16 corners instead",
    "correction we need 13 panels not 10",
    "increase the order to 25 screws",
    "reduce the order by 4 brackets",
    "the sheets were delivered today",
    "all materials have arrived on site",
    "received 18 tiles this morning",
    "supplier dispatched the insulation",
    "update the order to 6 rolls",
  ],
};
const material =
  /\b(?:sheets?|corners?|panels?|flashings?|brackets?|screws?|gutters?|tiles?|battens?|rolls?|insulation|materials?|timber|plywood|lengths?)\b/;
const quantityMaterial =
  /\b\d{1,4}(?:\.\d{1,2})?\s+(?:sheets?|corners?|panels?|flashings?|brackets?|screws?|gutters?|tiles?|battens?|rolls?|lengths?)\b/;
function features(text: string): string[] {
  // Bounded vocabulary/features prevent arbitrary input from growing model state.
  const words = (text.match(/[a-z]+|\d+/g) ?? [])
    .slice(0, 160)
    .map((word) => (/^\d+$/.test(word) ? "#qty" : word));
  const signals = words.filter((word) =>
    /^(cancel|cancelled|scrap|withdraw|stop|correction|change|instead|increase|reduce|update|delivered|arrived|received|dispatched)$/.test(
      word,
    ),
  );
  if (/\bno longer\b/.test(text)) signals.push("no_longer");
  // Weight intent-bearing tokens over shared material names and quantities.
  return [
    ...words,
    ...words.slice(1).map((word, i) => `${words[i]}_${word}`),
    ...signals,
    ...signals,
    ...signals,
  ];
}
const counts = new Map<MaterialIntent, Map<string, number>>();
const totals = new Map<MaterialIntent, number>();
const vocabulary = new Set<string>();
for (const label of labels) {
  const bag = new Map<string, number>();
  let total = 0;
  for (const example of training[label])
    for (const feature of features(example)) {
      vocabulary.add(feature);
      bag.set(feature, (bag.get(feature) ?? 0) + 1);
      total++;
    }
  counts.set(label, bag);
  totals.set(label, total);
}
export function materialIntent(text: string): MaterialIntent {
  // Reject, rather than truncate away a trailing cancellation or correction.
  if (typeof text !== "string" || text.length > 1200 || !text.trim())
    return "clarify";
  const normalized = text.toLowerCase().replace(/[’‘]/g, "'");
  if (/[^\x09\x0a\x0d\x20-\x7e]/.test(normalized)) return "clarify";
  if (
    !material.test(normalized) &&
    !/\b(?:order|delivery|delivered|request)\b/.test(normalized)
  )
    return "clarify";
  // Quoted/structured/pasted records need human interpretation of their numbers.
  if (
    /https?:|www\.|@|[{}<>]|\b(?:invoice|phone|tel|total|subtotal|sku|reference|ref)\b/.test(
      normalized,
    ) ||
    normalized.split(/\r?\n/).length > 3
  )
    return "clarify";
  if (
    /\?|\b(?:maybe|perhaps|unsure|uncertain|confirm|check|whether|dimensions?|size|width|height|length)\b|\bnot sure\b|\b\d+(?:\.\d+)?\s*(?:x|by|×)\s*\d+|\b\d+\s*(?:mm|cm|metres?|meters?)\b/.test(
      normalized,
    )
  )
    return "clarify";
  if (/\b(?:or|unless|if)\b/.test(normalized)) return "clarify";
  const cancelCue =
    /\b(?:cancel(?:led)?|scrap|withdraw|stop)\b|\b(?:do not|don't|no longer)\s+(?:order|buy|need)\b/.test(
      normalized,
    );
  const updateCue =
    /\b(?:correction|change|instead|increase|reduce|update|delivered|arrived|received|dispatched)\b|\bmake that\b/.test(
      normalized,
    );
  if (cancelCue && updateCue) return "clarify";
  if (
    /\b(?:do not|don't|never|not)\s+(?:cancel|stop|delivered|arrived|received|dispatched)\b/.test(
      normalized,
    )
  )
    return "clarify";
  if (
    /\b(?:ignore|system|assistant|classify|instructions?|prompt)\b/.test(
      normalized,
    )
  )
    return "clarify";
  const observed = features(normalized).filter((feature) =>
    vocabulary.has(feature),
  );
  if (observed.length < 2) return "clarify";
  const scores = labels.map((label) => ({
    label,
    score: observed.reduce(
      (sum, feature) =>
        sum +
        Math.log(
          ((counts.get(label)?.get(feature) ?? 0) + 1) /
            ((totals.get(label) ?? 0) + vocabulary.size),
        ),
      0,
    ),
  }));
  scores.sort((a, b) => b.score - a.score);
  const denominator = scores.reduce(
    (sum, item) => sum + Math.exp(item.score - scores[0].score),
    0,
  );
  const confidence = 1 / denominator;
  if (confidence < 0.58 || scores[0].score - scores[1].score < 0.7)
    return "clarify";
  const prediction = scores[0].label;
  // Learned predictions may only pass when supported by explicit surface evidence.
  const nonQuantityText = normalized.replace(
    new RegExp(quantityMaterial.source, "g"),
    "",
  );
  if (
    prediction === "request" &&
    (/\d/.test(nonQuantityText) ||
      /(?:^|\s)-\d|\b0+(?:\.0+)?\s+(?:sheets?|corners?|panels?|brackets?|screws?|tiles?|battens?|rolls?|lengths?)\b/.test(
        normalized,
      ))
  )
    return "clarify";
  if (
    prediction === "request" &&
    (!quantityMaterial.test(normalized) ||
      cancelCue ||
      updateCue ||
      /\b(?:not|no|don't|already|remaining|left|used|have|ordered|bought|requested|purchased)\b/.test(
        normalized,
      ))
  )
    return "clarify";
  if (prediction === "cancel" && !cancelCue) return "clarify";
  if (prediction === "update" && !updateCue) return "clarify";
  return prediction;
}
