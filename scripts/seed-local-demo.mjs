/** Additive, reusable local-only demo. Never imports environment files or sends. */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const root = process.cwd();
const status = execFileSync(path.join(root, "node_modules/.bin/supabase"), ["status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const local = Object.fromEntries(status.split(/\r?\n/).flatMap((line) => {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  return match ? [[match[1], JSON.parse(match[2])]] : [];
}));
for (const key of ["API_URL", "DB_URL"]) {
  const url = new URL(local[key]);
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) throw new Error(`Refusing non-loopback ${key}`);
}
if (!local.ANON_KEY || !local.SERVICE_ROLE_KEY) throw new Error("Local CLI credentials missing");
const projectId = readFileSync(path.join(root, "supabase/config.toml"), "utf8").match(/^project_id\s*=\s*"([a-zA-Z0-9_-]+)"/m)?.[1];
if (!projectId) throw new Error("Local project id missing");
const sql = (query) => execFileSync("docker", ["exec", `supabase_db_${projectId}`, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-c", query], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const admin = createClient(local.API_URL, local.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const owner = createClient(local.API_URL, local.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const id = (key) => { const hex = createHash("sha256").update(`kirei-local-demo-v1:${key}`).digest("hex"); return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`; };
const hash = (value) => createHash("sha256").update(value).digest("hex");
const date = (days = 0) => new Date(Date.now() + days * 86400000).toISOString().slice(0,10);
const must = async (query, label) => { const { data, error } = await query; if (error) throw new Error(`${label}: ${error.message}`); return data; };
const skipped = [];
const seeded = {};
const add = async (table, key, values, optional = false) => {
  const rowId = id(`${table}:${key}`);
  const existing = await must(admin.from(table).select("id").eq("id", rowId).maybeSingle(), `lookup ${table}`);
  if (!existing) {
    const { error } = await admin.from(table).insert({ id: rowId, ...values });
    if (error) { if (optional) { skipped.push(`${table}/${key}: ${error.message}`); return null; } throw new Error(`${table}/${key}: ${error.message}`); }
  }
  seeded[table] = (seeded[table] ?? 0) + 1;
  return rowId;
};
const rpc = (name, args, client = owner) => must(client.rpc(name, args).single(), name);

function projectDemoOutboxes(businessId, outboxes) {
  if (![businessId,...outboxes].every((value)=>/^[0-9a-f-]{36}$/i.test(value))) throw new Error("Invalid local demo projection identity");
  const before = sql("SELECT row_to_json(c)::text FROM public.customer_lifecycle_rollout_control c WHERE rollout_name='payment_lifecycle'");
  sql(`BEGIN; SELECT set_config('request.jwt.claims','{"role":"service_role"}',true); CREATE TEMP TABLE demo_saved_rollout AS SELECT * FROM public.customer_lifecycle_rollout_control; UPDATE public.customer_lifecycle_rollout_control SET ordered_business_ids=ARRAY['${businessId}'::uuid],cohort_target=1,writer_cutover_enabled=true,read_cutover_enabled=true,auto_paused=false,pause_reason=NULL,paused_at=NULL,recovery_cutoff_at=NULL WHERE rollout_name='payment_lifecycle'; ${outboxes.map((outbox) => `SELECT * FROM public.project_customer_lifecycle_payment_now('${outbox}'::uuid,'local-demo-seed');`).join(" ")} UPDATE public.customer_lifecycle_rollout_control c SET ordered_business_ids=s.ordered_business_ids,cohort_target=s.cohort_target,writer_cutover_enabled=s.writer_cutover_enabled,read_cutover_enabled=s.read_cutover_enabled,auto_paused=s.auto_paused,pause_reason=s.pause_reason,paused_at=s.paused_at,recovery_cutoff_at=s.recovery_cutoff_at FROM demo_saved_rollout s WHERE c.rollout_name=s.rollout_name; COMMIT;`);
  if (before !== sql("SELECT row_to_json(c)::text FROM public.customer_lifecycle_rollout_control c WHERE rollout_name='payment_lifecycle'")) throw new Error("Rollout control preservation check failed");
}

if (process.argv.includes("--project-only")) {
  const demo = await must(admin.from("businesses").select("id").eq("id",id("business")).eq("name","Harbour Home Services — DEMO").single(), "find scoped demo");
  const pending = await must(admin.from("customer_lifecycle_projection_outbox").select("id").eq("business_id",demo.id).in("status",["pending","failed"]).limit(100), "find demo pending evidence");
  projectDemoOutboxes(demo.id,pending.map((entry)=>entry.id));
  console.log(JSON.stringify({ localApi:local.API_URL,businessId:demo.id,projected:pending.length,rolloutControlPreserved:true,externalEffectsDispatched:0 },null,2));
  process.exit(0);
}

const email = "demo.owner@kirei.test";
const password = `Demo!${randomBytes(18).toString("base64url")}9a`;
const users = await must(admin.auth.admin.listUsers({ page: 1, perPage: 1000 }), "list local users");
let user = users.users.find((entry) => entry.email === email);
if (user) await must(admin.auth.admin.updateUserById(user.id, { password, email_confirm: true }), "refresh demo password");
else user = (await must(admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "Jamie Morgan — Local Demo" } }), "create demo owner")).user;
const login = await must(owner.auth.signInWithPassword({ email, password }), "verify owner login");
if (login.user.id !== user.id) throw new Error("Owner authentication identity mismatch");
let business = await must(admin.from("businesses").select("*").eq("user_id", user.id).eq("name", "Harbour Home Services — DEMO").maybeSingle(), "find demo business");
if (!business) business = await must(admin.from("businesses").insert({ id: id("business"), user_id: user.id, name: "Harbour Home Services — DEMO", email: "office@harbour-demo.test", phone: "+61255501000", address: "24 Sample Street", city: "Sydney", postcode: "2000", country: "Australia", currency: "AUD", locale: "en-AU", industry_preset: "field-service", invoice_prefix: "DEMO-INV", quote_prefix: "DEMO-QUO", work_order_prefix: "DEMO-WO", deposit_percent: 20, default_notes: "FICTIONAL LOCAL DEMO — do not send or process real payments.", payment_terms: "Demo only. Payment due within 14 days." }).select().single(), "create demo business");
const biz = business.id;
const base = { business_id: biz, user_id: user.id };
const accountRows = [];
const scenarios = [
  ["new", "Alex Green", "new", "Roof inspection enquiry"],
  ["contacted", "Priya Shah", "contacted", "Gutter replacement — measurements requested"],
  ["qualified", "Daniel Chen", "qualified", "Commercial maintenance scope collected"],
  ["quoted", "Olivia Wilson", "quoted", "Bathroom waterproofing quote sent"],
  ["awaiting", "Noah Brown", "awaiting_payment", "Accepted quote — deposit pending"],
  ["deposit", "Mia Thompson", "awaiting_payment", "Roof restoration — deposit received"],
  ["partial", "Ethan Williams", "awaiting_payment", "Exterior painting — progress payment"],
  ["paid", "Isabella Martin", "awaiting_payment", "Completed gutter cleaning — paid in full"],
  ["lost", "Lucas Anderson", "lost", "Chose another supplier"],
];
for (const [key, name, stage, notes] of scenarios) {
  const created = await rpc("create_lead_account", { p_business_id: biz, p_actor_id: user.id, p_operation_key: id(`account:${key}`), p_name: name, p_email: `${key}@customer-demo.test`, p_phone: `+6145550${String(accountRows.length + 1000)}`, p_address: `${accountRows.length + 10} Example Avenue`, p_city: "Sydney", p_postcode: "2000", p_country: "Australia", p_company: key === "qualified" ? "Demo Strata Group" : null, p_notes: `LOCAL DEMO: ${notes}` });
  const lead = await must(owner.from("leads").select("status").eq("id", created.lead_id).single(), "lead status");
  if (lead.status !== "won") await rpc("set_lead_stage", { p_business_id: biz, p_lead_id: created.lead_id, p_stage: stage, p_actor_id: user.id });
  accountRows.push({ key, name, lead: created.lead_id, account: created.customer_id });
  await add("lead_notes", key, { ...base, lead_id: created.lead_id, body: notes });
}
seeded.leads = accountRows.length; seeded.customers = accountRows.length;
for (const [index, name] of ["Sophie Turner", "Jack Harris", "Amelia White", "Leo Robinson", "Charlotte King", "William Scott"].entries()) {
  await add("prospects", String(index), { ...base, name, email: `prospect${index}@prospect-demo.test`, company: ["Demo Property Group", "Demo Cafe", "Demo Retail", "Demo Strata"][index % 4], phone: `+6145550200${index}`, status: index === 1 ? "qualified" : "new", source: "manual local demo", tags: ["demo", index % 2 ? "commercial" : "residential"], notes: "Fictional prospect. No outreach or sending permitted." });
}
const converted = await rpc("promote_prospect_to_lead", { p_business_id: biz, p_prospect_id: id("prospects:1"), p_actor_id: user.id, p_operation_key: id("promotion:prospect1") });
seeded.leads++; seeded.customers++;
const items = [{ id: id("line-item"), name: "Inspection and service package", description: "Fictional labour and materials", quantity: 1, unit_price: 1000, tax_rate: 10, total: 1100 }];
const invoices = [];
for (const row of accountRows.filter((entry) => !["new", "contacted", "lost"].includes(entry.key))) {
  const quoteId = await add("quotes", row.key, { ...base, number: `DEMO-QUO-${row.key.toUpperCase()}`, status: row.key === "qualified" ? "draft" : "sent", customer_id: row.account, lead_id: row.lead, issue_date: date(-3), expiry_date: date(25), line_items: items, subtotal: 1000, tax_total: 100, total: 1100, currency: "AUD", notes: `DEMO scope for ${row.name}`, terms: "Demo only — no real payment requested." });
  if (["awaiting", "deposit", "partial", "paid"].includes(row.key)) {
    let quote = await must(admin.from("quotes").select("status,invoice_id").eq("id", quoteId).single(), "quote state");
    if (quote.status !== "accepted") {
      const tokenHash = hash(`local-demo-acceptance:${quoteId}:${randomBytes(12).toString("hex")}`);
      await rpc("create_quote_acceptance_capability", { p_business_id: biz, p_quote_id: quoteId, p_token_hash: tokenHash, p_expires_at: new Date(Date.now()+86400000).toISOString(), p_actor_id: user.id });
      const accepted = await rpc("consume_quote_acceptance_capability", { p_token_hash: tokenHash, p_quote_id: quoteId, p_create_deposit: row.key === "deposit", p_deposit_percent: row.key === "deposit" ? 20 : null }, admin);
      quote.invoice_id = accepted.invoice_id;
    }
    if (!quote.invoice_id) {
      const convertedInvoice = await rpc("convert_accepted_quote_to_invoice", {
        p_business_id: biz, p_quote_id: quoteId, p_actor_id: user.id, p_due_days: 14,
      });
      quote.invoice_id = convertedInvoice.invoice_id;
      await must(owner.from("invoices").update({ status: "sent" }).eq("id", quote.invoice_id), "mark demo invoice sent");
    }
    invoices.push({ ...row, invoice: quote.invoice_id });
  } else {
    const invoiceId = await add("invoices", row.key, { ...base, number: `DEMO-INV-${row.key.toUpperCase()}`, status: row.key === "qualified" ? "draft" : "sent", customer_id: row.account, lead_id: row.lead, issue_date: date(-3), due_date: date(14), line_items: items, subtotal: 1000, tax_total: 100, total: 1100, currency: "AUD" });
    invoices.push({ ...row, invoice: invoiceId });
  }
}
const outboxes = [];
for (const row of invoices.filter((entry) => ["deposit", "partial", "paid"].includes(entry.key))) {
  let target = row.invoice;
  if (row.key === "deposit") target = (await must(admin.from("invoices").select("id").eq("parent_invoice_id", row.invoice).single(), "deposit invoice")).id;
  const op = id(`offline-payment:${row.key}`);
  const oldPayment = await must(admin.from("payments").select("effective_at").eq("business_id", biz).eq("operation_id", op).maybeSingle(), "payment retry");
  const result = await rpc("record_offline_payment", { p_business_id: biz, p_invoice_id: target, p_amount: row.key === "deposit" ? 220 : row.key === "partial" ? 440 : 1100, p_effective_at: oldPayment?.effective_at ?? `${date(-1)}T10:00:00Z`, p_method: "bank_transfer", p_reference: `LOCAL-DEMO-${row.key}`, p_notes: "Fictional offline evidence for local testing only", p_operation_id: op, p_actor_id: user.id });
  outboxes.push(result.outbox_id);
}
// Local fixture-only scope: all temporary rollout changes and actual projector
// commands share one transaction, and the exact prior control row is restored
// before commit. No global cohort expansion remains and no delivery worker runs.
projectDemoOutboxes(biz,outboxes);

