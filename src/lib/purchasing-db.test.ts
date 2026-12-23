import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// Execute only inside the existing disposable hosted runner. No database URL,
// password, host metadata or installed local stack is accepted by this suite.
function target() {
  if (process.env.RUN_DB_TESTS !== "1" || process.platform !== "linux" ||
      process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
    throw new Error("Purchasing concurrency requires disposable GitHub-hosted Linux");
  }
  const container = process.env.AGENCY_DB_CONTAINER ?? "";
  const port = Number(process.env.AGENCY_DB_PORT);
  const url = new URL(process.env.SUPABASE_URL ?? "");
  if (!/^supabase_db_kirei-ci-[0-9]+-[0-9]+$/.test(container) || !Number.isInteger(port) ||
      port < 10000 || port > 64000 || url.origin !== `http://127.0.0.1:${port}` ||
      url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("Refusing a non-disposable purchasing database target");
  }
  const mapped = spawnSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" });
  if (mapped.status !== 0 || !mapped.stdout.trim().split(/\s+/).some(s => s.endsWith(`:${port + 1}`))) {
    throw new Error("Disposable database mapping differs from runner allocation");
  }
  return container;
}
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
class Connection {
  readonly process: ChildProcessWithoutNullStreams;
  pid = 0;
  private output = "";
  private errors = "";
  private pending: { marker: string; resolve: (s: string) => void; reject: (e: Error) => void } | null = null;
  constructor(container: string) {
    this.process = spawn("docker", ["exec", "-i", "--user", "postgres", container, "psql", "-X", "-qAt",
      "--host=/var/run/postgresql", "--username=postgres", "--dbname=postgres", "--no-password",
      "--set=ON_ERROR_STOP=1", "--set=VERBOSITY=verbose"], { stdio: "pipe" });
    this.process.stdout.on("data", chunk => {
      this.output += String(chunk);
      const pending = this.pending;
      if (pending && this.output.includes(pending.marker)) {
        const result = this.output.slice(0, this.output.indexOf(pending.marker)).trim();
        this.pending = null;
        this.output = "";
        pending.resolve(result);
      }
    });
    this.process.stderr.on("data", chunk => { this.errors += String(chunk); });
    this.process.on("error", error => { this.pending?.reject(error); this.pending = null; });
    this.process.on("exit", code => {
      this.pending?.reject(new Error(`Disposable SQL exited ${code}: ${this.errors}`));
      this.pending = null;
    });
  }
  query(sql: string): Promise<string> {
    if (this.pending) throw new Error("One command per test connection at a time");
    if (this.process.exitCode !== null) return Promise.reject(new Error("Connection closed"));
    this.output = "";
    this.errors = "";
    const marker = "done_" + randomUUID().replaceAll("-", "");
    return new Promise((resolve, reject) => {
      this.pending = { marker, resolve, reject };
      this.process.stdin.write(sql + "\n\\echo " + marker + "\n");
    });
  }
}
async function harness() {
  const container = target();
  const sessions: Connection[] = [];
  async function connect() {
    const connection = new Connection(container);
    sessions.push(connection);
    connection.pid = Number(await connection.query("SET statement_timeout='12s'; SET lock_timeout='10s'; SELECT pg_backend_pid();"));
    return connection;
  }
  const monitor = await connect();
  const owner = randomUUID(), admin = randomUUID(), business = randomUUID(), job = randomUUID(), product = randomUUID();
  await monitor.query(`
    INSERT INTO auth.users(id,aud,role,email) VALUES
      (${literal(owner)},'authenticated','authenticated',${literal(owner + "@example.test")}),
      (${literal(admin)},'authenticated','authenticated',${literal(admin + "@example.test")});
    INSERT INTO public.businesses(id,user_id,name,currency) VALUES(${literal(business)},${literal(owner)},'Concurrency fixture','AUD');
    INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES(${literal(business)},${literal(admin)},${literal(admin + "@example.test")},'admin','active');
    INSERT INTO public.work_orders(id,business_id,user_id,number,title) VALUES(${literal(job)},${literal(business)},${literal(owner)},'CONCURRENT','Fixture');
    INSERT INTO public.products(id,business_id,user_id,name,track_stock,stock_qty,unit_cost,unit_price) VALUES(${literal(product)},${literal(business)},${literal(owner)},'Fixture',true,20,9.5,20);
  `);
  async function actor(connection: Connection, id = admin) {
    await connection.query(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims=${literal(JSON.stringify({ role: "authenticated", sub: id }))};`);
  }
  function rpc(action: string, payload: Record<string, unknown> = {}) {
    return `SELECT public.field_purchasing(${literal(business)},${literal(job)},${literal(action)},${literal(JSON.stringify(payload))}::jsonb)::text;`;
  }
  async function blocked(connection: Connection) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (await monitor.query(`SELECT cardinality(pg_blocking_pids(${connection.pid}))>0;`) === "t") return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error("Expected a proven database lock wait");
  }
  async function cleanup() {
    const pids = sessions.filter(s => s !== monitor && s.pid).map(s => s.pid);
    if (pids.length) await monitor.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid IN (${pids.join(",")});`).catch(() => {});
    for (const session of sessions) session.process.stdin.end();
    // The parent runner destroys the entire stack and fixtures after the suite.
  }
  return { monitor, owner, admin, business, job, product, connect, actor, rpc, blocked, cleanup };
}

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("purchasing transaction authorization", () => {
  it("holds admin authorization while a purchase waits on stock, then rejects after revocation", async () => {
    const h = await harness();
    try {
      const blocker = await h.connect(), buyer = await h.connect(), revoker = await h.connect();
      await blocker.query(`BEGIN; SELECT id FROM public.products WHERE id=${literal(h.product)} FOR UPDATE;`);
      await h.actor(buyer);
      const purchase = buyer.query(h.rpc("use", { key: randomUUID(), product_id: h.product, quantity: 1 }));
      await h.blocked(buyer);
      const revoke = revoker.query(`UPDATE public.business_members SET status='pending' WHERE business_id=${literal(h.business)} AND user_id=${literal(h.admin)};`);
      await h.blocked(revoker); // Regression: old RPC let revocation commit here.
      await blocker.query("COMMIT;");
      expect(JSON.parse(await purchase).products[0].stock).toBe(19);
      await buyer.query("COMMIT;");
      await revoke;
      const late = await h.connect();
      await h.actor(late);
      await expect(late.query(h.rpc("load"))).rejects.toThrow("42501");
    } finally { await h.cleanup(); }
  }, 30000);

  it("rejects queued load and purchase when revocation acquires membership first", async () => {
    const h = await harness();
    try {
      const revoker = await h.connect(), buyer = await h.connect(), reader = await h.connect();
      await revoker.query(`BEGIN; UPDATE public.business_members SET role='viewer' WHERE business_id=${literal(h.business)} AND user_id=${literal(h.admin)};`);
      await h.actor(buyer); await h.actor(reader);
      const purchase = buyer.query(h.rpc("use", { key: randomUUID(), product_id: h.product, quantity: 1 })).then(() => "allowed", e => String(e));
      const load = reader.query(h.rpc("load")).then(() => "allowed", e => String(e));
      await h.blocked(buyer); await h.blocked(reader);
      await revoker.query("COMMIT;");
      expect(await purchase).toContain("42501");
      expect(await load).toContain("42501");
      expect(await h.monitor.query(`SELECT stock_qty FROM public.products WHERE id=${literal(h.product)};`)).toBe("20");
    } finally { await h.cleanup(); }
  }, 30000);

  it("holds ownership on load and serializes overlapping identical receipt keys", async () => {
    const h = await harness();
    try {
      const owner = await h.connect(), transfer = await h.connect();
      await h.actor(owner, h.owner);
      await owner.query(h.rpc("load"));
      const change = transfer.query(`BEGIN; UPDATE public.businesses SET user_id=${literal(h.admin)} WHERE id=${literal(h.business)};`);
      await h.blocked(transfer);
      await owner.query("COMMIT;"); await change; await transfer.query("ROLLBACK;");
      await h.actor(owner, h.owner);
      const offer = JSON.parse(await owner.query(h.rpc("offer", { key: randomUUID(), product_id: h.product, supplier: "Fixture", unit_cost: 9.5, lead_days: 1 }))).offers[0].id;
      const order = JSON.parse(await owner.query(h.rpc("draft", { key: randomUUID(), offer_id: offer, quantity: 8 }))).orders[0].id;
      await owner.query(h.rpc("approve", { key: randomUUID(), order_id: order }));
      await owner.query(h.rpc("ordered", { key: randomUUID(), order_id: order }));
      await owner.query("COMMIT;");
      const first = await h.connect(), second = await h.connect(), blocker = await h.connect();
      await blocker.query(`BEGIN; SELECT id FROM public.products WHERE id=${literal(h.product)} FOR UPDATE;`);
      await h.actor(first); await h.actor(second);
      const payload = { key: randomUUID(), order_id: order, quantity: 8 };
      const receipt = first.query(h.rpc("receive", payload)); await h.blocked(first);
      const retry = second.query(h.rpc("receive", payload)); await h.blocked(second);
      await blocker.query("COMMIT;");
      expect(JSON.parse(await receipt).products[0].stock).toBe(28);
      await first.query("COMMIT;");
      expect(JSON.parse(await retry).products[0].stock).toBe(28);
      await second.query("COMMIT;");
      expect(await h.monitor.query(`SELECT count(*) FROM public.stock_movements WHERE business_id=${literal(h.business)} AND reason='received';`)).toBe("1");
      expect(await h.monitor.query(`SELECT received FROM public.field_purchase_orders WHERE id=${literal(order)};`)).toBe("8.000");
    } finally { await h.cleanup(); }
  }, 30000);
});
