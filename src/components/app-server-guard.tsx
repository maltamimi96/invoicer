"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  beginReachabilityProbe,
  createReachabilityProbeState,
  invalidateReachabilityProbe,
  probeAppServer,
  settleReachabilityProbe,
} from "@/lib/app-reachability";

const PROBE_INTERVAL_MS = 60_000;
const EVENT_DEBOUNCE_MS = 250;

export function AppServerGuard({ children }: { children: React.ReactNode }) {
  // The server and first client render share this simple blocker. Radix mounts
  // only after hydration, so its portal/focus guards cannot be mutated before
  // React claims the server markup.
  const [mounted, setMounted] = useState(false);
  // Fail closed on first hydration: stale controls never get a usable window
  // while the initial bounded probe is still deciding server reachability.
  const [unavailable, setUnavailable] = useState(true);
  // Starts false so an offline mount still offers a usable manual retry. An
  // online mount immediately flips this while its first probe runs.
  const [checking, setChecking] = useState(false);
  const probeState = useRef(createReachabilityProbeState());
  const retryButton = useRef<HTMLButtonElement>(null);

  const checkServer = useCallback(async () => {
    // Focus, online and interval events can arrive together. One probe is
    // enough, and avoids turning a health check into background traffic.
    const current = beginReachabilityProbe(probeState.current);
    if (current === null) return;

    setChecking(true);

    const reachable = await probeAppServer();
    const outcome = settleReachabilityProbe(probeState.current, current, reachable);
    if (outcome) {
      // Only a validated marker response clears the blocker. navigator.onLine
      // and browser events are triggers, never proof of server reachability.
      setUnavailable(outcome.unavailable);
    }

    if (probeState.current.inFlight === null) {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const scheduleCheck = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void checkServer(), EVENT_DEBOUNCE_MS);
    };
    const markOffline = () => {
      // Invalidates a successful response already in flight. A later validated
      // probe is the only path back to the usable state.
      invalidateReachabilityProbe(probeState.current);
      setChecking(false);
      setUnavailable(true);
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") scheduleCheck();
    };

    if (!navigator.onLine) markOffline();
    else void checkServer();

    window.addEventListener("offline", markOffline);
    window.addEventListener("online", scheduleCheck);
    window.addEventListener("focus", scheduleCheck);
    document.addEventListener("visibilitychange", onFocus);
    const interval = setInterval(() => void checkServer(), PROBE_INTERVAL_MS);

    return () => {
      // Strict Mode performs setup → cleanup → setup in development.
      // Releasing this lease lets the second setup start its own healthy probe;
      // the first result remains stale and cannot alter the new lifecycle.
      invalidateReachabilityProbe(probeState.current);
      if (debounce) clearTimeout(debounce);
      clearInterval(interval);
      window.removeEventListener("offline", markOffline);
      window.removeEventListener("online", scheduleCheck);
      window.removeEventListener("focus", scheduleCheck);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [checkServer]);

  const blocked = !mounted || unavailable;
  const guardedContent = (
    <div
      className="contents"
      inert={blocked ? true : undefined}
      data-app-server-content={blocked ? "blocked" : "available"}
    >
      {children}
    </div>
  );

  if (!mounted) {
    return (
      <>
        {guardedContent}
        <div
          className="fixed inset-0 z-[500] flex items-center justify-center bg-background p-5"
          role="alert"
          aria-live="assertive"
          data-app-server-guard="pre-hydration"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-2xl">
            <h2 className="text-2xl font-bold">Checking Kirei…</h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              Checking whether this Kirei app server can be reached. Your page and draft stay in place.
            </p>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {guardedContent}
      <AlertDialog open={unavailable} onOpenChange={() => {}}>
        <AlertDialogContent
          className="z-[500] max-w-md text-center"
          onEscapeKeyDown={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            retryButton.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-center text-2xl">
              {checking ? "Checking Kirei…" : "Kirei is unavailable"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-center leading-6">
              {checking
                ? "Checking whether this Kirei app server can be reached. Your page and draft stay in place."
                : "This page may be stale and changes will not save while the app server cannot be reached. Your draft stays on this page; Kirei will not reload it automatically."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-center">
            <Button ref={retryButton} onClick={() => void checkServer()} disabled={checking}>
              {checking ? "Checking…" : "Retry"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
