import test from 'node:test';
import assert from 'node:assert/strict';
import { runBatch, configuration, payloadFor, EXPO_RECEIPTS } from './field-push-worker.mjs';
const device = { to: 'ExpoPushToken[synthetic_token_123]', alert: 'alert-id', business: 'must-not-leak', body: 'private-content' };
function fixture(deviceValue = device) {
 const calls = [];
 return { calls, rpc: async (name, args) => { calls.push({ name, args }); if(name==='field_push_claim') return [{ id:'outbox',lease_id:'lease' }]; if(name==='field_push_authorize') return deviceValue; return null; } };
}
test('explicit opt-in and server configuration required', () => {
 assert.throws(()=>configuration({},[]));
 assert.throws(()=>configuration({FIELD_PUSH_ENABLED:'1'},['--send']));
 assert.throws(()=>configuration({FIELD_PUSH_ENABLED:'1',FIELD_PUSH_SUPABASE_URL:'http://example.test',FIELD_PUSH_SERVICE_ROLE_KEY:'synthetic'},['--send']));
});
test('payload discloses only opaque alert ID and generic notification', () => {
 assert.deepEqual(payloadFor(device).data,{fieldAlert:'alert-id'});
 assert.equal(payloadFor(device).channelId,'field-messages');
 assert.ok(!JSON.stringify(payloadFor(device)).includes('private-content'));
 assert.ok(!JSON.stringify(payloadFor(device)).includes('must-not-leak'));
});
test('authorization rejection performs no provider request',async()=>{
 const f=fixture(null);await runBatch({...f,fetchImpl:()=>{throw new Error('must not fetch');}});
 assert.equal(f.calls.length,2);
});
test('successful send stores ticket and never sends receipt as another message',async()=>{
 const f=fixture(); await runBatch({...f,fetchImpl:async()=>({ok:true,status:200,json:async()=>({data:{status:'ok',id:'ticket'}})})});
 assert.equal(f.calls.at(-1).args.p_result,'ticket');assert.equal(f.calls.at(-1).args.p_ticket,'ticket');
 const g=fixture({...device,ticket:'ticket'});await runBatch({...g,fetchImpl:async(url,options)=>{assert.equal(url,EXPO_RECEIPTS);assert.deepEqual(JSON.parse(options.body),{ids:['ticket']});return {ok:true,status:200,json:async()=>({data:{ticket:{status:'ok'}}})};}});
 assert.equal(g.calls.at(-1).args.p_result,'delivered');
});
test('ambiguous timeout never schedules a send retry',async()=>{
 const f=fixture();await runBatch({...f,fetchImpl:async()=>{throw new Error('timeout');}});assert.equal(f.calls.at(-1).args.p_result,'unknown');
});
test('explicit rate limit retries and invalid device disables',async()=>{
 const f=fixture();await runBatch({...f,fetchImpl:async()=>({ok:false,status:429})});assert.equal(f.calls.at(-1).args.p_result,'retry');
 const g=fixture();await runBatch({...g,fetchImpl:async()=>({ok:true,status:200,json:async()=>({data:{status:'error',details:{error:'DeviceNotRegistered'}}})})});assert.equal(g.calls.at(-1).args.p_result,'invalid_token');
});
test('missing receipt retries polling only',async()=>{
 const f=fixture({...device,ticket:'ticket'});await runBatch({...f,fetchImpl:async()=>({ok:true,status:200,json:async()=>({data:{}})})});assert.equal(f.calls.at(-1).args.p_result,'retry');
});
