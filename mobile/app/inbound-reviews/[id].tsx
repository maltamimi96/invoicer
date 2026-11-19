import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { AlertTriangle, ArrowLeft } from "lucide-react-native";
import { useActiveBusiness } from "@/lib/active-business";
import { getMobileInboundReview, type InboundReviewDetail } from "@/lib/inbound-reviews";
import { useResponsive } from "@/lib/responsive";
import { colors, radius, space } from "@/lib/theme";
import { supabase } from "@/lib/supabase";

const REVIEW_TYPE_LABELS: Record<string, string> = {
  inbound_identity_incomplete: "Incomplete identity",
  inbound_identity_conflict: "Identity conflict",
  inbound_continuation_conflict: "Continuation conflict",
  inbound_event_conflict: "Changed submission conflict",
};

function label(value: string | null): string {
  if (!value) return "Not provided";
  return value.replace(/[_-]/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function formatQueuedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
}

type BoundReview = {
  identity: string;
  review: InboundReviewDetail | null;
  error: boolean;
};

export default function InboundReviewDetailScreen() {
  const router = useRouter();
  const responsive = useResponsive();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const reviewId = typeof params.id === "string" ? params.id : null;
  const { active, role, loading: businessLoading } = useActiveBusiness();
  const allowed = role === "owner" || role === "admin";
  const requestVersion = useRef(0);
  const authVersion = useRef(0);
  const authUserIdRef = useRef<string | null>(null);
  const currentIdentityRef = useRef<string | null>(null);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [boundReview, setBoundReview] = useState<BoundReview | null>(null);
  const currentIdentity = authUserId && active?.id && reviewId && allowed
    ? `${authUserId}:${active.id}:${reviewId}`
    : null;
  currentIdentityRef.current = currentIdentity;
  const result = boundReview?.identity === currentIdentity ? boundReview : null;
  const review = result?.review ?? null;

  const clearPrivateState = useCallback(() => {
    requestVersion.current += 1;
    setBoundReview(null);
  }, []);

  const load = useCallback(async () => {
    const businessId = active?.id;
    const requestIdentity = currentIdentity;
    const request = ++requestVersion.current;
    setBoundReview(null);
    if (!businessId || !reviewId || !requestIdentity) return;

    try {
      const loadedReview = await getMobileInboundReview(businessId, reviewId);
      if (request !== requestVersion.current || currentIdentityRef.current !== requestIdentity) return;
      setBoundReview({ identity: requestIdentity, review: loadedReview, error: false });
    } catch {
      if (request !== requestVersion.current || currentIdentityRef.current !== requestIdentity) return;
      setBoundReview({ identity: requestIdentity, review: null, error: true });
    }
  }, [active?.id, currentIdentity, reviewId]);

  useFocusEffect(useCallback(() => {
    if (AppState.currentState === "active") void load();
    else clearPrivateState();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
      else clearPrivateState();
    });
    return () => {
      appState.remove();
      clearPrivateState();
    };
  }, [clearPrivateState, load]));

  useEffect(() => {
    let mounted = true;
    const readVersion = ++authVersion.current;
    void supabase.auth.getSession()
      .then(({ data }) => {
        if (!mounted || readVersion !== authVersion.current) return;
        const nextUserId = data.session?.user.id ?? null;
        if (authUserIdRef.current !== nextUserId) {
          authUserIdRef.current = nextUserId;
          currentIdentityRef.current = null;
          clearPrivateState();
        }
        setAuthUserId(nextUserId);
        setAuthResolved(true);
      })
      .catch(() => {
        if (!mounted || readVersion !== authVersion.current) return;
        authUserIdRef.current = null;
        currentIdentityRef.current = null;
        clearPrivateState();
        setAuthUserId(null);
        setAuthResolved(true);
      });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      authVersion.current += 1;
      const nextUserId = session?.user.id ?? null;
      if (authUserIdRef.current !== nextUserId) {
        authUserIdRef.current = nextUserId;
        currentIdentityRef.current = null;
        clearPrivateState();
      }
      setAuthUserId(nextUserId);
      setAuthResolved(true);
    });
    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, [clearPrivateState]);

  const refused = authResolved && !businessLoading && (!authUserId || !active || !allowed || !reviewId);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={["top", "left", "right"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" hitSlop={10}>
          <ArrowLeft size={22} color={colors.text} />
        </Pressable>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 18, fontWeight: "700", color: colors.text }}>Inbound review</Text>
      </View>

      {businessLoading || !authResolved || (!refused && !result) ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : refused || result?.error || !review ? (
        <View style={{ margin: space.lg, padding: space.lg, alignItems: "center", gap: space.sm, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hairline }}>
          <AlertTriangle size={24} color={colors.roseDeep} />
          <Text style={{ fontSize: 17, fontWeight: "700", color: colors.text }}>Review unavailable</Text>
          <Text style={{ textAlign: "center", fontSize: 13, lineHeight: 19, color: colors.muted }}>
            This review cannot be displayed.
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: space.xxl, gap: space.md, ...responsive.containerStyle }}>
          <View style={{ padding: space.md, borderRadius: radius.lg, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.hairline }}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: colors.text }}>
              This mobile screen is read-only. Use the web app to resolve incomplete-identity reviews; conflicts remain read-only.
            </Text>
          </View>

          {review.reviewType === "inbound_event_conflict" ? (
            <View style={{ padding: space.md, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hairline }}>
              <Text style={{ fontSize: 13, lineHeight: 19, color: colors.text }}>
                Only original submission is available; changed submission was not retained.
              </Text>
            </View>
          ) : null}

          <Section title="Review">
            <Field label="Type" value={REVIEW_TYPE_LABELS[review.reviewType] ?? "Inbound review"} />
            <Field label="Status" value="Open" />
            <Field label="Queued" value={formatQueuedAt(review.createdAt)} />
            <Field label="Reason" value={label(review.reasonCode)} />
            <Field label="Source category" value={label(review.sourceCategory)} />
            <Field label="Source namespace" value={review.sourceNamespace ?? "Not provided"} />
            <Field label="Evidence" value={review.evidenceAvailable ? "Original evidence available" : "Evidence unavailable"} />
          </Section>

          {!review.evidenceAvailable || !review.original ? (
            <Section title="Original submission">
              <Text style={{ fontSize: 13, color: colors.roseDeep }}>Evidence unavailable</Text>
            </Section>
          ) : (
            <Section title="Original submission">
              <Field label="Name" value={review.original.name ?? "Not provided"} />
              <Field label="Email" value={review.original.email ?? "Not provided"} />
              <Field label="Phone" value={review.original.phone ?? "Not provided"} />
              <Field label="Subject" value={review.original.subject ?? "Not provided"} />
              <Field label="Service" value={review.original.service ?? "Not provided"} />
              <Field label="Suburb" value={review.original.suburb ?? "Not provided"} />
            </Section>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ padding: space.md, gap: 10, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hairline }}>
      <Text style={{ fontSize: 11, color: colors.muted, textTransform: "uppercase", letterSpacing: 0.6, fontWeight: "700" }}>{title}</Text>
      {children}
    </View>
  );
}

function Field({ label: fieldLabel, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ fontSize: 11, color: colors.muted }}>{fieldLabel}</Text>
      <Text selectable style={{ fontSize: 14, lineHeight: 20, color: colors.text }}>{value}</Text>
    </View>
  );
}
