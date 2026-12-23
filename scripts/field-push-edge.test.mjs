import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { handlePush } from './field-push-edge.mjs';
import { EXPO_SEND } from './field-push-worker.mjs';

const now = 1700000000000;
const ref = 'a'.repeat(20);
const env = {
  FIELD_PUSH_ENABLED: '1', FIELD_PUSH_PROJECT: ref, FIELD_PUSH_CRON_SECRET: 'f'.repeat(64),
  SUPABASE_URL: `https://${ref}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service',
};
function request(time = now / 1000, project = ref, key = env.FIELD_PUSH_CRON_SECRET) {
  const signature = createHmac('sha256', key).update(`field-push:v1:${project}:${time}`).digest('hex');
  return new Request('https://example.invalid/field-push', { method: 'POST',
    headers: { 'x-kirei-time': String(time), 'x-kirei-signature': signature },
    body: '{"token":"ignored","limit":500,"user":"ignored"}' });
}
test('wrong methods, missing signatures, stale times, other projects and incorrect keys do no work', async () => {
  let calls = 0;
  for (const req of [new Request('https://example.invalid/', { method: 'POST' }), request(0),
    request(now/1000-31), request(now/1000+31), request(undefined,'b'.repeat(20)), request(undefined,ref,'bad')]) {
    assert.equal((await handlePush(req,env,()=>calls++,now)).status,401);
  }
  assert.equal((await handlePush(new Request('https://example.invalid'),env,()=>calls++,now)).status,405);
  assert.equal(calls,0);
});
test('disabled, incomplete or cross-project configuration fails closed',async () => {
  let calls = 0;
  for (const changes of [{ FIELD_PUSH_ENABLED: undefined },{ SUPABASE_URL:'https://example.invalid' },
    { FIELD_PUSH_CRON_SECRET:'x' },{ SUPABASE_SERVICE_ROLE_KEY:undefined }]) {
    assert.equal((await handlePush(request(),{...env,...changes},()=>calls++,now)).status,503);
  }
  assert.equal(calls,0);
});
test('valid scheduler wakes only approved database recipients without leaking service credentials', async () => {
  const steps = [];
  const result = await handlePush(request(),env,async (url,init)=>{
    const name = url.split('/').pop();
    const body = JSON.parse(init.body);
    steps.push(name);
    assert.equal(init.redirect,'error');
    if (url === EXPO_SEND) {
      assert.equal(body.to,'fixture-from-database');
      assert.equal(init.headers.Authorization,undefined);
      assert.ok(!JSON.stringify(init).includes('synthetic-service'));
      assert.ok(!init.body.includes('ignored'));
      return Response.json({data:[{status:'ok',id:'fixture-ticket'}]});
    }
    assert.equal(url,env.SUPABASE_URL+'/rest/v1/rpc/'+name);
    assert.equal(init.headers.apikey,env.SUPABASE_SERVICE_ROLE_KEY);
    if(name==='field_push_claim') {
      assert.deepEqual(body,{p_limit:2});
      return Response.json([{id:'one',lease_id:'first'},{id:'two',lease_id:'second'}]);
    }
    if(name==='field_push_authorize') return Response.json(body.p_id==='two' ? null : {to:'fixture-from-database',alert:'fixture'});
    assert.equal(body.p_result,'ticket');
    return new Response(null,{status:204});
  },now);
  assert.equal(result.status,204);
  assert.deepEqual(steps,['field_push_claim','field_push_authorize','send','field_push_finish','field_push_authorize']);
});
test('no work on repeat claim, private failures never appear in responses',async()=>{
  assert.equal((await handlePush(request(),env,async()=>Response.json([]),now)).status,204);
  const result=await handlePush(request(),env,async()=>{throw new Error('private')},now);
  assert.equal(result.status,503);
  assert.equal(await result.text(),'');
});

test('Edge bootstrap registers the POST handler without calling CLI code or sending messages',async () => {
  let registered;
  try {
    globalThis.Deno={ env:{get:name=>env[name]}, serve:handler=>{registered=handler;} };
    await import('./field-push-edge.mjs?bootstrap');
    assert.equal(typeof registered,'function');
    assert.equal((await registered(new Request('https://example.invalid/'))).status,405);
  } finally {
    delete globalThis.Deno;
  }
});
