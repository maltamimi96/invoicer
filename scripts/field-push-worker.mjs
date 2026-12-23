// Explicit server-side operation only. Importing this module never performs I/O.
import { pathToFileURL } from 'node:url';
export const EXPO_SEND = 'https://exp.host/--/api/v2/push/send';
export const EXPO_RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts';
export function payloadFor(device) {
  return { to: device.to, title: 'Kirei', body: 'You have a new message.', sound: 'default', channelId: 'field-messages', ttl: 3600, data: { fieldAlert: device.alert } };
}
export async function runBatch({ rpc, fetchImpl = fetch, expoAccessToken, limit = 20 }) {
  const claims = await rpc('field_push_claim', { p_limit: limit });
  let processed = 0;
  for (const claim of claims ?? []) {
    const device = await rpc('field_push_authorize', { p_id: claim.id, p_lease_id: claim.lease_id });
    if (!device) continue;
    const receipt = Boolean(device.ticket);
    let result = receipt ? 'retry' : 'unknown';
    let ticket = null;
    try {
      const response = await fetchImpl(receipt ? EXPO_RECEIPTS : EXPO_SEND, {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', ...(expoAccessToken ? { Authorization: `Bearer ${expoAccessToken}` } : {}) },
        body: JSON.stringify(receipt ? { ids: [device.ticket] } : payloadFor(device)),
        signal: AbortSignal.timeout(15000),
      });
      // Only explicit rejection is safe to retry a send; timeout/5xx is ambiguous.
      if (response.status === 429) result = 'retry';
      else if (response.ok) {
        const body = await response.json();
        const item = receipt ? body.data?.[device.ticket] : (Array.isArray(body.data) ? body.data[0] : body.data);
        if (item?.status === 'ok') {
          if (receipt) result = 'delivered';
          else if (typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 200) { result = 'ticket'; ticket = item.id; }
        } else if (item?.status === 'error') {
          result = item.details?.error === 'DeviceNotRegistered' ? 'invalid_token' : item.details?.error === 'MessageRateExceeded' ? 'retry' : 'failed';
        }
      } else if (!receipt && response.status >= 400 && response.status < 500) result = 'failed';
    } catch { /* Never log provider payloads, tokens or message identifiers. */ }
    await rpc('field_push_finish', { p_id: claim.id, p_lease_id: claim.lease_id, p_result: result, p_ticket: ticket });
    processed++;
  }
  return { processed };
}
export function configuration(env, args) {
  if (env.FIELD_PUSH_ENABLED !== '1' || !args.includes('--send')) throw new Error('Push worker disabled: explicit --send and FIELD_PUSH_ENABLED=1 required');
  if (!env.FIELD_PUSH_SUPABASE_URL || !env.FIELD_PUSH_SERVICE_ROLE_KEY) throw new Error('Server-only push configuration missing');
  const url = new URL(env.FIELD_PUSH_SUPABASE_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('HTTPS Supabase origin required');
  return { origin: url.origin, key: env.FIELD_PUSH_SERVICE_ROLE_KEY, expoAccessToken: env.FIELD_PUSH_EXPO_ACCESS_TOKEN };
}
async function main() {
  const config = configuration(process.env, process.argv.slice(2));
  const rpc = async (name, parameters) => {
    const response = await fetch(`${config.origin}/rest/v1/rpc/${name}`, { method: 'POST', redirect: 'error', headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(parameters), signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Push database operation failed');
    const text = await response.text(); return text ? JSON.parse(text) : null;
  };
  const result = await runBatch({ rpc, expoAccessToken: config.expoAccessToken });
  console.log(`Push batch processed: ${result.processed}`);
}
if (!globalThis.Deno && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(() => { console.error('Push worker stopped; inspect private service monitoring.'); process.exitCode = 1; });
