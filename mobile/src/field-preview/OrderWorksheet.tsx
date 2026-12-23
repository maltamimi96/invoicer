import React, { useState } from "react";
import {
  Alert,
  Clipboard,
  Linking,
  Share,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { materialIntent } from "./materialIntent";
import { withSystemPicker } from "./ScreenSafety";
import {
  extractOrder,
  lineIssues,
  matchProducts,
  orderText,
  emailDraft,
  type OrderLine,
  type CatalogueProduct,
} from "./orderExtraction";
type Props = {
  source: string;
  products: CatalogueProduct[];
  disabled?: boolean;
  onUse?: (line: OrderLine) => void;
  onClose?: () => void;
};
export default function OrderWorksheet({
  source,
  products,
  disabled = false,
  onUse,
  onClose,
}: Props) {
  const [text, setText] = useState(source),
    [extracted, lastSource] = useState(source),
    [lines, setLines] = useState(() =>
      materialIntent(source) === "request"
        ? extractOrder(source, products)
        : [],
    ),
    [address, setAddress] = useState(""),
    [consent, setConsent] = useState(false),
    [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const intent = React.useMemo(() => materialIntent(text), [text]);
  const needsExtraction = extracted !== text;
  const scroll = React.useRef<ScrollView>(null);
  const offsets = React.useRef(new Map<string, number>());
  const locked = disabled || busy,
    ready =
      !needsExtraction &&
      lines.length > 0 &&
      lines.every(
        (l) =>
          l.reviewed &&
          l.item.trim() &&
          /^\d+(?:\.\d{1,3})?$/.test(l.quantity) &&
          Number(l.quantity) > 0 &&
          Number(l.quantity) <= 1000000,
      );
  const update = (id: string, patch: Partial<OrderLine>) => {
    setLines((old) =>
      old.map((l) => (l.id === id ? { ...l, ...patch, reviewed: false } : l)),
    );
    setReview(false);
    setConsent(false);
  };
  const button = (label: string, run: () => void, off = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={locked || off}
      onPress={run}
      style={[
        s.button,
        ["Review preliminary order", "Open email draft"].includes(label) && {
          backgroundColor: "#075be3",
        },
        (locked || off) && { opacity: 0.4 },
      ]}
    >
      <Text style={s.buttonText}>{label}</Text>
    </Pressable>
  );
  const field = (
    label: string,
    value: string,
    onChangeText: (v: string) => void,
    numeric = false,
  ) => (
    <View style={s.field}>
      <Text style={s.muted}>{label.replace(/ \d+$/, "")}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        editable={!locked}
        maxLength={numeric ? 16 : label === "Source message" ? 4000 : 256}
        keyboardType={
          numeric
            ? "decimal-pad"
            : label === "Recipient email address"
              ? "email-address"
              : "default"
        }
        autoCapitalize={
          label === "Recipient email address" ? "none" : "sentences"
        }
        autoCorrect={false}
        multiline={label === "Source message"}
        style={s.input}
      />
    </View>
  );
  async function output(kind: "email" | "share" | "copy") {
    if (locked || !ready || !consent || !review) return;
    setBusy(true);
    setError("");
    try {
      const body = orderText(lines);
      if (kind === "email") {
        const url = address.trim()
          ? emailDraft(address, body)
          : "mailto:?subject=Preliminary%20materials%20order&body=" +
            encodeURIComponent(body);
        if (!url) throw Error("Enter one valid email address.");
        if (url.length > 12000)
          throw Error(
            "This email is too long for a mail link. Use Copy instead.",
          );
        await withSystemPicker(() => Linking.openURL(url));
      } else if (kind === "share")
        await withSystemPicker(() =>
          Share.share({ message: body, title: "Preliminary materials order" }),
        );
      else {
        Clipboard.setString(body);
        setError("Preliminary text copied. It has not been sent.");
      }
    } catch (e) {
      setError(
        e instanceof Error &&
          (e.message.startsWith("This email is too long") ||
            e.message.startsWith("Enter one valid"))
          ? e.message
          : "Could not open this option. Try Copy.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <ScrollView
      ref={scroll}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={s.root}
    >
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text style={{ fontWeight: "700", color: "#8dd9ff", fontSize: 12 }}>
          KIREI / MATERIALS
        </Text>
        {onClose && button("Back to purchasing", onClose)}
      </View>
      <Text style={s.heading}>Preliminary order</Text>
      {!onUse && (
        <Text style={s.warning}>
          Draft only. Stock, prices and order placement are unavailable for this
          business.
        </Text>
      )}
      <Text style={s.muted}>
        Review the items before sharing. Leaving this tab clears the draft.
      </Text>
      {lines.length > 0 && !needsExtraction && (
        <View style={s.summary}>
          {lines.map((l, i) => (
            <Pressable
              key={l.id}
              accessibilityRole="button"
              accessibilityLabel={`Edit line ${i + 1}`}
              onPress={() =>
                scroll.current?.scrollTo({
                  y: offsets.current.get(l.id) || 0,
                  animated: false,
                })
              }
              style={{
                flexDirection: "row",
                gap: 12,
                alignItems: "center",
                padding: 12,
              }}
            >
              <View style={s.quantity}>
                <Text
                  style={{ fontSize: 18, fontWeight: "700", color: "#9fdfff" }}
                >
                  {l.quantity || "?"}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={s.title}>
                  {l.item || "New item"}
                </Text>
                <Text
                  style={{
                    color: l.reviewed ? "#83ead0" : "#bbcae0",
                    fontSize: 12,
                    marginTop: 3,
                  }}
                >
                  {l.reviewed
                    ? "Reviewed"
                    : lineIssues(l).length
                      ? "Check details"
                      : "Ready for review"}
                </Text>
              </View>
              <Text style={{ color: "#90cdff", fontWeight: "600" }}>Edit</Text>
            </Pressable>
          ))}
        </View>
      )}
      {field("Source message", text, (v) => {
        setText(v);
        setConsent(false);
        setReview(false);
      })}
      {!!text && (
        <Text style={intent === "request" ? s.muted : s.warning}>
          {
            {
              request:
                "Material request detected on this device. Check quantities and specifications.",
              cancel:
                "Possible cancellation. No order created. Check the original order first.",
              update:
                "This looks like a change or delivery update. Check the previous order first.",
              clarify:
                "Confirm what the sender needs. Add the items manually or clarify the message above.",
            }[intent]
          }
        </Text>
      )}
      {needsExtraction && (
        <Text style={s.warning}>
          The source changed. Extract the lines again before continuing.
        </Text>
      )}
      {button(
        "Extract order lines",
        () =>
          Alert.alert(
            "Replace worksheet lines?",
            "This replaces your current edits with local suggestions from the source text.",
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Extract",
                onPress: () => {
                  lastSource(text);
                  setLines(extractOrder(text, products));
                  setConsent(false);
                  setReview(false);
                },
              },
            ],
          ),
        !text.trim() || intent === "cancel" || intent === "update",
      )}
      {!lines.length && (
        <Text style={s.muted}>
          No items yet. Add a line or enter a message.
        </Text>
      )}
      {lines.map((line, index) => (
        <View
          key={line.id}
          onLayout={(e) => {
            offsets.current.set(line.id, e.nativeEvent.layout.y);
          }}
          style={s.card}
        >
          <Text style={s.title}>
            Line {index + 1}
            {line.reviewed ? " · Reviewed" : ""}
          </Text>
          {field(`Item ${index + 1}`, line.item, (v) =>
            update(line.id, { item: v, productId: null }),
          )}
          {field(
            `Quantity ${index + 1}`,
            line.quantity,
            (v) => update(line.id, { quantity: v }),
            true,
          )}
          {field(`Unit ${index + 1}`, line.unit, (v) =>
            update(line.id, { unit: v }),
          )}
          {field(`Specification ${index + 1}`, line.spec, (v) =>
            update(line.id, { spec: v }),
          )}
          <Text style={s.muted}>
            {line.productId
              ? `Suggested catalogue match: ${products.find((p) => p.id === line.productId)?.name || "Unavailable"}`
              : onUse
                ? "Choose a catalogue match or keep this line unconfirmed."
                : "Confirm the item and unit with your supplier."}
          </Text>
          {matchProducts(line.item, products)
            .slice(0, 8)
            .map((p) => (
              <View key={p.id}>
                {button(`Match line ${index + 1} to ${p.name}`, () =>
                  update(line.id, {
                    productId: p.id,
                    item: p.name,
                    unit: p.unit || line.unit,
                  }),
                )}
              </View>
            ))}
          {line.productId &&
            products.some(
              (p) =>
                p.id === line.productId &&
                (p.unit || "").trim().toLowerCase() !==
                  line.unit.trim().toLowerCase(),
            ) && (
              <Text style={s.warning}>
                Unit differs from the catalogue. Confirm the quantity in
                catalogue units before using this line in purchasing; no
                conversion is assumed.
              </Text>
            )}
          {lineIssues(line).map((issue) => (
            <Text key={issue} style={s.warning}>
              • {issue}
            </Text>
          ))}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={`Reviewed line ${index + 1}`}
            accessibilityState={{ checked: line.reviewed, disabled: locked }}
            disabled={locked}
            onPress={() => {
              setLines((old) =>
                old.map((l) =>
                  l.id === line.id ? { ...l, reviewed: !l.reviewed } : l,
                ),
              );
              setReview(false);
              setConsent(false);
            }}
            style={s.button}
          >
            <Text style={s.buttonText}>
              {line.reviewed
                ? "✓ Reviewed"
                : "Mark reviewed (including open questions)"}
            </Text>
          </Pressable>
          {onUse &&
            button(
              `Use line ${index + 1} in purchasing`,
              () => onUse(line),
              needsExtraction ||
                !line.reviewed ||
                lineIssues(line).length > 0 ||
                !products.some(
                  (p) =>
                    p.id === line.productId &&
                    (p.unit || "").trim().toLowerCase() ===
                      line.unit.trim().toLowerCase(),
                ),
            )}
          {button(`Remove line ${index + 1}`, () => {
            setLines((old) => old.filter((l) => l.id !== line.id));
            setReview(false);
            setConsent(false);
          })}
        </View>
      ))}
      {button(
        "Add order line",
        () => {
          setLines((old) => [
            ...old,
            {
              id: `manual-${Date.now()}`,
              item: "",
              quantity: "",
              unit: "",
              spec: "",
              productId: null,
              reviewed: false,
            },
          ]);
          setReview(false);
          setConsent(false);
        },
        lines.length >= 30,
      )}
      {button("Review preliminary order", () => setReview(true), !ready)}
      {review && (
        <View style={s.card}>
          <Text selectable style={s.preview}>
            {orderText(lines)}
          </Text>
          <Text style={s.warning}>
            Only this preliminary text is included. Check the recipient and open
            questions before sharing outside the company.
          </Text>
          <Text style={s.muted}>
            Leave this blank to choose a contact in your mail app.
          </Text>
          {field("Recipient email address", address, (v) => {
            setAddress(v);
            setConsent(false);
          })}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel="Allow sharing this preliminary order"
            accessibilityState={{ checked: consent, disabled: locked }}
            disabled={locked}
            onPress={() => setConsent(!consent)}
            style={s.button}
          >
            <Text style={s.buttonText}>
              {consent ? "✓ " : ""}I have reviewed this text and its intended
              audience
            </Text>
          </Pressable>
          {button(
            "Open email draft",
            () => void output("email"),
            !consent || (!!address.trim() && !emailDraft(address, "")),
          )}
          {button(
            "Share preliminary order",
            () => void output("share"),
            !consent,
          )}
          {button(
            "Copy preliminary order",
            () => void output("copy"),
            !consent,
          )}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.warning}>
          {error}
        </Text>
      )}
    </ScrollView>
  );
}
const s = StyleSheet.create({
  root: { padding: 14, gap: 12, backgroundColor: "#101a2a" },
  summary: { backgroundColor: "#1b2b42", borderRadius: 18 },
  quantity: {
    backgroundColor: "#244368",
    borderRadius: 12,
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    padding: 4,
    maxWidth: "40%",
  },
  heading: { color: "#fff", fontSize: 23, fontWeight: "700" },
  title: { color: "#fff", fontSize: 16, fontWeight: "600" },
  muted: { color: "#b9c8dd", fontSize: 13, lineHeight: 19 },
  warning: { color: "#f7cc98", fontSize: 13, lineHeight: 20 },
  card: { padding: 14, gap: 10, backgroundColor: "#1b2b42", borderRadius: 18 },
  field: { gap: 5 },
  input: {
    minHeight: 44,
    padding: 10,
    borderRadius: 10,
    backgroundColor: "#0d1828",
    color: "#fff",
    fontSize: 15,
  },
  button: {
    minHeight: 44,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#263f61",
    justifyContent: "center",
  },
  buttonText: { color: "#e5efff", fontSize: 13, fontWeight: "600" },
  preview: { color: "#fff", fontSize: 14, lineHeight: 21 },
});
