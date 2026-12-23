// The scheduler may wake the queue. Only the database selects recipients.
import { runBatch } from './field-push-worker.mjs';

const encoder = new TextEncoder();
async function authenticated(headers, ref, secret, now) {
  const time = headers.get('x-kirei-time') ?? '';
  const signature = headers.get('x-kirei-signature') ?? '';
  if (!/^\d{10}$/.test(time) || Math.abs(now - Number(time) * 1000) > 30000 ||
      !/^[a-f0-9]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g), pair => parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(`field-push:v1:${ref}:${time}`));
}

export async function handlePush(request, env, fetchImpl = fetch, now = Date.now()) {
  const reply = status => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return reply(405);
  const { FIELD_PUSH_PROJECT: ref, FIELD_PUSH_CRON_SECRET: secret, SUPABASE_URL: origin,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey } = env;
  if (env.FIELD_PUSH_ENABLED !== '1' || !/^[a-z]{20}$/.test(ref ?? '') ||
    origin !== `https://${ref}.supabase.co` || !serviceKey || !/^[a-f0-9]{64}$/.test(secret ?? '')) return reply(503);
  try {
    if (!(await authenticated(request.headers, ref, secret, now))) return reply(401);
    const deadline = AbortSignal.timeout(85000);
    const boundedFetch = (url, options) => fetchImpl(url, {
      ...options, signal: AbortSignal.any([deadline, options.signal]),
    });
    const rpc = async (name, parameters) => {
      if (!['field_push_claim', 'field_push_authorize', 'field_push_finish'].includes(name)) throw new Error('Unexpected RPC');
      const response = await boundedFetch(`${origin}/rest/v1/rpc/${name}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(parameters),
      });
      if (!response.ok) throw new Error('RPC failed');
      const result = await response.text();
      return result ? JSON.parse(result) : null;
    };
    // At most two recipients per invocation, safely inside the two-minute lease.
    await runBatch({ rpc, fetchImpl: boundedFetch, expoAccessToken: env.FIELD_PUSH_EXPO_ACCESS_TOKEN, limit: 2 });
    return reply(204);
  } catch {
    return reply(503);
  }
}

// The release stages this file with its single dependency for Supabase Edge.
if (globalThis.Deno?.serve) {
  const env = Object.fromEntries(['FIELD_PUSH_PROJECT', 'FIELD_PUSH_ENABLED', 'FIELD_PUSH_CRON_SECRET',
    'FIELD_PUSH_EXPO_ACCESS_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
    .map(name => [name, globalThis.Deno.env.get(name)]));
  globalThis.Deno.serve(request => handlePush(request, env));
}
