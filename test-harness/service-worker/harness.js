const status = document.querySelector("#worker-status");
const inspection = document.querySelector("#worker-inspection");
const inspectButton = document.querySelector("#inspect-worker");
const cleanupButton = document.querySelector("#cleanup-worker");

async function inspectWorker() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  const cacheNames = (await caches.keys()).filter((name) => name.startsWith("invoicer-"));
  inspection.textContent = JSON.stringify({
    controller: navigator.serviceWorker.controller?.scriptURL ?? null,
    active: registration?.active?.scriptURL ?? null,
    state: registration?.active?.state ?? null,
    invoicerCaches: cacheNames,
  }, null, 2);
}

inspectButton.addEventListener("click", () => void inspectWorker());
cleanupButton.addEventListener("click", async () => {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations
    .filter((registration) => new URL(
      registration.active?.scriptURL
        ?? registration.waiting?.scriptURL
        ?? registration.installing?.scriptURL
        ?? location.href,
    ).pathname === "/sw.js")
    .map((registration) => registration.unregister()));
  const cacheNames = await caches.keys();
  await Promise.all(cacheNames
    .filter((name) => name.startsWith("invoicer-"))
    .map((name) => caches.delete(name)));
  status.textContent = "Harness worker unregistered and Kirei-owned caches cleared.";
  await inspectWorker();
});

if (!("serviceWorker" in navigator)) {
  status.textContent = "Service workers are unavailable in this browser.";
} else {
  navigator.serviceWorker.register("/sw.js", {
    scope: "/",
    updateViaCache: "none",
  }).then(() => navigator.serviceWorker.ready)
    .then(() => {
      status.textContent = navigator.serviceWorker.controller
        ? "Worker ready and controlling this page."
        : "Worker ready. Reload once so it controls this page.";
      return inspectWorker();
    })
    .catch((error) => {
      status.textContent = `Worker registration failed: ${error.message}`;
    });
}
