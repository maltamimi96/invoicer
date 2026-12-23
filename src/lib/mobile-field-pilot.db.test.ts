import { createMessaging } from "../../mobile/field-preview/messaging";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { staffAPI } from "../../mobile/field-preview/staff";
import { jobRoom } from "../../mobile/field-preview/room";
import { accountBusinesses, accountJobs } from "../../mobile/field-preview/access";

const session = vi.hoisted(() => ({ client: null as SupabaseClient | null }));

vi.mock("../../mobile/src/lib/supabase", () => ({
  get supabase() {
    if (!session.client) throw new Error("The pilot worker has not signed in");
    return session.client;
  },
}));

const pilotPhoto = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRyoAAAAASUVORK5CYII=",
  "base64",
);

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

function readEnvironment() {
  if (process.platform !== "linux" || process.env.GITHUB_ACTIONS !== "true" ||
      process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
    throw new Error("Run the pilot on the disposable GitHub-hosted Linux database");
  }
  const url = new URL(process.env.SUPABASE_URL ?? "");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("The pilot requires a loopback Supabase endpoint with an explicit port");
  }
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!anonKey || !serviceKey) throw new Error("Disposable pilot credentials are missing");
  return { url: url.origin, anonKey, serviceKey };
}

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("online mobile job handoff", () => {
  it("persists a worker submission and rejects a write without an assigned job", async () => {
    const { url, anonKey, serviceKey } = readEnvironment();
    const admin = createClient(url, serviceKey, clientOptions);
    const owner = createClient(url, anonKey, clientOptions);
    const worker = createClient(url, anonKey, clientOptions);

    async function signIn(client: SupabaseClient, role: string) {
      const email = `pilot-${role}-${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const { data: created } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
      });
      if (!created.user) throw new Error(`Could not create the synthetic ${role} user`);
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return { id: created.user.id, email };
    }

    // The CI runner destroys the whole stack, including fixtures and storage.
    const ownerUser = await signIn(owner, "office");
    const workerUser = await signIn(worker, "crew");
    const { data: business } = await admin.from("businesses")
      .insert({ user_id: ownerUser.id, name: "Pilot Roofing" })
      .select("id").single().throwOnError();
    const businessId = business!.id;
    await admin.from("business_members").insert({
      business_id: businessId, user_id: workerUser.id, email: workerUser.email,
      role: "worker", status: "active",
    }).throwOnError();
    const { data: profile } = await admin.from("member_profiles").insert({
      business_id: businessId, user_id: workerUser.id, email: workerUser.email,
      name: "Pilot Crew",
    }).select("id").single().throwOnError();

    const { data: job } = await owner.from("work_orders").insert({
      business_id: businessId, user_id: ownerUser.id, number: "PILOT-01",
      title: "Repair roof flashing", property_address: "10 Example Street",
      scheduled_date: "2026-12-16", status: "draft",
    }).select("id").single().throwOnError();
    const jobId = job!.id;
    session.client = worker;
    const jobs = await import("../../mobile/src/lib/jobs");
    expect(await jobs.fetchWorkOrder(jobId)).toBeNull();
    await expect(jobs.setWorkerNotes(jobId, "Unassigned")).rejects.toThrow();
    await expect(jobs.setWorkOrderStatus(jobId, "submitted")).rejects.toThrow();

    const { data: assigned } = await owner.from("work_orders").update({
      assigned_to_profile_id: profile!.id, status: "assigned",
    }).eq("id", jobId).select("id").single().throwOnError();
    expect(assigned?.id).toBe(jobId);
    expect(await jobs.fetchMyWorkOrders()).toEqual([
      expect.objectContaining({ id: jobId, property_address: "10 Example Street", status: "assigned" }),
    ]);

    await jobs.setWorkOrderStatus(jobId, "in_progress");
    // The device camera and file reader belong in the phone walkthrough.
    // CI uploads synthetic bytes through the same signed-in worker storage API.
    const bucket = worker.storage.from("work-order-photos");
    const photoPath = `${workerUser.id}/pilot-roof.png`;
    const { error: uploadError } = await bucket.upload(photoPath, pilotPhoto, {
      contentType: "image/png",
      upsert: false,
    });
    if (uploadError) throw uploadError;
    const { data: { publicUrl } } = bucket.getPublicUrl(photoPath);
    await jobs.addWorkOrderPhoto(jobId, { url: publicUrl, taken_at: new Date().toISOString() });
    await jobs.setWorkerNotes(jobId, "Replaced loose flashing and cleared debris.");
    await jobs.setWorkOrderStatus(jobId, "submitted");

    const { data: submission } = await owner.from("work_orders")
      .select("status,worker_notes,completed_at").eq("id", jobId).single().throwOnError();
    expect(submission).toMatchObject({
      status: "submitted", worker_notes: "Replaced loose flashing and cleared debris.",
      completed_at: expect.any(String),
    });
    const { data: photos } = await owner.from("job_photos").select("url,taken_by")
      .eq("work_order_id", jobId).throwOnError();
    expect(photos).toEqual([{ url: publicUrl, taken_by: workerUser.id }]);

    await owner.from("work_orders").update({ status: "reviewed" })
      .eq("id", jobId).select("id").single().throwOnError();
    expect(await jobs.fetchWorkOrder(jobId)).toMatchObject({ status: "reviewed" });

    await owner.from("work_orders").update({ assigned_to_profile_id: null })
      .eq("id", jobId).select("id").single().throwOnError();
    expect(await jobs.fetchWorkOrder(jobId)).toBeNull();
    await expect(jobs.setWorkOrderStatus(jobId, "submitted")).rejects.toThrow();
    await expect(jobs.setWorkerNotes(jobId, "Stale draft")).rejects.toThrow();
    const { data: reviewed } = await owner.from("work_orders").select("status,worker_notes")
      .eq("id", jobId).single().throwOnError();
    expect(reviewed).toEqual({
      status: "reviewed", worker_notes: "Replaced loose flashing and cleared debris.",
    });
  });

  it("scopes account login jobs by authenticated identity, membership and worker assignment", async () => {
    const { url, anonKey, serviceKey } = readEnvironment();
    const admin = createClient(url, serviceKey, clientOptions);
    // Keep progress diagnostics free of IDs, request payloads and credentials.
    const started = Date.now();
    const checkpoint = (stage: string) => console.info("[mobile handoff]", stage, Date.now() - started, "ms");
    // Separate clients and fixtures: do not replace the mobile jobs module's session mock.
    async function account(label: string) {
      const client = createClient(url, anonKey, clientOptions);
      const email = `field-access-${label}-${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
      });
      if (error) throw error;
      if (!data.user) throw new Error("Synthetic account was not created");
      const signedIn = await client.auth.signInWithPassword({ email, password });
      if (signedIn.error) throw signedIn.error;
      // Mobile and web resolve separate copies of the Supabase client type.
      const accessClient = client as unknown as Parameters<typeof accountJobs>[0];
      return { client, accessClient, id: data.user.id, email };
    }
    const owner = await account("owner");
    const foreignOwner = await account("foreign-owner");
    const office = [];
    for (const role of ["admin", "editor", "viewer"] as const) {
      office.push({ ...(await account(role)), role });
    }
    const worker = await account("assigned-worker");
    const unassigned = await account("unassigned-worker");
    const outsider = await account("outsider");

    const { data: business } = await admin.from("businesses").insert({
      user_id: owner.id, name: "Synthetic Account Roofing",
    }).select("id").single().throwOnError();
    const { data: otherBusiness } = await admin.from("businesses").insert({
      user_id: foreignOwner.id, name: "Synthetic Separate Roofing",
    }).select("id").single().throwOnError();
    const businessId = business!.id;
    const otherBusinessId = otherBusiness!.id;
    for (const person of [...office, { ...worker, role: "worker" }, { ...unassigned, role: "worker" }]) {
      await admin.from("business_members").insert({
        business_id: businessId, user_id: person.id, email: person.email,
        role: person.role, status: "active",
      }).throwOnError();
    }
    const { data: profiles } = await admin.from("member_profiles").insert([
      { business_id: businessId, user_id: worker.id, email: worker.email, name: "Synthetic Assigned Crew" },
      { business_id: businessId, user_id: unassigned.id, email: unassigned.email, name: "Synthetic Unassigned Crew" },
    ]).select("id,user_id").throwOnError();
    const profileId = profiles!.find(profile => profile.user_id === worker.id)!.id;
    const { data: workOrders } = await admin.from("work_orders").insert([
      { business_id: businessId, user_id: owner.id, number: "ACCESS-DIRECT", title: "Synthetic direct assignment", status: "assigned", scheduled_date: "2026-12-16", assigned_to_profile_id: profileId },
      { business_id: businessId, user_id: owner.id, number: "ACCESS-JUNCTION", title: "Synthetic junction assignment", status: "in_progress", scheduled_date: "2026-12-17" },
      { business_id: businessId, user_id: owner.id, number: "ACCESS-UNASSIGNED", title: "Synthetic unassigned draft", status: "draft", scheduled_date: null },
      { business_id: otherBusinessId, user_id: foreignOwner.id, number: "ACCESS-FOREIGN", title: "Synthetic foreign job", status: "draft", scheduled_date: null },
    ]).select("id,number,status,scheduled_date").throwOnError();
    const byNumber = (number: string) => workOrders!.find(job => job.number === number)!;
    await admin.from("work_order_assignments").insert({
      business_id: businessId, work_order_id: byNumber("ACCESS-JUNCTION").id,
      member_profile_id: profileId, assigned_by: owner.id,
    }).throwOnError();
    const localJobs = workOrders!.filter(job => job.number !== "ACCESS-FOREIGN");
    const ids = (rows: { id: string }[]) => rows.map(row => row.id).sort();
    for (const person of [{ ...owner, role: "owner" }, ...office]) {
      const businesses = await accountBusinesses(person.accessClient, person.id);
      expect(businesses).toContainEqual({ id: businessId, name: "Synthetic Account Roofing", role: person.role });
      expect(businesses.some(item => item.id === otherBusinessId)).toBe(false);
      const result = await accountJobs(person.accessClient, person.id, businessId);
      expect(result.business).toEqual({ id: businessId, name: "Synthetic Account Roofing", role: person.role });
      expect(ids(result.jobs)).toEqual(ids(localJobs));
      for (const record of localJobs) expect(result.jobs).toContainEqual(expect.objectContaining(record));
      expect(Number.isNaN(Date.parse(result.asOf))).toBe(false);
      // The account projection includes searchable site information but no private finances or customer data.
      for (const job of result.jobs) expect(Object.keys(job).sort()).toEqual(["created_at", "id", "latest", "number", "property_address", "scheduled_date", "status", "title"]);
    }
    const workerBusinesses = await accountBusinesses(worker.accessClient, worker.id);
    expect(workerBusinesses).toContainEqual({ id: businessId, name: "Synthetic Account Roofing", role: "worker" });
    const workerJobs = await accountJobs(worker.accessClient, worker.id, businessId);
    expect(workerJobs.business.role).toBe("worker");
    expect(ids(workerJobs.jobs)).toEqual(ids([byNumber("ACCESS-DIRECT"), byNumber("ACCESS-JUNCTION")]));
    const unassignedJobs = await accountJobs(unassigned.accessClient, unassigned.id, businessId);
    expect(unassignedJobs.business.role).toBe("worker");
    expect(unassignedJobs.jobs).toEqual([]);

    await expect(accountJobs(outsider.accessClient, outsider.id, businessId)).rejects.toThrow();
    await expect(accountJobs(owner.accessClient, worker.id, businessId)).rejects.toThrow();
    await expect(accountJobs(worker.accessClient, owner.id, businessId)).rejects.toThrow();
    await expect(accountBusinesses(worker.accessClient, owner.id)).rejects.toThrow();
    // Bypass the account helpers to prove the signed-in RLS boundary too.
    for (const person of [owner, ...office, worker, unassigned, outsider]) {
      await expect(accountJobs(person.accessClient, person.id, otherBusinessId)).rejects.toThrow();
      const { data: directRows } = await person.client.from("work_orders")
        .select("id").eq("id", byNumber("ACCESS-FOREIGN").id).throwOnError();
      expect(directRows).toEqual([]);
    }
    const { data: unassignedRows } = await worker.client.from("work_orders")
      .select("id").eq("id", byNumber("ACCESS-UNASSIGNED").id).throwOnError();
    expect(unassignedRows).toEqual([]);

    checkpoint("job visibility");
    const room = async (person: typeof owner, current = () => true) => {
      const membership = (await accountBusinesses(person.accessClient, person.id)).find(b => b.id === businessId)!;
      return jobRoom(person.accessClient, person.id, membership, current, () => randomUUID());
    };
    const ownerRoom = await room(owner);
    const workerRoom = await room(worker);
    const adminRoom = await room(office[0]);
    const viewerRoom = await room(office[2]);
    const job = byNumber("ACCESS-DIRECT").id;
    const otherJob = byNumber("ACCESS-JUNCTION").id;
    const foreignJob = byNumber("ACCESS-FOREIGN").id;
    await admin.from("job_materials").insert({business_id: businessId, work_order_id: job, name: "Test sheets", qty: 2, unit_cost: 4}).throwOnError();
    expect((await ownerRoom.load(job)).materials[0].unit_cost).toBe(4);
    expect((await workerRoom.load(job)).materials[0]).not.toHaveProperty("unit_cost");
    expect((await workerRoom.load(otherJob)).canPost).toBe(true);
    expect((await viewerRoom.load(job)).canPost).toBe(false);
    await expect(viewerRoom.post(job, "Blocked", randomUUID())).rejects.toThrow("ACCESS");
    const earlyChat = vi.fn();
    await expect(workerRoom.load(byNumber("ACCESS-UNASSIGNED").id, earlyChat)).rejects.toThrow("ACCESS");
    expect(earlyChat).not.toHaveBeenCalled();
    const opened = await workerRoom.load(job, earlyChat);
    expect(earlyChat).toHaveBeenCalledWith(expect.objectContaining({
      messages: opened.messages, tasks: [], materials: [], canAssign: false,
    }));
    await expect(ownerRoom.load(foreignJob)).rejects.toThrow("ACCESS");
    await expect(adminRoom.post(foreignJob, "Blocked", randomUUID())).rejects.toThrow("ACCESS");
    // Creating a job chat starts one draft in the selected business without touching its counter.
    const keyDraft = randomUUID();
    const draft = () => ownerRoom.draft("Roof inspection", "Synthetic Street", "2027-01-02", keyDraft);
    const {data:before} = await admin.from("businesses").select("work_order_next_number").eq("id",businessId).single().throwOnError();
    const newJob = await draft();
    expect(newJob.status).toBe("draft");
    expect(newJob.number).toMatch(/^WO-M-[A-F0-9]{12}$/);
    expect(await draft()).toEqual(newJob);
    expect((await ownerRoom.load(newJob.id)).job.property_address).toBe("Synthetic Street");
    await expect(ownerRoom.draft("Wrong draft", "", null, keyDraft)).rejects.toThrow("CONFLICT");
    await expect(viewerRoom.draft("Invalid", "", null, randomUUID())).rejects.toThrow("ACCESS");
    await expect(workerRoom.draft("Invalid", "", null, randomUUID())).rejects.toThrow("ACCESS");
    await expect(workerRoom.load(newJob.id)).rejects.toThrow("ACCESS");
    await expect(adminRoom.draft("Invalid", "", "2027-02-30", randomUUID())).rejects.toThrow("INVALID");
    const {data:after} = await admin.from("businesses").select("work_order_next_number").eq("id",businessId).single().throwOnError();
    expect(after).toEqual(before);
    const key = randomUUID();
    await workerRoom.post(job, "On site", key);
    await workerRoom.post(job, "On site", key);
    await expect(workerRoom.post(job, "Different", key)).rejects.toThrow("CONFLICT");
    const inbox = (await accountJobs(worker.accessClient, worker.id, businessId)).jobs;
    expect(inbox.find(j=>j.id===job)?.latest?.content).toBe("On site");
    expect(inbox.find(j=>j.id===otherJob)?.latest).toBeNull();
    expect(inbox.find(j=>j.id===foreignJob)).toBeUndefined();
    const messages = (await ownerRoom.load(job)).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({content:"On site",mine:false});
    expect((await workerRoom.load(job)).messages[0].mine).toBe(true);
    expect((await ownerRoom.load(otherJob)).messages).toEqual([]);
    checkpoint("job posting");
    const task = randomUUID();
    const add = () => ownerRoom.createTask(job, "Inspect flashing", worker.id, "2027-01-12", task);
    await add();
    await add();
    await expect(adminRoom.createTask(job,"Wrong worker",unassigned.id,null,randomUUID())).rejects.toThrow("ACCESS");
    await expect(adminRoom.createTask(job,"Other company",foreignOwner.id,null,randomUUID())).rejects.toThrow("ACCESS");
    await expect(workerRoom.createTask(job,"Self",worker.id,null,randomUUID())).rejects.toThrow("ACCESS");
    await expect(ownerRoom.createTask(job,"Invalid date",worker.id,"2027-02-30",randomUUID())).rejects.toThrow("INVALID");
    const mine = (await workerRoom.load(job)).tasks;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({id:task,assignee:"You",due_date:"2027-01-12",canUpdate:true});
    await expect(workerRoom.setDone(otherJob,task,mine[0].updated_at,true)).rejects.toThrow("ACCESS");
    await expect(viewerRoom.setDone(job,task,mine[0].updated_at,true)).rejects.toThrow("ACCESS");
    await expect(ownerRoom.setDone(otherJob,task,mine[0].updated_at,true)).rejects.toThrow("CONFLICT");
    await adminRoom.setDone(job,task,mine[0].updated_at,true);
    const done = (await ownerRoom.load(job)).tasks[0];
    expect(done.status).toBe("done");
    await expect(ownerRoom.setDone(job,task,mine[0].updated_at,false)).rejects.toThrow("CONFLICT");
    await ownerRoom.setDone(job,task,done.updated_at,false);
    checkpoint("manager transitions");
    const reopened = (await workerRoom.load(job)).tasks[0];
    expect(reopened.status).toBe("todo");

    // Dispatch permits only the worker assigned to both this job and this task.
    checkpoint("worker completion starting");
    await workerRoom.setDone(job, task, reopened.updated_at, true);
    checkpoint("worker completion saved");
    const completed = (await ownerRoom.load(job)).tasks[0];
    expect(completed).toMatchObject({ id: task, status: "done" });
    checkpoint("worker completion verified");
    await expect(workerRoom.setDone(job, task, reopened.updated_at, false)).rejects.toThrow("CONFLICT");
    checkpoint("stale worker write refused");
    await expect(ownerRoom.dispatch!(job, "status", {
      updated_at: "2000-01-01T00:00:00Z", status: "cancelled",
    })).rejects.toThrow("CONFLICT");
    expect((await workerRoom.load(job)).tasks[0]).toMatchObject({
      id: task, status: "done", updated_at: completed.updated_at,
    });
    await workerRoom.setDone(job, task, completed.updated_at, false);
    expect((await ownerRoom.load(job)).tasks[0].status).toBe("todo");

    checkpoint("worker reopen");
    const separateTask = randomUUID();
    await ownerRoom.createTask(job, "Review job", owner.id, null, separateTask);
    const privateTask = (await ownerRoom.load(job)).tasks.find(t => t.id === separateTask)!;
    expect((await workerRoom.load(job)).tasks.map(t => t.id)).toEqual([task]);
    await expect(workerRoom.setDone(job, separateTask, privateTask.updated_at, true)).rejects.toThrow("ACCESS");
    expect((await ownerRoom.load(job)).tasks.find(t => t.id === separateTask)?.status).toBe("todo");
    checkpoint("private task denial");
    const closed = await room(owner, () => false);
    await expect(closed.post(job, "Stale", randomUUID())).rejects.toThrow("ACCESS");
    await admin.from("work_order_assignments").delete().eq("work_order_id",otherJob).eq("member_profile_id", profileId).throwOnError();
    await expect(workerRoom.post(otherJob,"Reassigned",randomUUID())).rejects.toThrow("ACCESS");

    // Each RPC runs in a separate transaction even when requests race.
    async function staff(person: typeof owner) {
      const active = (await accountBusinesses(person.accessClient, person.id)).find(b => b.id === businessId)!;
      return staffAPI(person.accessClient,person.id,active,()=>true,()=>randomUUID());
    }
    const boss = await staff(owner);
    const crew = await staff(worker);
    checkpoint("starting direct messages");
    const [dmA,dmB] = await Promise.all([
      boss.start("direct",[worker.id],null,randomUUID()),
      crew.start("direct",[owner.id],null,randomUUID()),
    ]);
    expect(dmA).toBe(dmB);
    const sendKey = randomUUID();
    await Promise.all([crew.send(dmA,"Received",sendKey,null),crew.send(dmA,"Received",sendKey,null)]);
    const [directInbox, directHistory] = await boss.open!(dmA);
    expect(directInbox.threads.some(t => t.id === dmA)).toBe(true);
    const first = await boss.messages(dmA);
    expect(directHistory).toEqual(first);
    expect(first).toHaveLength(1);
    expect(first[0].sender_id).toBe(worker.id);
    await boss.send(dmA,"Thanks",randomUUID(),first[0].id);
    expect((await crew.messages(dmA))[1].reply_to_id).toBe(first[0].id);
    expect((await crew.list()).threads.find(t=>t.id===dmA)?.latest?.body).toBe("Thanks");
    checkpoint("direct messages");
    const group = await boss.start("group",[worker.id,office[0].id],"Test group",randomUUID());
    expect((await crew.list()).threads.find(t=>t.id===group)?.participants).toHaveLength(3);
    const [groupInbox, groupHistory] = await crew.open!(group);
    expect(groupInbox.threads.some(t => t.id === group)).toBe(true);
    expect(groupHistory).toEqual([]);
    const overlapping = await Promise.allSettled([boss.revoke(group,worker.id),crew.send(group,"Final update",randomUUID(),null)]);
    expect(overlapping[0].status).toBe("fulfilled");
    expect((await crew.list()).threads.some(t=>t.id===group)).toBe(false);
    expect(await boss.messages(group)).toHaveLength(overlapping[1].status==="fulfilled"?1:0);
    await expect(crew.open!(group)).rejects.toThrow("ACCESS");
    await expect(crew.messages(group)).rejects.toThrow("ACCESS");
    await expect(crew.send(group,"Late update",randomUUID(),null)).rejects.toThrow("ACCESS");

    // Real adapter and private storage, only on a disposable hosted database.
    const imageBytes = Uint8Array.from(pilotPhoto).buffer;
    checkpoint("group revocation");
    const mediaIO = {
      readMedia: async () => imageBytes,
      saveMedia: async (bytes: ArrayBuffer, meta: { name: string; bytes: number; mime: string }) => {
        expect(Buffer.from(bytes)).toEqual(pilotPhoto);
        return { ...meta, uri: "file:///isolated.png" };
      },
      cleanupMedia: vi.fn(),
    };
    async function chat(person: typeof owner) {
      const active = (await accountBusinesses(person.accessClient,person.id)).find(b=>b.id===businessId)!;
      return createMessaging(person.accessClient,person.id,active,()=>true,randomUUID,mediaIO);
    }
    const managerChat = await chat(owner), workerChat = await chat(worker);
    const thread = {kind:"job" as const,id:job}, direct = {kind:"staff" as const,id:dmA};
    const asset = {uri:"file:///isolated.png",name:"site.png",mime:"image/png",bytes:pilotPhoto.length};
    const request = randomUUID();
    const photo = {body:"Check these sheets",refs:[{kind:"person" as const,id:worker.id}],file:asset};
    checkpoint("starting attachment");
    await managerChat.send(thread,photo,request);
    await managerChat.send(thread,photo,request);
    checkpoint("attachment sent");
    const matches = (await workerRoom.load(job)).messages.filter(m=>m.content===photo.body);
    expect(matches).toHaveLength(1);
    const messageId = matches[0].id;
    const [detail] = await workerChat.details(thread,[messageId]);
    expect(detail.refs).toEqual(photo.refs);
    expect(detail.file).toMatchObject({mime:asset.mime,bytes:asset.bytes});
    // Supabase may silently filter a forbidden DELETE. Check the stored bytes afterwards.
    await owner.accessClient.storage.from("field-chat").remove([detail.file!.path]);
    expect(await workerChat.download(thread,detail.file!)).toMatchObject(asset);
    expect((await workerChat.alerts()).filter(a=>a.message_id===messageId)).toMatchObject([{event:"mention"}]);
    await workerChat.read(thread,[messageId]);
    expect((await workerChat.alerts()).some(a=>a.message_id===messageId)).toBe(false);
    await workerChat.react(thread,messageId,"👍");
    expect((await managerChat.details(thread,[messageId]))[0].reactions).toEqual([{emoji:"👍",mine:false,count:1}]);
    await workerChat.send(thread,{body:"Received",refs:[],replyId:messageId},randomUUID());
    const reply=(await ownerRoom.load(job)).messages.at(-1)!;
    expect((await managerChat.details(thread,[reply.id]))[0].reply_id).toBe(messageId);
    checkpoint("starting forward");
    await workerChat.forward(thread,{...matches[0],...detail},direct,randomUUID());
    const forwarded=(await boss.messages(dmA)).at(-1)!;
    const [copy]=await managerChat.details(direct,[forwarded.id]);
    expect(copy).toMatchObject({forwarded:true,refs:[],reactions:[],reply_id:null});
    expect(copy.file?.path).not.toBe(detail.file?.path);
    expect(await managerChat.download(direct,copy.file!)).toMatchObject(asset);
    const outsiderRead = await outsider.accessClient.storage.from("field-chat").download(detail.file!.path);
    expect(outsiderRead.error).toBeTruthy();

    checkpoint("attachment checks");
    // Changing the selected business must re-evaluate this account's role.
    await admin.from("business_members").insert({
      business_id: otherBusinessId, user_id: owner.id, email: owner.email,
      role: "viewer", status: "active",
    }).throwOnError();
    const secondary = await accountJobs(owner.accessClient, owner.id, otherBusinessId);
    expect(secondary.business.role).toBe("viewer");
    expect(ids(secondary.jobs)).toEqual([byNumber("ACCESS-FOREIGN").id]);
    expect(ids((await accountJobs(owner.accessClient, owner.id, businessId)).jobs)).toEqual(ids([...localJobs,newJob]));
    await admin.from("business_members").update({ role: "worker" })
      .eq("user_id", owner.id).eq("business_id", otherBusinessId).throwOnError();
    expect((await accountJobs(owner.accessClient, owner.id, otherBusinessId)).jobs).toEqual([]);

    checkpoint("business switch");
    // Keep profile + assignments intact: membership removal alone must revoke access.
    await admin.from("business_members").delete().eq("business_id", businessId)
      .eq("user_id", worker.id).throwOnError();
    expect((await accountBusinesses(worker.accessClient, worker.id)).some(item => item.id === businessId)).toBe(false);
    await expect(accountJobs(worker.accessClient, worker.id, businessId)).rejects.toThrow();
    const { data: removedRows } = await worker.client.from("work_orders")
      .select("id").eq("business_id", businessId).throwOnError();
    expect(removedRows).toEqual([]);
    await expect(workerRoom.load(job)).rejects.toThrow("ACCESS");
    await expect(workerChat.details(direct,[forwarded.id])).rejects.toThrow("ACCESS");
    const revokedFile=await worker.accessClient.storage.from("field-chat").download(copy.file!.path);
    expect(revokedFile.error).toBeTruthy();
    // All synthetic data is disposed with the GitHub-hosted test stack.
  }, 60000);
});