const paid = accountRows.filter((entry) => ["deposit", "partial", "paid"].includes(entry.key));
const profiles = [];
for (const [index, name, title] of [[0,"Jamie Morgan","Owner / estimator"],[1,"Taylor Lee","Field supervisor"],[2,"Riley Parker","Roofing technician"],[3,"Sam Patel","Office coordinator"]]) profiles.push(await add("member_profiles", String(index), { business_id: biz, user_id: index === 0 ? user.id : null, email: index === 0 ? email : `crew${index}@team-demo.test`, name, role_title: title, skills: [index === 3 ? "Scheduling" : "Roofing", "Safety trained"], bio: "Fictional demo team profile" }));
for (const [index, row] of paid.entries()) {
  const site = await add("sites", row.key, { business_id: biz, account_id: row.account, label: index === 1 ? "Commercial premises" : "Home", address: `${index+15} Example Avenue`, city: "Sydney", state: "NSW", postcode: "2000", country: "Australia", access_notes: "DEMO: access via side gate; call before arrival." });
  const wo = await add("work_orders", row.key, { ...base, number: `DEMO-WO-${index+1}`, title: ["Roof restoration — deposit received","Exterior painting — in progress","Gutter cleaning — completed"][index], customer_id: row.account, lead_id: row.lead, site_id: site, property_address: `${index+15} Example Avenue, Sydney`, status: ["assigned","in_progress","completed"][index], scheduled_date: date(index-1), assigned_to_profile_id: profiles[index % 2 + 1], description: "Fictional local service job", scope_of_work: "Inspect, protect work area, complete service, clean site and document completion." });
  await add("customer_notes", row.key, { business_id: biz, customer_id: row.account, content: "DEMO: prefers weekday appointments and written updates." });
  await add("job_materials", row.key, { business_id: biz, work_order_id: wo, name: "Roof sealant", qty: 2, unit: "tube", unit_cost: 18, unit_price: 35, billable: true, added_by: user.id }, true);
  await add("job_time_entries", row.key, { business_id: biz, work_order_id: wo, member_profile_id: profiles[1], user_id: user.id, type: "work", started_at: `${date(-1)}T22:00:00Z`, ended_at: `${date()}T00:00:00Z`, duration_seconds: 7200, notes: "Demo labour entry" }, true);
  await add("job_timeline_events", row.key, { business_id: biz, work_order_id: wo, type: "note", actor_type: "user", actor_id: user.id, actor_label: "Jamie — Demo", payload: { note: "Demo job prepared for user testing." }, visible_to_customer: true }, true);
  await add("reports", row.key, { ...base, customer_id: row.account, title: `Demo inspection — ${row.name}`, status: "draft", property_address: `${index+15} Example Avenue`, inspection_date: date(-2), sections: [{ title: "Findings", content: "Fictional sample finding: weathered flashing requires attention." }], photos: [] }, true);
}
for (const [index, title] of ["Follow up on waterproofing quote","Review commercial scope","Book restoration crew","Prepare progress invoice","Check completed job photos","Reconcile demo bank transfer"].entries()) await add("tasks", String(index), { business_id: biz, created_by: user.id, title, description: "Fictional task for local workflow testing", status: ["todo","in_progress","in_review","done"][index%4], priority: index === 2 ? "high" : "normal", due_date: date(index-2), position: index });
for (const [index,name] of ["Demo Building Supplier","Demo Property Manager","Demo Electrician"].entries()) await add("contacts", String(index), { business_id: biz, name, company: name, email: `contact${index}@contacts-demo.test`, phone: `+6125550300${index}`, lifecycle_stage: "contact", tags: ["demo","supplier"], notes: "Fictional operational contact" }, true);
for (const [index,name,price,unit] of [[0,"Roof inspection",180,"visit"],[1,"Gutter cleaning",300,"job"],[2,"Roof restoration",4500,"job"],[3,"Painting labour",95,"hour"],[4,"Waterproofing membrane",55,"m²"],[5,"Maintenance call-out",150,"visit"]]) await add("products", String(index), { ...base, name, description: "Demo service catalog", unit_price: price, tax_rate: 10, unit });
for (const [index,name,cost] of [[0,"Roof sealant",18],[1,"Primer 10L",125],[2,"Gutter bracket",8.5],[3,"Waterproofing membrane",35]]) await add("materials", String(index), { ...base, name, sku: `DEMO-MAT-${index+1}`, supplier: "Demo Building Supplier", cost_price: cost, sell_price: cost*1.6, tax_rate: 10, unit: "each" });
await add("stock_movements", "opening", { business_id: biz, product_id: id("products:4"), delta: 40, reason: "received", note: "Fictional opening demo stock", created_by: user.id }, true);
for (const [index,name] of ["Demo service van","Extension ladder","Airless sprayer"].entries()) await add("assets", String(index), { business_id: biz, name, category: index === 0 ? "vehicle" : "equipment", identifier: `DEMO-ASSET-${index+1}`, status: "active", purchase_cost: [30000,650,2200][index], next_service_on: date(30), notes: "Fictional local asset" }, true);
for (const [index,vendor,amount] of [[0,"Demo Building Supplier",275],[1,"Demo Fuel Station",95],[2,"Demo Equipment Hire",180]]) await add("expenses", String(index), { ...base, vendor, category: index === 1 ? "fuel" : "materials", description: "Fictional demo expense", amount, tax_amount: Math.round(amount/11*100)/100, spent_on: date(-index-1), payment_method: "bank_transfer", status: "recorded" }, true);
const schema = [{ id:"name",type:"text",label:"Full name",required:true },{ id:"email",type:"email",label:"Email address",required:true },{ id:"address",type:"text",label:"Property address",required:true },{ id:"scope",type:"textarea",label:"What help do you need?",required:true }];
for (const [kind,key,purpose] of [["public","qualification","qualification"],["onboarding","onboarding","customer_onboarding"]]) {
  const table = kind === "public" ? "public_forms" : "onboarding_forms";
  const form = await add(table, key, { business_id: biz, name: purpose === "qualification" ? "Demo enquiry and qualification" : "Demo paid customer onboarding", ...(kind === "public" ? { slug: "demo-harbour-enquiry" } : {}), status: "draft", schema, settings: { notify_email: false, send_confirmation: false } });
  await rpc("classify_form_purpose", { p_business_id: biz, p_form_kind: kind, p_form_id: form, p_purpose: purpose, p_actor_id: user.id });
  await must(owner.from(table).update({ status: kind === "public" ? "published" : "active" }).eq("id",form), "activate demo form");
  if (kind === "onboarding") await add("onboarding_requests", "paid", { business_id: biz, form_id: form, customer_id: paid[2].account, status: "pending" }, true);
}
const qualificationHash = hash(`demo-qualification-invite:${biz}`);
const invite = await rpc("issue_public_form_invite", { p_business_id: biz, p_form_id: id("public_forms:qualification"), p_lead_id: accountRows[1].lead, p_customer_id: null, p_token_hash: qualificationHash, p_expires_at: new Date(Date.now()+7*86400000).toISOString(), p_actor_id: user.id });
seeded.public_form_invites = 1;
for (const table of ["automations_settings","outreach_settings"]) await must(admin.from(table).upsert({ business_id: biz, enabled: false }), `disable ${table}`);
for (const table of ["onboarding_settings","form_builder_settings"]) await must(admin.from(table).upsert({ business_id: biz, enabled: true }), `enable ${table}`);
await must(admin.from("booking_settings").upsert({ business_id: biz, enabled: false, slug: "harbour-demo-local", notify_customer_email: false, notify_customer_sms: false, notify_team_email: false, create_lead: true, create_work_order: false }), "disabled demo booking");
await add("appointment_types", "inspection", { business_id: biz, name: "Demo roof inspection", duration_minutes: 60, active: true, price_display: "$180 demo", color: "#177e78" }, true);
await add("recurring_invoices", "maintenance", { ...base, name: "Demo quarterly maintenance", customer_id: paid[2].account, line_items: items, subtotal: 1000, tax_total: 100, total: 1100, cadence: "quarterly", next_run_on: date(60), auto_charge: false, send_email: false, active: false }, true);
await add("recurring_jobs", "maintenance", { ...base, name: "Demo maintenance schedule", title: "Quarterly gutter inspection", customer_id: paid[2].account, cadence: "quarterly", next_occurrence_at: date(60), active: false, auto_invoice: false, auto_charge: false }, true);
const template = await add("contract_templates", "service", { business_id: biz, name: "Demo service agreement", content_html: "<h1>Demo service agreement</h1><p>Fictional local document. No external signature request.</p>" }, true);
await add("contracts", "service", { ...base, customer_id: paid[2].account, title: "Demo maintenance service agreement", status: "draft", content_html: "<h1>Demo service agreement</h1><p>Scope, access, payment terms, and warranty — fictional sample.</p>" }, true);
const brand = await add("content_brands", "brand", { business_id: biz, customer_id: paid[2].account, name: "Harbour Demo Property", industry: "Property services", services: ["Maintenance","Roof care"], service_area: "Sydney", audience: "Homeowners", voice: "Helpful and practical", status: "active" }, true);
if (brand) { await add("content_topics", "topic", { business_id: biz, brand_id: brand, title: "Preparing gutters for spring", detail: "Fictional draft topic", status: "queued" }, true); await add("content_campaigns", "campaign", { business_id: biz, brand_id: brand, name: "Demo spring maintenance", status: "draft", cadence: "weekly" }, true); await add("content_pieces", "piece", { business_id: biz, brand_id: brand, topic: "Demo gutter maintenance checklist", kind: "post", platforms: ["instagram"], status: "idle" }, true); }

