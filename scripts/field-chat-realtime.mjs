// Hosted disposable socket contract. Never import this from application code.
import './require-hosted-db.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const url = new URL(process.env.SUPABASE_URL || '');
if (process.env.RUN_DB_TESTS !== '1' || process.env.ALLOW_REMOTE_DB_TESTS !== '0' || process.env.RUN_LIVE_API !== '0' ||
    url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || Number(url.port) !== Number(process.env.AGENCY_DB_PORT) ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    !/^supabase_db_kirei-ci-\d+-\d+$/.test(process.env.AGENCY_DB_CONTAINER || '')) {
  throw new Error('Realtime test requires the guarded disposable loopback stack');
}
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!anon || !service) throw new Error('Disposable test credentials missing');
// Use the app's locked SDK, not the web app's dependency.
const { createClient } = createRequire(new URL('../mobile/package.json', import.meta.url))('@supabase/supabase-js');
const { createMessaging } = await import('../mobile/field-preview/messaging.ts');
let stopMobile;
const clients = [];
const channels = [];
let stage = 'initialization';
const deadline = setTimeout(() => { console.error(`Realtime test timed out at ${stage}`); process.exit(1); }, 150_000);
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: (input, init) => {
  const target = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  if (target.origin !== url.origin) throw new Error('Non-loopback request blocked');
  return fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(12_000) });
} } };
const makeClient = (key) => { const client = createClient(url.origin, key, options); clients.push(client); return client; };
const admin = makeClient(service);
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label, timeout = 12_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (predicate()) return; await pause(40); }
  throw new Error(label);
}
async function result(query) {
  const { data, error } = await query;
  if (error) throw new Error('Disposable database operation failed');
  return data;
}
async function user(label) {
  const email = `socket-${label}-${randomUUID()}@example.invalid`;
  const password = randomUUID();
  const created = await result(admin.auth.admin.createUser({ email, password, email_confirm: true }));
  assert.ok(created.user?.id);
  const client = makeClient(anon);
  await result(client.auth.signInWithPassword({ email, password }));
  return { client, id: created.user.id, email };
}
async function subscribe(person, business) {
  const feed = { events: [], errors: [], channel: null, client: person.client };
  feed.channel = person.client.channel(`socket-contract-${randomUUID()}`).on('system', {}, notice => {
    if (notice?.extension === 'postgres_changes') {
      feed.listening = notice.status === 'ok';
      if (!feed.listening) feed.errors.push('Database subscription failed');
    }
  }).on('postgres_changes', {
    event: '*', schema: 'public', table: 'field_chat_signals', filter: `business_id=eq.${business}`,
  }, payload => {
    const row = payload.new;
    if (!row || !['INSERT', 'UPDATE'].includes(payload.eventType) || row.business_id !== business ||
        !['message', 'typing', 'receipt'].includes(row.event) || !['job', 'staff'].includes(row.kind) ||
        !/^[0-9a-f-]{36}$/i.test(row.nonce || '') || !/^[0-9a-f-]{36}$/i.test(row.thread_id || '') ||
        Object.keys(row).some(key => !['business_id', 'kind', 'thread_id', 'event', 'nonce'].includes(key))) {
      feed.errors.push('Unexpected signal payload');
    }
    feed.events.push({ row, type: payload.eventType });
  });
  channels.push(feed);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket subscription timed out')), 15_000);
    feed.channel.subscribe(status => {
      if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve(); }
      if (['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) { clearTimeout(timer); feed.errors.push('Socket failed'); reject(new Error('Socket subscription failed')); }
    });
  });
  stage = 'database listener readiness';
  await until(() => feed.listening, 'Database listener not ready');
  stage = 'authenticated subscriptions';
  return feed;
}
const matches = (feed, thread, event, offset = 0) => feed.events.slice(offset).filter(entry => entry.row.thread_id === thread.id && entry.row.kind === thread.kind && entry.row.event === event);
async function signal(feed, thread, event, offset, type) {
  await until(() => matches(feed, thread, event, offset).some(entry => !type || entry.type === type), 'Expected socket signal absent');
  assert.deepEqual(feed.errors, []);
}
const rpc = (person, name, args) => result(person.client.rpc(name, args));
function status(person, thread, { ids = [], delivered = [], seen = [], typing = null } = {}) {
  return rpc(person, 'field_chat_status', { p_business_id: thread.business, p_kind: thread.kind, p_thread_id: thread.id, p_message_ids: ids, p_delivered: delivered, p_seen: seen, p_typing: typing });
}
function send(person, thread, body = 'Synthetic socket message') {
  return rpc(person, 'field_send_message', { p_business_id: thread.business, p_kind: thread.kind, p_thread_id: thread.id, p_request_id: randomUUID(), p_body: body });
}
async function denied(person, thread) {
  const { error } = await person.client.rpc('field_chat_status', { p_business_id: thread.business, p_kind: thread.kind, p_thread_id: thread.id, p_message_ids: [], p_delivered: [], p_seen: [], p_typing: null });
  assert.equal(error?.code, '42501');
}
try {
  stage = 'synthetic fixtures';
  const owner = await user('owner');
  const worker = await user('worker');
  const peer = await user('peer');
  const outsider = await user('outsider');
  const business = await result(admin.from('businesses').insert({ user_id: owner.id, name: 'Socket contract' }).select('id').single());
  const other = await result(admin.from('businesses').insert({ user_id: outsider.id, name: 'Other socket tenant' }).select('id').single());
  for (const member of [worker, peer]) {
    await result(admin.from('business_members').insert({ business_id: business.id, user_id: member.id, email: member.email, role: 'worker', status: 'active' }));
    member.profile = (await result(admin.from('member_profiles').insert({ business_id: business.id, user_id: member.id, email: member.email, name: 'Synthetic crew' }).select('id').single())).id;
  }
  const job = { business: business.id, kind: 'job', ...(await result(admin.from('work_orders').insert({ business_id: business.id, user_id: owner.id, number: 'SOCKET-1', title: 'Socket contract job', assigned_to_profile_id: worker.profile }).select('id').single())) };
  await result(admin.from('work_order_assignments').insert({ business_id: business.id, work_order_id: job.id, member_profile_id: peer.profile, assigned_by: owner.id }));
  const foreignJob = { business: other.id, kind: 'job', ...(await result(admin.from('work_orders').insert({ business_id: other.id, user_id: outsider.id, number: 'SOCKET-FOREIGN', title: 'Other tenant socket control' }).select('id').single())) };
  const createThread = async (kind, participants) => ({ business: business.id, kind: 'staff', id: await rpc(owner, 'staff_create_conversation', { p_business_id: business.id, p_kind: kind, p_participant_ids: participants, p_title: kind === 'group' ? 'Socket test crew' : null, p_request_id: randomUUID() }) });
  const direct = await createThread('direct', [worker.id]);
  const group = await createThread('group', [worker.id, peer.id]);
  stage = 'authenticated subscriptions';
  const office = await subscribe(owner, business.id);
  let crew = await subscribe(worker, business.id);
  const peerFeed = await subscribe(peer, business.id);
  const foreignFeed = await subscribe(outsider, business.id); // Deliberately targets unauthorized tenant.
  const wrongFilter = await subscribe(owner, other.id);
  const foreignControl = await subscribe(outsider, other.id);
  const mobile = createMessaging(worker.client, worker.id, { id: business.id, role: 'worker' }, () => true, randomUUID, {});
  const hints = [];
  stage = 'mobile database listener readiness';
  stopMobile = mobile.watch(event => hints.push(event));
  await until(() => hints.some(h => h.event === 'ready'), 'Mobile feed never joined');
  stage = 'job direct and group live delivery';
  for (const [kind,thread] of Object.entries({job,direct,group})) {
    stage = kind + ' first send';
    let offset = crew.events.length;
    const first = await send(owner, thread);
    stage = kind + ' persisted signal and recipient permissions';
    const row = await result(worker.client.from('field_chat_signals').select('nonce')
      .eq('business_id', business.id).eq('kind', thread.kind).eq('thread_id', thread.id).eq('event', 'message').single());
    assert.ok(row.nonce);
    stage = kind + ' first INSERT on recipient socket';
    await signal(crew, thread, 'message', offset, 'INSERT');
    stage = kind + ' mobile listener wake-up';
    await until(() => hints.some(h => h.event === 'message' && h.kind === thread.kind && h.id === thread.id), 'No mobile wake-up');
    stage = kind + ' mobile catch-up';
    const loaded = await mobile.status(thread, { mine: [], delivered: [], seen: [], typing: null });
    assert.equal(loaded.latest_id, first);
    const firstNonce = matches(crew, thread, 'message', offset)[0].row.nonce;
    offset = crew.events.length;
    stage = kind + ' second send and UPDATE';
    const second = await send(owner, thread);
    await signal(crew, thread, 'message', offset, 'UPDATE');
    assert.notEqual(matches(crew, thread, 'message', offset).at(-1).row.nonce, firstNonce);
    assert.equal((await status(worker, thread)).latest_id, second);
  }
  stage = 'nonparticipant checks';
  assert.equal(matches(peerFeed, direct, 'message').length, 0, 'nonparticipant receives no direct wake-ups');
  await denied(peer, direct);
  await denied(outsider, job);
  stage = 'typing start stop and expiry';
  let officeOffset = office.events.length;
  await status(worker, group, { typing: true });
  await signal(office, group, 'typing', officeOffset);
  assert.ok((await status(owner, group)).typing.includes(worker.id));
  officeOffset = office.events.length;
  await status(worker, group, { typing: false });
  await signal(office, group, 'typing', officeOffset);
  assert.ok(!(await status(owner, group)).typing.includes(worker.id));
  await status(worker, group, { typing: true });
  assert.ok((await status(owner, group)).typing.includes(worker.id));
  await pause(7_300); // Real server TTL, no database clock manipulation.
  assert.ok(!(await status(owner, group)).typing.includes(worker.id));
  stage = 'delivery and seen acknowledgements';
  const receiptMessage = await send(owner, direct);
  officeOffset = office.events.length;
  await status(worker, direct, { delivered: [receiptMessage] });
  await signal(office, direct, 'receipt', officeOffset);
  let receipt = (await status(owner, direct, { ids: [receiptMessage] })).receipts.find(row => row.id === receiptMessage);
  assert.deepEqual(receipt, { id: receiptMessage, total: 1, delivered: 1, seen: 0 });
  officeOffset = office.events.length;
  await status(worker, direct, { seen: [receiptMessage] });
  await signal(office, direct, 'receipt', officeOffset);
  receipt = (await status(owner, direct, { ids: [receiptMessage] })).receipts.find(row => row.id === receiptMessage);
  assert.equal(receipt.seen, 1);
  stage = 'concurrent sends';
  const concurrentOffset = crew.events.length;
  const concurrent = await Promise.all([send(owner, group, 'Concurrent one'), send(peer, group, 'Concurrent two')]);
  await until(() => matches(crew, group, 'message', concurrentOffset).length >= 2, 'Concurrent wake-ups missing');
  const details = await rpc(worker, 'field_message_details', { p_business_id: business.id, p_kind: 'staff', p_thread_id: group.id, p_message_ids: concurrent });
  assert.equal(details.length, 2);
  assert.ok(concurrent.includes((await status(worker, group)).latest_id));
  stage = 'disconnect and catch up';
  stopMobile();
  stopMobile = undefined;
  await worker.client.removeChannel(crew.channel);
  await worker.client.realtime.disconnect();
  const missed = await send(owner, group, 'While recipient was disconnected');
  crew = await subscribe(worker, business.id);
  assert.equal((await status(worker, group)).latest_id, missed, 'reconnect fetch catches missed durable state');
  const reconnectOffset = crew.events.length;
  const resumed = await send(owner, group, 'After reconnect');
  await signal(crew, group, 'message', reconnectOffset);
  assert.equal((await status(worker, group)).latest_id, resumed);
  stage = 'participant revocation';
  await rpc(owner, 'staff_revoke_participant', { p_business_id: business.id, p_conversation_id: group.id, p_user_id: worker.id });
  await denied(worker, group);
  const revokedSend = await worker.client.rpc('field_send_message', { p_business_id: business.id, p_kind: 'staff', p_thread_id: group.id, p_request_id: randomUUID(), p_body: 'Denied write' });
  assert.equal(revokedSend.error?.code, '42501');
  const revokeOffset = crew.events.length;
  const peerOffset = peerFeed.events.length;
  await send(owner, group, 'Private after participant revocation');
  await signal(peerFeed, group, 'message', peerOffset);
  await pause(700);
  assert.equal(matches(crew, group, 'message', revokeOffset).length, 0);
  stage = 'job assignment revocation';
  await result(admin.from('work_orders').update({ assigned_to_profile_id: null }).eq('id', job.id).eq('business_id', business.id));
  await denied(worker, job);
  const jobOffset = crew.events.length;
  const controlOffset = peerFeed.events.length;
  await send(owner, job, 'Assigned peers only');
  await signal(peerFeed, job, 'message', controlOffset);
  await pause(700);
  assert.equal(matches(crew, job, 'message', jobOffset).length, 0);
  stage = 'cross tenant assertions';
  const foreignOffset = foreignControl.events.length;
  const foreignMessage = await send(outsider, foreignJob, 'Foreign positive control');
  await signal(foreignControl, foreignJob, 'message', foreignOffset);
  assert.equal((await status(outsider, foreignJob)).latest_id, foreignMessage);
  await denied(owner, foreignJob);
  await pause(700);
  assert.equal(foreignFeed.events.length, 0);
  assert.equal(wrongFilter.events.length, 0);
  for (const feed of channels) assert.deepEqual(feed.errors, []);
  console.log('Realtime socket contract passed: job/direct/group, typing, receipts, concurrency, reconnect and isolation.');
} catch {
  // Never emit provider errors, payloads, access tokens or fixture credentials.
  console.error('Synthetic listener counters', channels.map(feed => ({
    listening: !!feed.listening, received: feed.events.length, errors: feed.errors.length,
  })));
  console.error(`Realtime socket contract failed at ${stage}`);
  process.exitCode = 1;
} finally {
  stopMobile?.();
  await Promise.allSettled(clients.map(client => client.removeAllChannels()));
  for (const client of clients) client.realtime.disconnect();
  clearTimeout(deadline);
  // The parent CI runner destroys this entire disposable stack, including users.
}
