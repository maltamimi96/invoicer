import {
  PortraitProvider,
  ProfilePhoto,
} from "../src/field-preview/ProfilePhoto";
import { portraitAPI } from "./portraits";
import { PrivacyReady } from "../src/field-preview/ScreenSafety";
import BrandLoading from "../src/field-preview/BrandLoading";
import { revokeConversation } from "../src/field-preview/conversationStore";
import { messagePage } from "./history";
import { createMessaging } from "./messaging";
import * as chatMedia from "../src/field-preview/ChatMedia";
import ThreadBridge from "../src/field-preview/ThreadBridge";
import MessageAlerts, { unregister } from "../src/field-preview/MessageAlerts";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { ArrowRight, Eye, EyeOff } from "lucide-react-native";
import * as SecureStore from "expo-secure-store";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { staffAPI } from "./staff";
import { jobRoom } from "./room";
import { uuid } from "expo-modules-core";
import BusinessLogo from "../src/field-preview/BusinessLogo";
import JobRoom from "../src/field-preview/JobRoom";
import App from "../src/field-preview/App";
import {
  accountBusinesses,
  accountJobs,
  type Business,
  type AccountData,
} from "./access";
import {
  automaticUnlock,
  retrySession,
  transientSessionError,
  businessMemory,
  generation,
  tokenKey,
  sessionVault,
  verificationWindow,
} from "./session";

const options = (k: string) => ({
  keychainService: "com.kireihq.field.session.v2",
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  requireAuthentication: k === tokenKey,
  authenticationPrompt: "Unlock your Kirei account",
});
const deviceStore = {
  get: (k: string) => SecureStore.getItemAsync(k, options(k)),
  put: (k: string, v: string) => SecureStore.setItemAsync(k, v, options(k)),
  remove: (k: string) => SecureStore.deleteItemAsync(k, options(k)),
};
const safe = sessionVault(deviceStore);
const lastBusiness = businessMemory(deviceStore);
type Connection = {
  client: SupabaseClient;
  uid: string;
  lastToken: string;
};
type Config = { url: string; publicKey: string };
const navy = "#122239",
  blue = "#1456cf";
