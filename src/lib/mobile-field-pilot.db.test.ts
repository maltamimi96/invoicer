import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as SupabaseClient | null }));

vi.mock("../../mobile/src/lib/supabase", () => ({
  get supabase() {
    if (!session.client) throw new Error("The pilot worker has not signed in");
    return session.client;
  },
}));

vi.mock("expo-file-system/legacy", () => ({
  EncodingType: { Base64: "base64" },
  // A synthetic single-pixel PNG. Only device file reading is replaced.
  readAsStringAsync: async () =>
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRyoAAAAASUVORK5CYII=",
}));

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
    // Keep Expo's ambient React Native types out of the web typecheck.
    const { uploadJobPhoto } = await vi.importActual<{
      uploadJobPhoto(uri: string): Promise<{ url: string; path: string }>;
    }>("../../mobile/src/lib/storage");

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
    const photo = await uploadJobPhoto("file:///pilot-roof.png");
    expect(photo.path.startsWith(`${workerUser.id}/`)).toBe(true);
    await jobs.addWorkOrderPhoto(jobId, { url: photo.url, taken_at: new Date().toISOString() });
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
    expect(photos).toEqual([{ url: photo.url, taken_by: workerUser.id }]);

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
});
