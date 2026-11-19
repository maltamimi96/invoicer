import { resolve4, resolve6 } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

export class WebhookDestinationError extends Error {
  constructor() {
    super("Webhook destination must be a public HTTPS endpoint");
  }
}

export type ResolvedWebhookDestination = {
  url: URL;
  address: string;
  family: 4 | 6;
};

export type WebhookResolver = (hostname: string) => Promise<string[]>;
export type WebhookTransport = (
  destination: ResolvedWebhookDestination,
  body: string,
  headers: Record<string, string>,
) => Promise<{ statusCode: number }>;

function ipv4Number(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const bytes = parts.map(Number);
  if (bytes.some((value, index) => !Number.isInteger(value) || value < 0 || value > 255
    || String(value) !== String(Number(parts[index])))) return null;
  return (((bytes[0] * 256 + bytes[1]) * 256 + bytes[2]) * 256 + bytes[3]) >>> 0;
}

function inV4Cidr(value: number, network: number, bits: number): boolean {
  const divisor = 2 ** (32 - bits);
  return Math.floor(value / divisor) === Math.floor(network / divisor);
}

export function isPublicIpv4(address: string): boolean {
  const value = ipv4Number(address);
  if (value == null) return false;
  const blocked: Array<[number, number]> = [
    [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8],
    [0xa9fe0000, 16], [0xac100000, 12], [0xc0000000, 24], [0xc0000200, 24],
    [0xc0586300, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24],
    [0xcb007100, 24], [0xe0000000, 4], [0xf0000000, 4],
  ];
  return !blocked.some(([network, bits]) => inV4Cidr(value, network, bits));
}

function ipv6Words(address: string): number[] | null {
  let input = address.toLowerCase().split("%")[0];
  const lastColon = input.lastIndexOf(":");
  if (input.includes(".")) {
    const v4 = ipv4Number(input.slice(lastColon + 1));
    if (v4 == null) return null;
    input = `${input.slice(0, lastColon)}:${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  if ((input.match(/::/g) ?? []).length > 1) return null;
  const [leftRaw, rightRaw] = input.split("::");
  const left = leftRaw ? leftRaw.split(":") : [];
  const right = rightRaw ? rightRaw.split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((input.includes("::") && missing < 1) || (!input.includes("::") && missing !== 0)) return null;
  const words = [...left, ...Array(missing).fill("0"), ...right].map((part) => Number.parseInt(part, 16));
  if (words.length !== 8 || words.some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff)) return null;
  return words;
}

export function isPublicIpv6(address: string): boolean {
  const words = ipv6Words(address);
  if (!words) return false;
  // Only global unicast (2000::/3) is eligible. Explicitly exclude documentation
  // and IPv4-mapped/compatible forms even when their embedded address is public.
  if ((words[0] & 0xe000) !== 0x2000) return false;
  if (words[0] === 0x2001 && words[1] < 0x0200) return false;
  if (words[0] === 0x2001 && words[1] === 0x0db8) return false;
  if (words[0] === 0x2002) return false;
  if (words[0] === 0x3fff && (words[1] & 0xf000) === 0) return false;
  if (words.slice(0, 5).every((word) => word === 0) && (words[5] === 0 || words[5] === 0xffff)) return false;
  return true;
}

export function isPublicWebhookAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4 ? isPublicIpv4(address) : family === 6 ? isPublicIpv6(address) : false;
}

export const resolveWebhookAddresses: WebhookResolver = async (hostname) => {
  const literalFamily = isIP(hostname);
  if (literalFamily) return [hostname];
  const lookup = async (family: 4 | 6): Promise<string[]> => {
    try {
      return family === 4 ? await resolve4(hostname) : await resolve6(hostname);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENODATA" || code === "ENOTFOUND") return [];
      throw new WebhookDestinationError();
    }
  };
  const [v4, v6] = await Promise.all([lookup(4), lookup(6)]);
  return [...new Set([...v4, ...v6])].sort();
};

export async function resolveWebhookDestination(
  rawUrl: string,
  resolver: WebhookResolver = resolveWebhookAddresses,
): Promise<ResolvedWebhookDestination> {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new WebhookDestinationError(); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new WebhookDestinationError();
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) throw new WebhookDestinationError();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let addresses: string[];
  try {
    addresses = await Promise.race([
      resolver(hostname),
      new Promise<string[]>((_, reject) => {
        timeout = setTimeout(() => reject(new WebhookDestinationError()), 3_000);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
  if (!addresses.length || addresses.some((address) => !isPublicWebhookAddress(address))) {
    throw new WebhookDestinationError();
  }
  const address = addresses.find((candidate) => isIP(candidate) === 4) ?? addresses[0];
  return { url, address, family: isIP(address) as 4 | 6 };
}

export function createPinnedHttpsTransport(
  requestImpl: typeof httpsRequest = httpsRequest,
  wallClockTimeoutMs = 10_000,
): WebhookTransport {
  return (destination, body, headers) => new Promise((resolve, reject) => {
  let settled = false;
  let req: ReturnType<typeof httpsRequest> | undefined;
  const finish = (result?: { statusCode: number }, error?: Error) => {
    if (settled) return;
    settled = true;
    clearTimeout(wallClockTimer);
    if (error) reject(error); else resolve(result!);
  };
  const wallClockTimer = setTimeout(() => {
    finish(undefined, new Error("Webhook delivery failed"));
    req?.destroy(new Error("Webhook delivery exceeded wall-clock limit"));
  }, wallClockTimeoutMs);
  req = requestImpl({
    protocol: "https:",
    hostname: destination.url.hostname.replace(/^\[|\]$/g, ""),
    port: 443,
    path: `${destination.url.pathname}${destination.url.search}`,
    method: "POST",
    headers,
    servername: isIP(destination.url.hostname.replace(/^\[|\]$/g, "")) ? undefined : destination.url.hostname,
    lookup: (_hostname, _options, callback) => callback(null, destination.address, destination.family),
    timeout: 10_000,
  }, (response) => {
    const result = { statusCode: response.statusCode ?? 0 };
    // Delivery diagnostics use headers only. Never retain or stream an
    // untrusted response body, and do not let a slow body hold the worker.
    response.destroy();
    finish(result);
  });
  req.on("timeout", () => req.destroy(new Error("timeout")));
  req.on("error", () => finish(undefined, new Error("Webhook delivery failed")));
  req.end(body);
  });
}

export const pinnedHttpsTransport = createPinnedHttpsTransport();

export async function postWebhookToValidatedDestination(
  rawUrl: string,
  body: string,
  headers: Record<string, string>,
  dependencies: { resolver?: WebhookResolver; transport?: WebhookTransport } = {},
): Promise<number> {
  const destination = await resolveWebhookDestination(rawUrl, dependencies.resolver);
  const response = await (dependencies.transport ?? pinnedHttpsTransport)(destination, body, headers);
  // Redirects are never followed: each hop would be a new SSRF destination.
  if (response.statusCode >= 300 && response.statusCode < 400) throw new Error("Webhook redirect refused");
  return response.statusCode;
}
