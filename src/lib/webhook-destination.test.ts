import { describe, expect, it, vi } from "vitest";

import {
  isPublicWebhookAddress,
  postWebhookToValidatedDestination,
  resolveWebhookDestination,
  WebhookDestinationError,
} from "./webhook-destination";

describe("webhook destination policy", () => {
  it.each([
    "127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "100.64.0.1",
    "169.254.169.254", "0.0.0.0", "224.0.0.1", "198.18.0.1", "192.0.2.1",
    "::", "::1", "fc00::1", "fd00::1", "fe80::1", "ff02::1", "2001:db8::1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "2002:0a00:1::", "2001:0000::1", "3fff::1",
  ])("blocks non-public address %s", (address) => {
    expect(isPublicWebhookAddress(address)).toBe(false);
  });

  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2001:4860:4860::8888"])(
    "accepts public address %s", (address) => expect(isPublicWebhookAddress(address)).toBe(true),
  );

  it.each([
    "http://example.com/hook",
    "https://user:password@example.com/hook",
    "https://example.com:8443/hook",
    "https://localhost/hook",
    "https://127.0.0.1/hook",
    "https://2130706433/hook",
    "https://0x7f000001/hook",
    "https://0177.0.0.1/hook",
    "https://[::1]/hook",
    "https://[::ffff:127.0.0.1]/hook",
  ])("rejects unsafe URL %s", async (url) => {
    await expect(resolveWebhookDestination(url)).rejects.toBeInstanceOf(WebhookDestinationError);
  });

  it("rejects a hostname when any A or AAAA result is private", async () => {
    await expect(resolveWebhookDestination("https://hooks.example.test/event", async () => [
      "93.184.216.34", "169.254.169.254",
    ])).rejects.toBeInstanceOf(WebhookDestinationError);
  });

  it("pins the validated address into the transport to prevent DNS rebinding", async () => {
    const resolver = vi.fn().mockResolvedValueOnce(["93.184.216.34"]);
    const transport = vi.fn().mockResolvedValue({ statusCode: 204 });
    await expect(postWebhookToValidatedDestination(
      "https://hooks.example.test/event", "{}", {}, { resolver, transport },
    )).resolves.toBe(204);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][0]).toMatchObject({
      address: "93.184.216.34", family: 4,
    });
  });

  it("refuses redirects instead of following an unvalidated hop", async () => {
    await expect(postWebhookToValidatedDestination(
      "https://hooks.example.test/event", "{}", {}, {
        resolver: async () => ["93.184.216.34"],
        transport: async () => ({ statusCode: 302 }),
      },
    )).rejects.toThrow("Webhook redirect refused");
  });
});
