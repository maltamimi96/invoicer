import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, FlatList, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { AlertTriangle, ArrowLeft, ChevronRight, Inbox } from "lucide-react-native";
import { useActiveBusiness } from "@/lib/active-business";
import {
  listMobileInboundReviews,
  type InboundReviewSummary,
} from "@/lib/inbound-reviews";
import { colors, radius, space } from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { BrandedRefresh } from "@/components/BrandedRefresh";
import { EmptyState } from "@/components/EmptyState";
import { FadeIn } from "@/components/FadeIn";
import { SkeletonRow } from "@/components/Skeleton";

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

type BoundPage = {
  identity: string;
  items: InboundReviewSummary[];
  nextCursor: string | null;
  error: boolean;
};

export default function InboundReviewsList() {
  const router = useRouter();
  const { active, role, loading: businessLoading } = useActiveBusiness();
  const allowed = role === "owner" || role === "admin";
  const requestVersion = useRef(0);
  const authVersion = useRef(0);
  const authUserIdRef = useRef<string | null>(null);
  const currentIdentityRef = useRef<string | null>(null);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [boundPage, setBoundPage] = useState<BoundPage | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const currentIdentity = authUserId && active?.id && allowed
    ? `${authUserId}:${active.id}`
    : null;
  currentIdentityRef.current = currentIdentity;
  const page = boundPage?.identity === currentIdentity ? boundPage : null;

  const clearPrivateState = useCallback(() => {
    requestVersion.current += 1;
    setBoundPage(null);
    setRefreshing(false);
    setLoadingMore(false);
  }, []);

  const loadFirstPage = useCallback(async (preserveItems = false) => {
    const businessId = active?.id;
    const requestIdentity = currentIdentity;
    const request = ++requestVersion.current;
    if (!businessId || !requestIdentity) {
      setBoundPage(null);
      return;
    }

    if (!preserveItems) setBoundPage(null);
    else setBoundPage((current) => current?.identity === requestIdentity ? { ...current, error: false } : null);
    try {
      const result = await listMobileInboundReviews(businessId, { limit: 25 });
      if (request !== requestVersion.current || currentIdentityRef.current !== requestIdentity) return;
      setBoundPage({ identity: requestIdentity, items: result.items, nextCursor: result.nextCursor, error: false });
    } catch {
      if (request !== requestVersion.current || currentIdentityRef.current !== requestIdentity) return;
      setBoundPage({ identity: requestIdentity, items: [], nextCursor: null, error: true });
    }
  }, [active?.id, currentIdentity]);

  useFocusEffect(useCallback(() => {
    if (AppState.currentState === "active") void loadFirstPage();
    else clearPrivateState();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void loadFirstPage();
      else clearPrivateState();
    });
    return () => {
      appState.remove();
      clearPrivateState();
    };
  }, [clearPrivateState, loadFirstPage]));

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

  const refresh = async () => {
    setRefreshing(true);
    await loadFirstPage(true);
    setRefreshing(false);
  };

  const loadMore = async () => {
    const businessId = active?.id;
    const requestIdentity = currentIdentity;
    const cursor = page?.nextCursor;
    if (!businessId || !requestIdentity || !cursor || loadingMore) return;

    setLoadingMore(true);
    const request = ++requestVersion.current;
    try {
      const result = await listMobileInboundReviews(businessId, { limit: 25, cursor });
      if (request !== requestVersion.current || currentIdentityRef.current !== requestIdentity) return;
      setBoundPage((current) => {
        if (current?.identity !== requestIdentity) return current;
        const merged = new Map(current.items.map((item) => [item.id, item]));
        result.items.forEach((item) => merged.set(item.id, item));
        return { identity: requestIdentity, items: Array.from(merged.values()), nextCursor: result.nextCursor, error: false };
      });
    } catch {
      if (request === requestVersion.current && currentIdentityRef.current === requestIdentity) {
        setBoundPage((current) => current?.identity === requestIdentity
          ? { ...current, nextCursor: null, error: true }
          : current);
      }
    } finally {
      if (request === requestVersion.current) setLoadingMore(false);
    }
  };

  const refusal = authResolved && !businessLoading && (!authUserId || !active || !allowed);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={["top", "left", "right"]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" hitSlop={10}>
          <ArrowLeft size={22} color={colors.text} />
        </Pressable>
        <Text style={{ flex: 1, fontSize: 20, fontWeight: "700", color: colors.text }}>Inbound reviews</Text>
      </View>

      <View style={{ marginHorizontal: space.lg, marginBottom: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.hairline }}>
        <Text style={{ fontSize: 13, lineHeight: 19, color: colors.text }}>
          This mobile screen is read-only. Use the web app to resolve incomplete-identity reviews; conflicts remain read-only.
        </Text>
      </View>

      {businessLoading || !authResolved ? (
        <View style={{ paddingHorizontal: space.lg, gap: 4 }}>
          {Array.from({ length: 5 }).map((_, index) => <SkeletonRow key={index} />)}
        </View>
      ) : refusal ? (
        <MessageCard
          icon={<AlertTriangle size={24} color={colors.roseDeep} />}
          title="Review unavailable"
          body="Owner or admin access is required."
        />
      ) : page === null ? (
        <View style={{ paddingHorizontal: space.lg, gap: 4 }}>
          {Array.from({ length: 5 }).map((_, index) => <SkeletonRow key={index} />)}
        </View>
      ) : page.error && page.items.length === 0 ? (
        <MessageCard
          icon={<AlertTriangle size={24} color={colors.roseDeep} />}
          title="Review unavailable"
          body="The review queue could not be loaded."
          action="Try again"
          onPress={() => void loadFirstPage()}
        />
      ) : page.items.length === 0 ? (
        <EmptyState
          icon={<Inbox size={32} color="#fff" />}
          title="No open inbound reviews"
          subtitle="Incomplete or conflicting submissions that need attention will appear here."
          gradient="primary"
        />
      ) : (
        <FlatList
          data={page.items}
          keyExtractor={(item) => item.id}
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews
          contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xxl }}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          refreshControl={<BrandedRefresh refreshing={refreshing} onRefresh={() => void refresh()} />}
          ListFooterComponent={page.nextCursor ? (
            <Pressable
              onPress={() => void loadMore()}
              disabled={loadingMore}
              style={({ pressed }) => ({
                alignSelf: "center", marginTop: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm,
                borderRadius: radius.md, backgroundColor: pressed ? colors.muted : colors.card,
                borderWidth: 1, borderColor: colors.hairline, opacity: loadingMore ? 0.65 : 1,
              })}
            >
              {loadingMore ? <ActivityIndicator color={colors.primary} /> : <Text style={{ color: colors.primary, fontWeight: "700" }}>Load more</Text>}
            </Pressable>
          ) : page.error ? <Text style={{ padding: space.md, textAlign: "center", color: colors.roseDeep }}>Review unavailable</Text> : null}
          renderItem={({ item, index }) => (
            <FadeIn delay={Math.min(index * 30, 240)}>
              <Pressable
                onPress={() => router.push(`/inbound-reviews/${item.id}` as never)}
                style={({ pressed }) => ({
                  padding: space.md, gap: 7, borderRadius: radius.lg,
                  backgroundColor: pressed ? colors.muted : colors.card,
                  borderWidth: 1, borderColor: colors.hairline,
                })}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
                      {REVIEW_TYPE_LABELS[item.reviewType] ?? "Inbound review"}
                    </Text>
                    <Text style={{ marginTop: 2, fontSize: 12, color: colors.muted }}>Queued {formatQueuedAt(item.createdAt)}</Text>
                  </View>
                  <ChevronRight size={18} color={colors.muted} />
                </View>
                <Text style={{ fontSize: 12, color: colors.text }}>Reason: {label(item.reasonCode)}</Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>Source: {label(item.sourceCategory)}</Text>
                <Text style={{ fontSize: 11, fontWeight: "600", color: item.evidenceAvailable ? colors.primary : colors.roseDeep }}>
                  {item.evidenceAvailable ? "Original evidence available" : "Evidence unavailable"}
                </Text>
              </Pressable>
            </FadeIn>
          )}
        />
      )}
    </SafeAreaView>
  );
}

function MessageCard({
  icon,
  title,
  body,
  action,
  onPress,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: string;
  onPress?: () => void;
}) {
  return (
    <View style={{ marginHorizontal: space.lg, padding: space.lg, alignItems: "center", gap: space.sm, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hairline }}>
      {icon}
      <Text style={{ fontSize: 17, fontWeight: "700", color: colors.text }}>{title}</Text>
      <Text style={{ textAlign: "center", fontSize: 13, lineHeight: 19, color: colors.muted }}>{body}</Text>
      {action && onPress ? (
        <Pressable onPress={onPress} style={({ pressed }) => ({ paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: pressed ? colors.muted : colors.primarySoft })}>
          <Text style={{ color: colors.primary, fontWeight: "700" }}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