const counts = {};
for (const table of ["prospects","leads","customers","quotes","invoices","payments","work_orders","contacts","sites","tasks","member_profiles","products","materials","public_forms","onboarding_forms","onboarding_requests","public_form_invites","expenses","assets","reports","contracts","contract_templates","recurring_invoices","recurring_jobs","content_brands","content_topics","content_campaigns","content_pieces"]) {
  const { count,error } = await owner.from(table).select("*",{count:"exact",head:true}).eq("business_id",biz);
  if (error) skipped.push(`owner read ${table}: ${error.message}`); else counts[table] = count;
}
const visibleCustomers = await must(owner.rpc("list_lifecycle_accounts",{p_business_id:biz,p_scope:"customer",p_include_archived:false}),"verify customer boundary");
const visibleAccounts = await must(owner.rpc("list_lifecycle_accounts",{p_business_id:biz,p_scope:"operational",p_include_archived:false}),"verify operational boundary");
if (visibleCustomers.length !== 3 || visibleCustomers.some((row)=>row.lifecycle_stage !== "client" || !row.first_payment_id)) throw new Error("Paid Customer read invariant failed");
if (visibleAccounts.length < 10) throw new Error("Operational account coverage failed");
console.log(JSON.stringify({ localApi:local.API_URL, loginUrl:"http://127.0.0.1:3000/auth/login", email,password,userId:user.id,businessId:biz,businessName:business.name,counts,customerDirectoryCount:visibleCustomers.length,operationalAccountCount:visibleAccounts.length,rolloutControlPreserved:true,sendsDisabled:true,skipped },null,2));