export default function Account(config: Config) {
  return (
    <SafeAreaProvider>
      <Gate {...config} />
    </SafeAreaProvider>
  );
}
function Gate({ url, publicKey }: Config) {
  const [email, emailChange] = useState(""),
    [password, passwordChange] = useState(""),
    [show, reveal] = useState(false);
  const [remembered, remember] = useState(false);
  const [busy, loading] = useState(true),
    [message, notice] = useState("");
  const [masked, mask] = useState(AppState.currentState !== "active");
  const [businesses, list] = useState<Business[]>([]);
  const [workspace, display] = useState<AccountData | null>(null);
  const [factor, challenge] = useState(""),
    [code, enter] = useState("");
  const connection = useRef<Connection | null>(null);
  const resumeChat = useRef<{
    uid: string;
    businessId: string;
    role: string;
    target: import("./messaging").Target;
  } | null>(null);
  const [retryWorkspace, setRetryWorkspace] = useState(false);
  const retryId = useRef<string | undefined>(undefined);
  const epoch = useRef(generation()).current;
  const available = true;
  const working = useRef(false),
    signingOut = useRef(false);
  const verification = useRef(verificationWindow()).current;
  const [cleanup, requireCleanup] = useState(false);
  const auto = useRef(automaticUnlock()).current;
  const savedOnDevice = useRef(false);
  const restoreBusy = useRef(false);
  const authenticating = useRef(false);
  const mounted = useRef(true);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const resumeRequested = useRef(false);
  const checkingResume = useRef(false);
  const resumeRef = useRef<() => Promise<void>>(async () => {});
  const loginRef = useRef(login);
  loginRef.current = login;
  const cleanupRef = useRef(cleanup);
  cleanupRef.current = cleanup;
  function rememberDevice(value: boolean) {
    savedOnDevice.current = value;
    remember(value);
  }
  async function restore() {
    if (
      !mounted.current ||
      !auto.pending() ||
      working.current ||
      restoreBusy.current ||
      signingOut.current ||
      cleanupRef.current ||
      connection.current ||
      verification.pending()
    )
      return;
    // A real background transition can invalidate an in-flight refresh.
    // Wait for it to settle before authorizing another protected token read.
    if (authenticating.current) {
      loading(true);
      return;
    }
    restoreBusy.current = true;
    const valid = begin();
    let unlock = false;
    try {
      const saved = await safe.enabled();
      if (!valid()) return;
      rememberDevice(saved);
      unlock = auto.take({
        enabled: saved,
        available,
        active: AppState.currentState === "active",
        blocked: cleanupRef.current || signingOut.current,
      });
    } catch {
      if (valid()) {
        auto.cancel();
        rememberDevice(false);
      }
    } finally {
      restoreBusy.current = false;
      if (valid()) {
        ready();
        if (unlock) void loginRef.current("saved");
      } else if (mounted.current && AppState.currentState === "active") {
        void restoreRef.current();
      }
    }
  }
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  function reset() {
    chatMedia.clearChatCache();
    verification.end();
    setRetryWorkspace(false);
    connection.current = null;
    list([]);
    display(null);
    challenge("");
    enter("");
    passwordChange("");
    emailChange("");
    reveal(false);
  }
  function ready() {
    working.current = false;
    loading(false);
    if (resumeRequested.current && AppState.currentState === "active")
      void Promise.resolve().then(() => resumeRef.current());
  }
  function begin() {
    working.current = true;
    loading(true);
    notice("");
    return epoch.begin();
  }
  function lock() {
    if (signingOut.current) return; // signOut has already cleared the workspace
    epoch.invalidate();
    reset();
    ready();
    notice("");
  }
  useEffect(() => {
    mounted.current = true;
    chatMedia.clearChatCache();
    // The initial loading screen stays visible while checking consent.
    working.current = false;
    void restoreRef.current();
    let backgrounded = false;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        mask(true);
        if (state === "background") {
          backgrounded = true;
          resumeRequested.current = true;
          enter("");
          passwordChange("");
        }
        return;
      }
      if (verification.pending() && !verification.active()) {
        lock();
        mask(false);
        return;
      }
      // Inactive → active can occur again while a background validation is
      // pending. Never lift the privacy cover in the middle of that check.
      if (checkingResume.current) {
        backgrounded = false;
        return;
      }
      if (
        (backgrounded || resumeRequested.current) &&
        workspaceRef.current &&
        connection.current
      ) {
        backgrounded = false;
        void resumeRef.current();
      } else {
        backgrounded = false;
        resumeRequested.current = false;
        mask(false);
        void restoreRef.current();
      }
    });
    return () => {
      mounted.current = false;
      subscription.remove();
      epoch.invalidate();
    };
  }, []);
  async function resume() {
    if (
      !mounted.current ||
      AppState.currentState !== "active" ||
      working.current ||
      signingOut.current
    )
      return;
    const c = connection.current,
      previous = workspaceRef.current;
    resumeRequested.current = false;
    if (!c || !previous) {
      mask(false);
      return;
    }
    checkingResume.current = true;
    const valid = begin();
    try {
      const target = resumeChat.current;
      const business = previous.business;
      const checkThread = async () => {
        if (!target) return;
        if (
          target.uid !== c.uid ||
          target.businessId !== business.id ||
          target.role !== business.role
        )
          throw Error("ACCESS");
        const result = await c.client.rpc("field_message_details", {
          p_business_id: business.id,
          p_kind: target.target.kind,
          p_thread_id: target.target.id,
          p_message_ids: [],
        });
        if (result.error) throw result.error;
        if (!Array.isArray(result.data)) throw Error("ACCESS");
      };
      const [data] = await Promise.all([
        retrySession(
          () => accountJobs(c.client, c.uid, business.id, business),
          valid,
        ),
        retrySession(checkThread, valid),
      ]);
      if (!valid()) return;
      await updateToken(c, valid);
      if (!valid()) return;
      display(data);
      if (AppState.currentState === "active" && !resumeRequested.current)
        mask(false);
    } catch (error) {
      if (!valid()) return;
      // Keep credentials on transport failure, but never reveal the old view.
      display(null);
      if (transientSessionError(error)) {
        retryId.current = previous.business.id;
        setRetryWorkspace(true);
        notice("Couldn’t reconnect. Try again when you’re online.");
      } else {
        reset();
        resumeChat.current = null;
        notice("Your session or access changed. Please sign in again.");
      }
      if (AppState.currentState === "active") mask(false);
    } finally {
      checkingResume.current = false;
      if (valid()) ready();
    }
  }
  resumeRef.current = resume;
  async function signOut() {
    if (signingOut.current) return;
    signingOut.current = true;
    resumeChat.current = null;
    auto.cancel();
    savedOnDevice.current = false;
    const old = connection.current;
    const valid = begin();
    resumeRequested.current = false;
    reset();
    rememberDevice(false);
    requireCleanup(true);
    try {
      await safe.clear();
      requireCleanup(false);
    } catch {
      if (valid())
        notice(
          "Could not clear device storage. Unlock your phone and try again.",
        );
    }
    try {
      await unregister(old?.client, old?.uid);
    } catch {
      if (valid())
        notice(
          "Device access cleared. Phone alerts may continue until you sign in again. You can disable Kirei notifications in phone settings.",
        );
    }
    if (old) await old.client.auth.signOut({ scope: "local" }).catch(() => {});
    signingOut.current = false;
    if (valid()) ready();
  }
  async function updateToken(c: Connection, valid: () => boolean) {
    if (!valid()) return;
    const { data, error } = await c.client.auth.getSession();
    if (error || !data.session || data.session.user.id !== c.uid) throw Error();
    const token = data.session.refresh_token;
    if (token !== c.lastToken && valid()) {
      if (await safe.save(token, valid)) {
        c.lastToken = token;
        if (valid()) rememberDevice(true);
      }
    }
  }
  async function load(
    c: Connection,
    id: string,
    valid: () => boolean,
    selected?: Business,
  ) {
    const data = await retrySession(
      () => accountJobs(c.client, c.uid, id, selected),
      valid,
    );
    if (!valid()) return;
    await updateToken(c, valid);
    if (!valid()) return;
    // This preference is written only after accountJobs has revalidated access.
    await lastBusiness.save(c.uid, data.business.id, valid).catch(() => {});
    if (valid()) display(data);
  }
  async function choose(id?: string) {
    const c = connection.current;
    if (!c || working.current) return;
    const valid = begin();
    setRetryWorkspace(false);
    try {
      if (id)
        await load(
          c,
          id,
          valid,
          businesses.find((b) => b.id === id),
        );
      else {
        display(null);
        list([]);
        const all = await retrySession(
          () => accountBusinesses(c.client, c.uid),
          valid,
        );
        if (valid() && all.length) list(all);
        else throw Error();
      }
    } catch (error) {
      if (valid()) {
        if (transientSessionError(error)) {
          display(null);
          retryId.current = id;
          setRetryWorkspace(true);
          notice(
            "Couldn’t reconnect. Your sign-in is still available. Try again when you’re online.",
          );
        } else {
          reset();
          notice("We couldn’t confirm your access. Please sign in again.");
        }
      }
    } finally {
      if (valid()) ready();
    }
  }
  useEffect(() => {
    if (!workspace) return;
    const timer = setTimeout(() => void choose(workspace.business.id), 120000);
    return () => clearTimeout(timer);
  }, [workspace]);
  async function login(method: "password" | "saved" | "totp") {
    if (working.current || authenticating.current || cleanup) return;
    authenticating.current = true;
    if (method === "password") resumeChat.current = null;
    auto.cancel();
    const valid = begin();
    let authenticated = false;
    let failure =
      "Check your email and password or try again when you’re online.";
    try {
      let c = connection.current;
      if (method === "totp") {
        if (!c || !factor || !verification.active()) {
          failure = "Verification expired. Sign in again.";
          throw Error();
        }
        failure = "Check your authenticator code and sign in again.";
        const response = await c.client.auth.mfa.challengeAndVerify({
          factorId: factor,
          code: code.trim(),
        });
        if (response.error) throw Error();
        if (!valid()) return;
        verification.end();
        challenge("");
        enter("");
      } else {
        const client = createClient(url, publicKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
            storageKey: "kirei-field-v2",
          },
        });
        const restoring = method === "saved";
        if (restoring)
          failure =
            "Could not restore your session. Try again when online, or sign in with your password.";
        const token = restoring ? await safe.unlock() : null;
        if (!valid()) return;
        if (restoring && !token) {
          rememberDevice(false);
          throw Error();
        }
        const response = await retrySession(async () => {
          const result = token
            ? await client.auth.refreshSession({ refresh_token: token })
            : await client.auth.signInWithPassword({
                email: email.trim().toLowerCase(),
                password,
              });
          if (result.error) throw result.error;
          return result;
        }, valid);
        // A server rotation must survive ordinary background invalidation, but
        // must never survive explicit logout or removed device consent.
        let rotated = false;
        if (restoring && response.data.session) {
          rotated = await safe.save(
            response.data.session.refresh_token,
            () =>
              mounted.current && savedOnDevice.current && !signingOut.current,
          );
        }
        if (!valid()) return;
        passwordChange("");
        reveal(false);
        if (response.error || !response.data.session || !response.data.user)
          throw Error();
        if (!restoring) {
          await safe.clear();
          if (!valid()) return;
          rememberDevice(false);
        }
        c = {
          client,
          uid: response.data.user.id,
          lastToken: rotated ? response.data.session.refresh_token : "",
        };
        connection.current = c;
        const factors =
          response.data.user.factors?.filter((f) => f.status === "verified") ||
          [];
        if (factors.length) {
          const assurance =
            await client.auth.mfa.getAuthenticatorAssuranceLevel();
          if (!valid()) return;
          if (assurance.error) throw Error();
          if (assurance.data.currentLevel !== "aal2") {
            const totp = factors.find((f) => f.factor_type === "totp");
            if (!totp) {
              failure =
                "Use Kirei on the web to complete account verification.";
              throw Error();
            }
            verification.start();
            challenge(totp.id);
            return;
          }
        }
      }
      authenticated = true;
      // Persist only after MFA is satisfied, before unrelated business reads.
      await updateToken(c, valid);
      if (!valid()) return;
      failure =
        "No active business could be confirmed. Check your connection or contact your administrator.";
      const all = await retrySession(
        () => accountBusinesses(c!.client, c!.uid),
        valid,
      );
      if (!valid()) return;
      if (!all.length) throw Error();
      failure =
        "Could not open your workspace. Try reconnecting or sign in again.";
      const previous = await lastBusiness
        .restore(c.uid, all)
        .catch(() => (all.length === 1 ? all[0].id : null));
      if (!valid()) return;
      list(all);
      if (previous)
        await load(
          c,
          previous,
          valid,
          all.find((b) => b.id === previous),
        );
    } catch (error) {
      if (valid()) {
        if (
          authenticated &&
          connection.current &&
          transientSessionError(error)
        ) {
          display(null);
          retryId.current = undefined;
          setRetryWorkspace(true);
          notice("Couldn’t reconnect. Try again when you’re online.");
        } else {
          reset();
          notice(failure);
        }
      }
    } finally {
      authenticating.current = false;
      if (valid()) ready();
      else if (mounted.current && AppState.currentState === "active")
        void restoreRef.current();
    }
  }
  const account = workspace?.business;
  const room = React.useMemo(() => {
    const c = connection.current;
    if (!account || !c) return undefined;
    let open = true;
    return {
      portraits: portraitAPI(
        c.client,
        c.uid,
        account.id,
        () => open && connection.current === c,
      ),
      integration: {
        purge: (t: import("./messaging").Target) =>
          revokeConversation([c.uid, account.id, t.kind, t.id].join(".")),
        api: createMessaging(
          c.client,
          c.uid,
          account,
          () => open && connection.current === c,
          uuid.v4,
          chatMedia,
          messagePage,
        ),
        Thread: ThreadBridge,
        Notifications: MessageAlerts,
      },
      staff: staffAPI(
        c.client,
        c.uid,
        account,
        () => open && connection.current === c,
        uuid.v4,
      ),
      api: jobRoom(
        c.client,
        c.uid,
        account,
        () => open && connection.current === c,
        uuid.v4,
      ),
      close: () => {
        open = false;
      },
    };
  }, [account?.id, account?.role]);
  useEffect(() => () => room?.close(), [room]);
  return (
    <PrivacyReady.Provider value={!masked}>
      <View style={{ flex: 1, backgroundColor: navy }}>
        <View
          style={{ flex: 1, opacity: masked ? 0 : 1 }}
          pointerEvents={masked ? "none" : "auto"}
          accessibilityElementsHidden={masked}
          importantForAccessibility={masked ? "no-hide-descendants" : "auto"}
        >
          {busy && !workspace ? (
            <BrandLoading
              label={remembered ? "Opening Kirei" : "Loading Kirei"}
            />
          ) : workspace && account && room ? (
            <PortraitProvider
              key={account.id + account.role + room.portraits.uid}
              api={room.portraits}
            >
              <App
                resumeChat={resumeChat}
                profile={<ProfilePhoto />}
                key={account.id + account.role}
                snapshot={workspace}
                account={account}
                staff={room?.staff}
                integration={room?.integration}
                room={room?.api}
                Room={JobRoom}
                created={(job) =>
                  display((old) =>
                    old && old.business.id === account.id
                      ? {
                          ...old,
                          jobs: [
                            job,
                            ...old.jobs.filter((j) => j.id !== job.id),
                          ].slice(0, 200),
                        }
                      : old,
                  )
                }
                busy={busy}
                refresh={() => void choose(account.id)}
                close={() => void signOut()}
                switchBusiness={
                  businesses.length > 1
                    ? () =>
                        Alert.alert(
                          "Switch business?",
                          "Saved chat drafts stay with this business on this device. Unsent attachments and unfinished forms will be cleared.",
                          [
                            { text: "Cancel" },
                            {
                              text: "Switch",
                              onPress: () => {
                                resumeChat.current = null;
                                void choose();
                              },
                            },
                          ],
                        )
                    : undefined
                }
              />
            </PortraitProvider>
          ) : (
            <SafeAreaView style={{ flex: 1, backgroundColor: "#f5f7fb" }}>
              <StatusBar barStyle="dark-content" />
              <KeyboardAvoidingView
                behavior={Platform.OS === "ios" ? "padding" : "height"}
                style={{ flex: 1 }}
              >
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={s.content}
                >
                  <View style={s.wrapper}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        marginBottom: 16,
                      }}
                    >
                      <Image
                        source={require("../assets/icon.png")}
                        style={{ height: 42, width: 42, borderRadius: 11 }}
                      />
                      <Text
                        style={{ fontSize: 21, fontWeight: "700", color: navy }}
                      >
                        Kirei HQ
                      </Text>
                    </View>
                    <Text accessibilityRole="header" style={s.heading}>
                      {businesses.length
                        ? "Choose a business"
                        : factor
                          ? "Verify your sign-in"
                          : "Welcome back"}
                    </Text>
                    {cleanup ? (
                      <>
                        <Text style={s.hint}>
                          {message || "Clearing your sign-in from this device…"}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          style={s.business}
                          disabled={busy}
                          onPress={() => void signOut()}
                        >
                          <Text style={s.link}>Retry sign-out</Text>
                        </Pressable>
                      </>
                    ) : retryWorkspace ? (
                      <>
                        <Text style={s.hint}>{message}</Text>
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          style={s.business}
                          onPress={() => void choose(retryId.current)}
                        >
                          <Text style={s.link}>Try reconnecting</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          style={s.secondary}
                          onPress={() => void signOut()}
                        >
                          <Text style={s.link}>Sign out</Text>
                        </Pressable>
                      </>
                    ) : businesses.length ? (
                      <>
                        {businesses.map((b) => (
                          <Pressable
                            key={b.id}
                            accessibilityRole="button"
                            disabled={busy}
                            style={s.business}
                            onPress={() => void choose(b.id)}
                          >
                            <BusinessLogo business={b} />
                            <View style={{ flex: 1 }}>
                              <Text style={s.label}>{b.name}</Text>
                              <Text style={s.hint}>{b.role}</Text>
                            </View>
                            <ArrowRight color={blue} />
                          </Pressable>
                        ))}
                        <Pressable
                          style={s.secondary}
                          onPress={() => void signOut()}
                          accessibilityRole="button"
                        >
                          <Text style={s.link}>Sign out</Text>
                        </Pressable>
                      </>
                    ) : (
                      <>
                        {factor ? (
                          <>
                            <Text style={s.hint}>
                              Enter the six-digit code from your authenticator
                              app.
                            </Text>
                            <TextInput
                              style={s.input}
                              value={code}
                              accessibilityLabel="Authenticator code"
                              keyboardType="number-pad"
                              maxLength={6}
                              autoComplete="one-time-code"
                              onChangeText={enter}
                            />
                            <Pressable
                              style={s.secondary}
                              onPress={() => void signOut()}
                            >
                              <Text style={s.link}>Cancel</Text>
                            </Pressable>
                          </>
                        ) : (
                          <>
                            <Text style={s.hint}>
                              Sign in with your existing Kirei account.
                            </Text>
                            {remembered && (
                              <>
                                <Pressable
                                  accessibilityRole="button"
                                  style={s.secondary}
                                  disabled={busy}
                                  onPress={() => void login("saved")}
                                >
                                  <Text style={s.link}>Try reconnecting</Text>
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  style={s.secondary}
                                  disabled={busy}
                                  onPress={() => void signOut()}
                                >
                                  <Text style={s.link}>Forget this device</Text>
                                </Pressable>
                              </>
                            )}
                            <Text style={s.label}>Email</Text>
                            <TextInput
                              accessibilityLabel="Email"
                              style={s.input}
                              keyboardType="email-address"
                              autoCapitalize="none"
                              autoCorrect={false}
                              autoComplete="username"
                              value={email}
                              onChangeText={emailChange}
                              editable={!busy}
                            />
                            <Text style={s.label}>Password</Text>
                            <View
                              style={[
                                s.input,
                                { flexDirection: "row", paddingRight: 0 },
                              ]}
                            >
                              <TextInput
                                style={{ flex: 1, fontSize: 17, color: navy }}
                                accessibilityLabel="Password"
                                autoCapitalize="none"
                                autoCorrect={false}
                                autoComplete="current-password"
                                secureTextEntry={!show}
                                value={password}
                                onChangeText={passwordChange}
                                editable={!busy}
                                onSubmitEditing={() => {
                                  if (email.trim() && password)
                                    void login("password");
                                }}
                              />
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={
                                  show ? "Hide password" : "Show password"
                                }
                                style={{
                                  width: 50,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                                onPress={() => reveal(!show)}
                              >
                                {show ? (
                                  <EyeOff color={navy} />
                                ) : (
                                  <Eye color={navy} />
                                )}
                              </Pressable>
                            </View>
                            <Text style={s.hint}>
                              You’ll stay signed in on this device until you
                              sign out.
                            </Text>
                          </>
                        )}
                        {message && (
                          <Text
                            accessibilityRole="alert"
                            style={{ color: "#aa2c1a", fontSize: 15 }}
                          >
                            {message}
                          </Text>
                        )}
                        <Pressable
                          accessibilityRole="button"
                          disabled={
                            busy ||
                            (factor
                              ? code.length !== 6
                              : !email.trim() || !password)
                          }
                          style={[
                            s.primary,
                            (busy ||
                              (factor
                                ? code.length !== 6
                                : !email.trim() || !password)) && {
                              backgroundColor: "#516682",
                            },
                          ]}
                          onPress={() =>
                            void login(factor ? "totp" : "password")
                          }
                        >
                          {busy ? (
                            <ActivityIndicator color="white" />
                          ) : (
                            <Text
                              style={{
                                fontSize: 17,
                                fontWeight: "700",
                                color: "white",
                              }}
                            >
                              {factor ? "Verify" : "Sign in"}
                            </Text>
                          )}
                        </Pressable>
                      </>
                    )}
                  </View>
                </ScrollView>
              </KeyboardAvoidingView>
            </SafeAreaView>
          )}
        </View>
        {masked && (
          <View
            accessibilityViewIsModal
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: navy,
                justifyContent: "center",
                alignItems: "center",
              },
            ]}
          >
            <BrandLoading label="Opening Kirei" />
          </View>
        )}
      </View>
    </PrivacyReady.Provider>
  );
}
const s = StyleSheet.create({
  content: {
    padding: 24,
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  wrapper: { gap: 13, maxWidth: 440, width: "100%" },
  heading: { fontSize: 32, letterSpacing: -1, color: navy, fontWeight: "800" },
  hint: { fontSize: 16, lineHeight: 23, color: "#53647b" },
  label: { fontSize: 16, fontWeight: "600", color: navy },
  input: {
    fontSize: 17,
    color: navy,
    backgroundColor: "white",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#cdd7e3",
    minHeight: 54,
    paddingHorizontal: 15,
  },
  business: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#d8e1ef",
    backgroundColor: "white",
  },
  primary: {
    minHeight: 54,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: blue,
    borderRadius: 16,
  },
  secondary: { minHeight: 48, justifyContent: "center", alignItems: "center" },
  link: { color: blue, fontSize: 16, fontWeight: "600", flexShrink: 1 },
});
