import { useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { ArrowLeft, Check } from "lucide-react-native";
import { supabase } from "@/lib/supabase";
import { useActiveBusiness } from "@/lib/active-business";
import { canEdit } from "@/lib/permissions";
import { AddressFields, AddressValue } from "@/components/AddressFields";
import { colors, radius, space } from "@/lib/theme";
import { newOperationId } from "@/lib/payments-ledger";

/** New lead-account form. Payment later promotes the account to Customer. */
export default function NewCustomer() {
  const router = useRouter();
  const { active, role } = useActiveBusiness();
  const [busy, setBusy] = useState(false);
  const operationId = useRef(newOperationId());

  const [name, setName]       = useState("");
  const [company, setCompany] = useState("");
  const [phone, setPhone]     = useState("");
  const [email, setEmail]     = useState("");
  const [addr, setAddr]       = useState<AddressValue>({
    address: "", city: "", state: "", postcode: "",
    country: active?.country ?? "Australia",
  });
  const [notes, setNotes]     = useState("");

  const submit = async () => {
    if (!canEdit(role)) {
      Alert.alert("Read-only access", "Your role cannot create lead accounts.");
      return;
    }
    if (!active || !name.trim()) {
      Alert.alert("Name required");
      return;
    }
    setBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.id) throw new Error("You must be signed in");
      const { data, error } = await supabase.rpc("create_lead_account", {
        p_business_id: active.id, p_actor_id: user.id,
        p_operation_key: operationId.current,
        p_name: name.trim(), p_company: company.trim() || null,
        p_phone: phone.trim() || null, p_email: email.trim() || null,
        p_address: addr.address.trim() || null, p_city: addr.city.trim() || null,
        p_postcode: addr.postcode.trim() || null, p_country: addr.country.trim() || "Australia",
        p_tax_number: null, p_notes: notes.trim() || null,
      }).single();
      if (error) throw error;
      const created = data as { lead_id: string };
      operationId.current = newOperationId();
      router.replace(`/leads/${created.lead_id}` as never);
    } catch (e) {
      Alert.alert("Couldn't save", e instanceof Error ? e.message : "Unknown error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={["top", "left", "right"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm, gap: space.sm }}>
        <Pressable onPress={() => router.back()} hitSlop={10}><ArrowLeft size={22} color={colors.text} /></Pressable>
        <Text style={{ fontSize: 20, fontWeight: "700", color: colors.text }}>New lead account</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }} keyboardShouldPersistTaps="handled">
        <Field label="Name *">
          <TextInput value={name} onChangeText={setName} placeholder="Full name" placeholderTextColor={colors.muted} style={input()} />
        </Field>
        <Field label="Company">
          <TextInput value={company} onChangeText={setCompany} placeholder="Optional" placeholderTextColor={colors.muted} style={input()} />
        </Field>
        <Field label="Phone">
          <TextInput value={phone} onChangeText={setPhone} placeholder="+61 …" keyboardType="phone-pad" placeholderTextColor={colors.muted} style={input()} />
        </Field>
        <Field label="Email">
          <TextInput value={email} onChangeText={setEmail} placeholder="name@example.com" keyboardType="email-address" autoCapitalize="none" placeholderTextColor={colors.muted} style={input()} />
        </Field>

        <AddressFields value={addr} onChange={setAddr} businessCountry={active?.country ?? null} />

        <Field label="Notes">
          <TextInput value={notes} onChangeText={setNotes} placeholder="Internal notes…" multiline numberOfLines={3} placeholderTextColor={colors.muted} style={[input(), { minHeight: 80, textAlignVertical: "top" }]} />
        </Field>

        <Pressable
          onPress={submit}
          disabled={busy}
          style={({ pressed }) => ({
            flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
            padding: space.md, borderRadius: radius.lg,
            backgroundColor: busy ? colors.muted : pressed ? "#0d6e6a" : colors.primary,
            marginTop: space.md,
          })}
        >
          {busy ? <ActivityIndicator color="#fff" /> : <Check size={18} color="#fff" />}
          <Text style={{ color: "#fff", fontSize: 15, fontWeight: "700" }}>Save customer</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const input = () => ({
  fontSize: 15, padding: space.md, borderRadius: radius.md,
  backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hairline, color: colors.text,
});

const fieldLabel = () => ({ fontSize: 11, color: colors.muted, fontWeight: "700" as const, textTransform: "uppercase" as const, letterSpacing: 0.5 });

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={fieldLabel()}>{label}</Text>
      {children}
    </View>
  );
}
