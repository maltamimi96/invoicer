"use client";

import { useEffect } from "react";

export function PWARegister() {
  useEffect(() => {
    // Development chunks reuse URLs; a cache-first worker can prevent hydration.
    if (process.env.NODE_ENV !== "production") {
      // Remove this app's worker from earlier development runs, not other apps.
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.getRegistrations().then(async (registrations) => {
          for (const registration of registrations) {
            const worker = registration.active ?? registration.waiting ?? registration.installing;
            if (worker && new URL(worker.scriptURL).pathname === "/sw.js") {
              await registration.unregister();
            }
          }
          if ("caches" in window) {
            const keys = await caches.keys();
            await Promise.all(keys.filter((key) => key.startsWith("invoicer-")).map((key) => caches.delete(key)));
          }
        }).catch((err) => console.error("Development SW cleanup failed:", err));
      }
      return;
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch((err) => console.error("SW registration failed:", err));
    }
  }, []);

  return null;
}
