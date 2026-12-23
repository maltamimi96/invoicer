import { materialIntent } from "./materialIntent";
import OrderWorksheet from "./OrderWorksheet";
import { extractOrder } from "./orderExtraction";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  Package,
  ArrowDownToLine,
  Check,
  RefreshCw,
  Truck,
} from "lucide-react-native";
import type { RoomAPI } from "../../field-preview/room";
import { PrivateSheet } from "./ScreenSafety";
import {
  canReceive,
  canUse,
  parsePurchaseSeed,
  purchaseCosts,
  quantity,
  rankedOffers,
  remaining,
  stockPlan,
  suggestedProduct,
  validDue,
  type PurchaseSnapshot,
} from "./purchasingRules";
type Props = {
  api: NonNullable<RoomAPI["purchasing"]>;
  jobId: string;
  currency: string;
  seed?: string;
  requestId: () => string;
  onChanged: () => void;
  onDenied?: () => void;
};
type Request = {
  action: string;
  payload: Record<string, unknown>;
  key: string;
  title: string;
  summary: string;
  attempted: boolean;
};
function Button({
  label,
  onPress,
  disabled = false,
  primary = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.button, primary && s.primary, disabled && s.disabled]}
    >
      <Text style={[s.buttonText, primary && s.white]}>{label}</Text>
    </Pressable>
  );
}
function Field({
  label,
  value,
  change,
  numeric = false,
  disabled = false,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  numeric?: boolean;
  disabled?: boolean;
}) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={change}
        editable={!disabled}
        keyboardType={numeric ? "decimal-pad" : "default"}
        autoCapitalize="none"
        style={s.input}
      />
    </View>
  );
}
export default function Purchasing(props: Props) {
  return <Purchases key={props.jobId} {...props} />;
}
function Purchases({
  api,
  jobId,
  currency,
  seed,
  requestId,
  onChanged,
  onDenied,
}: Props) {
  const [worksheet, setWorksheet] = useState(false);
  const [draftOnly, setDraftOnly] = useState(false);
  const parsed = React.useMemo(() => {
      // Never treat a cancellation, changed quantity or multiple items as a
      // single purchase. Fall back to the review sheet before pre-filling.
      if (
        !seed ||
        materialIntent(seed) !== "request" ||
        extractOrder(seed, []).length !== 1
      )
        return { quantity: null, term: "" };
      return parsePurchaseSeed(seed);
    }, [seed]),
    [data, setData] = useState<PurchaseSnapshot | null>(null),
    [productId, setProduct] = useState(""),
    [requested, setRequested] = useState(
      parsed.quantity ? String(parsed.quantity) : "",
    ),
    [offerId, setOffer] = useState(""),
    [due, setDue] = useState(""),
    [search, setSearch] = useState("");
  const [offerForm, setOfferForm] = useState(false),
    [supplier, setSupplier] = useState(""),
    [price, setPrice] = useState(""),
    [lead, setLead] = useState(""),
    [usage, setUsage] = useState(""),
    [receipts, setReceipts] = useState<Record<string, string>>({}),
    [orderDates, setOrderDates] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [stale, setStale] = useState(false),
    [pending, setPending] = useState<Request | null>(null),
    [reviewing, setReviewing] = useState(false);
  const alive = useRef(true),
    lock = useRef(false),
    serial = useRef(0),
    seeded = useRef(false),
    latest = useRef({ onChanged, onDenied });
  latest.current = { onChanged, onDenied };
  function denied() {
    setData(null);
    setProduct("");
    setRequested("");
    setOffer("");
    setSupplier("");
    setPrice("");
    setLead("");
    setDue("");
    setUsage("");
    setReceipts({});
    setOrderDates({});
    setReviewing(false);
    setWorksheet(false);
    setPending(null);
    setNotice("");
    setSearch("");
    setOfferForm(false);
    setStale(true);
    setError("Purchasing access is unavailable.");
    latest.current.onDenied?.();
  }
  async function load() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const version = ++serial.current;
    try {
      const next = await api(jobId, "load", {});
      if (!alive.current || version !== serial.current) return;
      setData(next);
      setStale(false);
      setError("");
      if (!seeded.current) {
        seeded.current = true;
        if (
          seed &&
          (!parsed.quantity || !suggestedProduct(next.products, parsed.term))
        ) {
          setWorksheet(true);
          return;
        }
        const pick = suggestedProduct(next.products, parsed.term);
        if (pick) setProduct(pick);
        else if (next.products.length === 1) setProduct(next.products[0].id);
      }
    } catch (e) {
      if (alive.current) {
        if (
          e instanceof Error &&
          e.message === "WORKSHEET_ONLY" &&
          !data &&
          !pending
        ) {
          setDraftOnly(true);
          return;
        }
        if (e instanceof Error && e.message === "ACCESS") denied();
        else {
          setStale(true);
          setError(
            "Could not refresh purchasing. Your draft is kept. Refresh before making changes.",
          );
        }
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      serial.current++;
    };
    // A successful write supplies its fresh snapshot. Parent refresh callbacks
    // may change identity; they must not interrupt the retained review state.
  }, [jobId]);
  const blocked = busy || stale || !!pending;
  const product = data?.products.find((p) => p.id === productId),
    wanted = quantity(requested),
    plan = data && product ? stockPlan(data, product.id, wanted || 0) : null;
  const offers = data && product ? rankedOffers(data, product.id) : [],
    offer = offers.find((o) => o.id === offerId) || offers[0],
    costs = purchaseCosts(data?.orders || []);
  function money(n: number) {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency,
      }).format(n);
    } catch {
      return `${currency} ${n.toFixed(2)}`;
    }
  }
  function ask(
    action: string,
    payload: Record<string, unknown>,
    title: string,
    summary: string,
  ) {
    if (blocked || !data) return;
    setNotice("");
    setError("");
    setReviewing(true);
    setPending({
      action,
      payload,
      key: requestId(),
      title,
      summary,
      attempted: false,
    });
  }
  async function confirm() {
    if (!pending || lock.current || AppState.currentState !== "active") return;
    lock.current = true;
    setBusy(true);
    setError("");
    const req = { ...pending, attempted: true };
    setPending(req);
    try {
      const next = await api(jobId, req.action, {
        ...req.payload,
        key: req.key,
      });
      if (!alive.current) return;
      setData(next);
      setStale(false);
      setPending(null);
      setReviewing(false);
      setNotice("Purchasing updated.");
      if (req.action === "offer") {
        setOfferForm(false);
        setSupplier("");
        setPrice("");
        setLead("");
      }
      if (req.action === "use") setUsage("");
      if (req.action === "receive")
        setReceipts((prev) => ({
          ...prev,
          [String(req.payload.order_id)]: "",
        }));
      try {
        latest.current.onChanged();
      } catch {
        /* The write succeeded even if the parent refresh could not run. */
      }
    } catch (e) {
      if (alive.current) {
        if (e instanceof Error && e.message === "ACCESS") denied();
        else
          setError(
            "Could not confirm the save. Retry this same request to avoid duplicates.",
          );
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  if (draftOnly && !data)
    return (
      <OrderWorksheet
        source={seed || ""}
        products={[]}
        disabled={busy || stale}
      />
    );
  if (!data)
    return (
      <View style={s.empty}>
        {busy ? (
          <ActivityIndicator color="#9dbcf5" />
        ) : (
          <>
            <Text style={s.error}>{error}</Text>
            <Button label="Retry purchasing" onPress={() => void load()} />
          </>
        )}
      </View>
    );
  const productName = (id: string) =>
    data.products.find((p) => p.id === id)?.name || "Product unavailable";
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, display: worksheet ? "flex" : "none" }}>
        <OrderWorksheet
          source={seed || ""}
          products={data.products}
          disabled={blocked || !worksheet}
          onClose={() => setWorksheet(false)}
          onUse={(line) => {
            if (blocked || !line.productId) return;
            setProduct(line.productId);
            setRequested(line.quantity);
            setOffer("");
            setUsage("");
            setWorksheet(false);
            setNotice(
              "Reviewed line selected. Check supplier, specifications and delivery before saving a separate product draft. No order has been placed.",
            );
          }}
        />
      </View>
      <ScrollView
        style={[s.root, worksheet && { display: "none" }]}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.row}>
          <View style={s.grow}>
            <Text style={s.eyebrow}>MATERIALS & PURCHASING</Text>
            <Text style={s.heading}>Plan the next delivery</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh purchasing"
            disabled={busy}
            onPress={() => void load()}
            style={s.icon}
          >
            <RefreshCw size={20} color="#b9cef2" />
          </Pressable>
        </View>
        <Button
          label="Preliminary order worksheet"
          disabled={blocked}
          onPress={() => setWorksheet(true)}
        />
        {pending && !reviewing && (
          <View style={s.card}>
            <Text style={s.hint}>
              A change is waiting for confirmation. Retry it before making
              another change.
            </Text>
            <Button
              label="Review pending change"
              onPress={() => setReviewing(true)}
            />
          </View>
        )}
        {!!notice && (
          <Text accessibilityLiveRegion="polite" style={s.success}>
            {notice}
          </Text>
        )}
        {!!error && !pending && (
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
        )}
        <View style={s.costs}>
          {[
            ["Drafts", costs.draft],
            ["Committed", costs.committed],
            ["Received", costs.received],
          ].map(([label, value]) => (
            <View key={label} style={s.grow}>
              <Text style={s.meta}>{label}</Text>
              <Text style={s.cost}>{money(Number(value))}</Text>
            </View>
          ))}
        </View>
        <Text style={s.hint}>
          Received value and remaining commitments are separate. Stock use is
          not added again.
        </Text>
        <View style={s.card}>
          <View style={s.row}>
            <Package size={20} color="#9dbcf5" />
            <Text style={s.section}>Choose stock</Text>
          </View>
          {!!seed && (
            <Text style={s.hint}>From chat: {seed.slice(0, 240)}</Text>
          )}
          <Field
            label="Find a product"
            value={search}
            change={setSearch}
            disabled={blocked}
          />
          {!data.products.length && (
            <Text style={s.hint}>
              No stock products are available. Add products in the product
              catalogue first.
            </Text>
          )}
          {data.products
            .filter((p) =>
              `${p.name} ${p.sku || ""}`
                .toLowerCase()
                .includes(search.toLowerCase()),
            )
            .map((p) => (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                accessibilityLabel={`Select ${p.name}`}
                accessibilityState={{
                  selected: p.id === productId,
                  disabled: blocked,
                }}
                disabled={blocked}
                onPress={() => {
                  setProduct(p.id);
                  setOffer("");
                  setUsage("");
                }}
                style={[s.product, p.id === productId && s.selected]}
              >
                <View style={s.grow}>
                  <Text style={s.title}>{p.name}</Text>
                  <Text style={s.meta}>
                    {p.sku ? `${p.sku} · ` : ""}
                    {p.stock} {p.unit || "units"} available
                  </Text>
                </View>
                {p.id === productId && <Check size={20} color="#b2cbff" />}
              </Pressable>
            ))}
        </View>
        {product && plan && (
          <>
            <View style={s.card}>
              <Text style={s.section}>{product.name}</Text>
              <Field
                label={`Quantity needed (${product.unit || "units"})`}
                value={requested}
                change={setRequested}
                numeric
                disabled={blocked}
              />
              {!!requested && wanted === null && (
                <Text style={s.error}>
                  Enter a positive quantity, with up to 3 decimal places.
                </Text>
              )}
              <View style={s.split}>
                <View style={s.grow}>
                  <Text style={s.meta}>Available now</Text>
                  <Text style={s.number}>{plan.stock}</Text>
                </View>
                <View style={s.grow}>
                  <Text style={s.meta}>Planned / on order</Text>
                  <Text style={s.number}>{plan.outstanding}</Text>
                </View>
                <View style={s.grow}>
                  <Text style={s.meta}>Still needed</Text>
                  <Text style={[s.number, { color: "#a7c6ff" }]}>
                    {wanted === null ? "—" : plan.missing}
                  </Text>
                </View>
              </View>
              <Text style={s.hint}>
                Includes outstanding drafts and orders for this job. Current
                stock includes received deliveries.
              </Text>
            </View>
            <View style={s.card}>
              <View style={s.row}>
                <Text style={[s.section, s.grow]}>Compare suppliers</Text>
                <Button
                  label={offerForm ? "Close price form" : "Add price"}
                  disabled={blocked}
                  onPress={() => setOfferForm(!offerForm)}
                />
              </View>
              {!offers.length && (
                <Text style={s.hint}>
                  No supplier prices recorded for this product.
                </Text>
              )}
              {offers.map((o, i) => (
                <Pressable
                  key={o.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Choose supplier ${o.supplier}`}
                  accessibilityState={{
                    selected: offer?.id === o.id,
                    disabled: blocked,
                  }}
                  disabled={blocked}
                  onPress={() => setOffer(o.id)}
                  style={[s.product, offer?.id === o.id && s.selected]}
                >
                  <View style={s.grow}>
                    <Text style={s.title}>{o.supplier}</Text>
                    <Text style={s.meta}>
                      {o.lead_days === null
                        ? "Lead time not recorded"
                        : `${o.lead_days} day${o.lead_days === 1 ? "" : "s"} lead time`}
                      {i === 0 ? " · Lowest recorded price" : ""}
                    </Text>
                  </View>
                  <View>
                    <Text style={s.cost}>{money(o.unit_cost)}</Text>
                    <Text style={s.meta}>per {product.unit || "unit"}</Text>
                  </View>
                </Pressable>
              ))}
              {offerForm && (
                <View style={s.form}>
                  <Field
                    label="Supplier name"
                    value={supplier}
                    change={setSupplier}
                    disabled={blocked}
                  />
                  <Field
                    label={`Unit price (${currency})`}
                    value={price}
                    change={setPrice}
                    numeric
                    disabled={blocked}
                  />
                  <Field
                    label="Lead time (days)"
                    value={lead}
                    change={setLead}
                    numeric
                    disabled={blocked}
                  />
                  <Button
                    label="Save supplier price"
                    primary
                    disabled={
                      blocked ||
                      !supplier.trim() ||
                      supplier.trim().length > 160 ||
                      quantity(price, true) === null ||
                      !/^\d+$/.test(lead) ||
                      Number(lead) > 365
                    }
                    onPress={() =>
                      ask(
                        "offer",
                        {
                          product_id: product.id,
                          supplier: supplier.trim(),
                          unit_cost: quantity(price, true),
                          lead_days: Number(lead),
                        },
                        "Save supplier price?",
                        `${supplier.trim()} · ${money(Number(price))} per ${product.unit || "unit"} · ${lead} days`,
                      )
                    }
                  />
                </View>
              )}
              <Field
                label="Delivery date (YYYY-MM-DD, optional)"
                value={due}
                change={setDue}
                disabled={blocked}
              />
              {!validDue(due) && (
                <Text style={s.error}>Enter a valid calendar date.</Text>
              )}
              {wanted !== null && plan.missing === 0 && (
                <Text style={s.success}>
                  Stock and planned orders cover this quantity.
                </Text>
              )}
              {offer && wanted !== null && plan.missing > 0 && (
                <Text style={s.total}>
                  {plan.missing} {product.unit || "units"} ×{" "}
                  {money(offer.unit_cost)} ={" "}
                  {money(plan.missing * offer.unit_cost)}
                </Text>
              )}
              <Button
                label="Create order draft"
                primary
                disabled={
                  blocked ||
                  !offer ||
                  wanted === null ||
                  plan.missing <= 0 ||
                  !validDue(due)
                }
                onPress={() =>
                  offer &&
                  ask(
                    "draft",
                    {
                      offer_id: offer.id,
                      quantity: plan.missing,
                      due_date: due || null,
                    },
                    "Create order draft?",
                    `${plan.missing} ${product.unit || "units"} of ${product.name} from ${offer.supplier} · ${money(plan.missing * offer.unit_cost)}. Approval is still required.`,
                  )
                }
              />
            </View>
            <View style={s.card}>
              <View style={s.row}>
                <ArrowDownToLine size={20} color="#9dbcf5" />
                <Text style={s.section}>Log stock used on this job</Text>
              </View>
              <Text style={s.hint}>
                This reduces available stock. It does not create another
                purchase.
              </Text>
              <Field
                label={`Quantity used (${product.unit || "units"})`}
                value={usage}
                change={setUsage}
                numeric
                disabled={blocked}
              />
              <Button
                label="Record stock use"
                disabled={
                  blocked ||
                  quantity(usage) === null ||
                  !canUse(product.stock, Number(usage))
                }
                onPress={() =>
                  ask(
                    "use",
                    { product_id: product.id, quantity: Number(usage) },
                    "Record stock use?",
                    `Use ${usage} ${product.unit || "units"} of ${product.name}. ${Math.max(0, product.stock - Number(usage))} will remain in stock.`,
                  )
                }
              />
              {quantity(usage) !== null && Number(usage) > product.stock && (
                <Text style={s.error}>Usage exceeds available stock.</Text>
              )}
            </View>
          </>
        )}
        <Text style={s.heading}>Orders for this job</Text>
        {!data.orders.length && (
          <Text style={s.hint}>No purchase orders recorded.</Text>
        )}
        {data.orders.map((o) => {
          const amount = quantity(receipts[o.id] || ""),
            balance = remaining(o);
          return (
            <View key={o.id} style={s.card}>
              <View style={s.row}>
                <Truck size={20} color="#9dbcf5" />
                <View style={s.grow}>
                  <Text style={s.title}>{o.reference || "Purchase order"}</Text>
                  <Text style={s.meta}>
                    {o.status[0].toUpperCase() + o.status.slice(1)} ·{" "}
                    {o.supplier}
                  </Text>
                </View>
              </View>
              <Text style={s.section}>{productName(o.product_id)}</Text>
              <Text style={s.hint}>
                {o.received} of {o.quantity} received · {balance} remaining
              </Text>
              <Text style={s.total}>
                {money(o.unit_cost)} per unit ·{" "}
                {money(o.quantity * o.unit_cost)} order value
              </Text>
              <Text style={s.meta}>
                {o.due_date ? `Due ${o.due_date}` : "No delivery date recorded"}
              </Text>
              {o.status === "draft" && (
                <Button
                  label="Approve order"
                  primary
                  disabled={blocked}
                  onPress={() =>
                    ask(
                      "approve",
                      { order_id: o.id },
                      "Approve order?",
                      `Approve ${o.reference || productName(o.product_id)} for ${money(o.quantity * o.unit_cost)}. This does not contact the supplier.`,
                    )
                  }
                />
              )}
              {o.status === "approved" && (
                <View style={s.form}>
                  <Field
                    label={`Placement delivery date for ${o.reference || o.id.slice(0, 8)} (optional)`}
                    value={orderDates[o.id] ?? o.due_date ?? ""}
                    change={(v) =>
                      setOrderDates((prev) => ({ ...prev, [o.id]: v }))
                    }
                    disabled={blocked}
                  />
                  {!validDue(orderDates[o.id] ?? o.due_date ?? "") && (
                    <Text style={s.error}>
                      Enter a valid date as YYYY-MM-DD.
                    </Text>
                  )}
                  <Button
                    label="Record order placed"
                    primary
                    disabled={
                      blocked || !validDue(orderDates[o.id] ?? o.due_date ?? "")
                    }
                    onPress={() =>
                      ask(
                        "ordered",
                        {
                          order_id: o.id,
                          ...((orderDates[o.id] ?? o.due_date)
                            ? { due_date: orderDates[o.id] ?? o.due_date }
                            : {}),
                        },
                        "Record manual placement?",
                        `Confirm you already placed this order with ${o.supplier}. Kirei does not send it to the supplier.${(orderDates[o.id] ?? o.due_date) ? ` Delivery date: ${orderDates[o.id] ?? o.due_date}.` : ""}`,
                      )
                    }
                  />
                </View>
              )}
              {["ordered", "partial"].includes(o.status) && (
                <View style={s.form}>
                  <Field
                    label={`Receipt quantity for ${o.reference || o.id.slice(0, 8)}`}
                    value={receipts[o.id] || ""}
                    change={(v) =>
                      setReceipts((prev) => ({ ...prev, [o.id]: v }))
                    }
                    numeric
                    disabled={blocked}
                  />
                  <View style={s.row}>
                    <Button
                      label="Fill remaining quantity"
                      disabled={blocked}
                      onPress={() =>
                        setReceipts((prev) => ({
                          ...prev,
                          [o.id]: String(balance),
                        }))
                      }
                    />
                    <Button
                      label="Record receipt"
                      primary
                      disabled={
                        blocked || amount === null || !canReceive(o, amount)
                      }
                      onPress={() =>
                        ask(
                          "receive",
                          { order_id: o.id, quantity: amount },
                          "Confirm goods received?",
                          `Record ${amount} units received from ${o.supplier}. Check the goods first; stock will increase by this quantity.`,
                        )
                      }
                    />
                  </View>
                  {amount !== null && amount > balance && (
                    <Text style={s.error}>
                      Receipt exceeds the remaining order quantity.
                    </Text>
                  )}
                </View>
              )}
              {["draft", "approved", "ordered"].includes(o.status) &&
                o.received === 0 && (
                  <Button
                    label="Cancel order"
                    disabled={blocked}
                    onPress={() =>
                      ask(
                        "cancel",
                        { order_id: o.id },
                        "Cancel this order?",
                        `Cancel ${o.reference || productName(o.product_id)} in Kirei. If placed, arrange cancellation with ${o.supplier} separately.`,
                      )
                    }
                  />
                )}
            </View>
          );
        })}
        <Text style={s.heading}>Stock movement history</Text>
        {!data.movements.length && (
          <Text style={s.hint}>No stock movements recorded for this job.</Text>
        )}
        {data.movements.map((m) => (
          <View key={m.id} style={s.movement}>
            <View style={s.grow}>
              <Text style={s.title}>{productName(m.product_id)}</Text>
              <Text style={s.meta}>
                {m.reason.replace(/_/g, " ")} ·{" "}
                {new Date(m.created_at).toLocaleString()}
              </Text>
              {!!m.note && <Text style={s.hint}>{m.note}</Text>}
            </View>
            <Text
              style={[s.cost, { color: m.delta < 0 ? "#ffc09e" : "#a6dfc7" }]}
            >
              {m.delta > 0 ? "+" : ""}
              {m.delta}
            </Text>
          </View>
        ))}
        <PrivateSheet
          visible={!!pending && reviewing}
          transparent
          animationType="slide"
          onRequestClose={() => {
            if (!busy) {
              setReviewing(false);
              if (!pending?.attempted) setPending(null);
            }
          }}
        >
          <View style={s.scrim}>
            <ScrollView
              style={s.sheet}
              contentContainerStyle={s.sheetContent}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={s.heading}>{pending?.title}</Text>
              <Text style={s.hint}>{pending?.summary}</Text>
              {!!error && (
                <Text accessibilityRole="alert" style={s.error}>
                  {error}
                </Text>
              )}
              <Button
                label={
                  busy
                    ? "Saving…"
                    : pending?.attempted
                      ? "Retry same request"
                      : "Confirm"
                }
                disabled={busy}
                primary
                onPress={() => void confirm()}
              />
              {!pending?.attempted && (
                <Button
                  label="Keep editing"
                  disabled={busy}
                  onPress={() => setPending(null)}
                />
              )}
              {pending?.attempted && (
                <Button
                  label="Close review"
                  disabled={busy}
                  onPress={() => setReviewing(false)}
                />
              )}
              <Text style={s.meta}>
                Changes apply to this job and shared stock.
              </Text>
            </ScrollView>
          </View>
        </PrivateSheet>
      </ScrollView>
    </View>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#101c30" },
  content: { padding: 14, gap: 12, paddingBottom: 32 },
  row: { flexDirection: "row", alignItems: "center", gap: 9, flexWrap: "wrap" },
  grow: { flex: 1, minWidth: 0 },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.1,
    color: "#a5b9d7",
    fontWeight: "700",
  },
  heading: {
    fontSize: 20,
    lineHeight: 27,
    color: "#f3f6fc",
    fontWeight: "700",
  },
  section: {
    fontSize: 16,
    lineHeight: 22,
    color: "#eef4ff",
    fontWeight: "700",
  },
  title: { fontSize: 14, lineHeight: 20, color: "#eaf1ff", fontWeight: "600" },
  hint: { fontSize: 13, lineHeight: 19, color: "#b4c4dc" },
  meta: { fontSize: 11, lineHeight: 17, color: "#a5b9d7" },
  card: {
    padding: 14,
    gap: 12,
    backgroundColor: "#192941",
    borderWidth: 1,
    borderColor: "#2d4160",
    borderRadius: 16,
  },
  costs: {
    flexDirection: "row",
    gap: 9,
    padding: 14,
    backgroundColor: "#223653",
    borderRadius: 14,
  },
  cost: { fontSize: 14, lineHeight: 21, fontWeight: "700", color: "#eef4ff" },
  split: { flexDirection: "row", gap: 7 },
  number: { fontSize: 24, lineHeight: 32, fontWeight: "700", color: "#f3f6fc" },
  total: { fontSize: 14, lineHeight: 21, fontWeight: "600", color: "#bbd2fc" },
  button: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: "#2a3e5c",
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 1,
  },
  primary: { backgroundColor: "#315fc0" },
  buttonText: { fontSize: 13, fontWeight: "600", color: "#d7e6ff" },
  white: { color: "#fff" },
  disabled: { opacity: 0.45 },
  field: { gap: 6 },
  label: { color: "#c8d6eb", fontSize: 12, fontWeight: "600" },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: "#496080",
    borderRadius: 10,
    backgroundColor: "#101f35",
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#f4f7fd",
    fontSize: 16,
  },
  product: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    padding: 12,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "#344862",
  },
  selected: { backgroundColor: "#243e64", borderColor: "#88aff2" },
  form: { gap: 11, paddingTop: 6 },
  icon: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  success: { color: "#a6dfc7", fontSize: 13, lineHeight: 19 },
  error: { color: "#ffc7b8", fontSize: 13, lineHeight: 20 },
  movement: {
    flexDirection: "row",
    gap: 10,
    padding: 13,
    borderBottomWidth: 1,
    borderBottomColor: "#2d4160",
  },
  empty: { padding: 24, gap: 14, backgroundColor: "#101c30" },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "#07101dcc" },
  sheet: {
    flexGrow: 0,
    maxHeight: "90%",
    backgroundColor: "#192941",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  sheetContent: { padding: 22, paddingBottom: 36, gap: 15 },
});
