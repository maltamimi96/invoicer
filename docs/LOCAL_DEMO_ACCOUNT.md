# Local demo account

This is fictional, additive sample data in the Docker/local Supabase instance only. It does not reset or delete existing data. Credentials are generated and printed at execution time, never stored in this document or source code.

Run from the repository root:

```sh
node scripts/seed-local-demo.mjs
```

The script discovers credentials using `supabase status -o env`, refuses non-loopback API and database URLs, and authenticates the demo owner. Re-running reuses deterministic sample identities and rotates only the demo owner's password. Existing non-demo tenants are untouched.

The business is **Harbour Home Services — DEMO**. It includes prospects; leads at New, Contacted, Qualified, Quoted, Awaiting payment and Lost; three paying Customers; draft/sent/accepted quotes; draft/unpaid/deposit/partial/paid invoices; immutable offline payment evidence; work orders, sites, reports, contacts, tasks, team profiles, products, materials, inventory, assets and expenses. It also includes qualification and paid-Customer onboarding forms, a qualification invite, draft contracts/content, and inactive recurring invoice/job examples.

Customer/account creation, promotion, lead stages, quote acceptance/conversion, form classification/invitation, offline payment ingestion, and payment projection use the real lifecycle commands. The projector runs in a local-only transaction temporarily scoped to the demo business, then restores the exact previous rollout-control row before commit. No effect-delivery worker runs.

After recording additional offline payments while testing, an honest `pending` lifecycle result may appear because the global rollout is intentionally left unchanged. Reconcile only this demo's accepted evidence with:

```sh
node scripts/seed-local-demo.mjs --project-only
```

This bounded local command restores rollout state, does not change credentials, and never dispatches receipts or webhooks.

## Safety

All recipients use reserved `.test` addresses. Outreach, automations and booking are disabled. Recurring examples are inactive with email and auto-charge disabled. No API keys, provider connections or payment methods are seeded.

**A local database alone does not make the app offline.** Next.js may still load provider secrets from `.env.local`. Launch through the approved safe-local development launcher that explicitly blanks external provider credentials. Until that launcher is verified, do not click Send, online Pay, AI, SMS, external Connect, or run cron/effect workers. Browsing, editing local records, forms and explicit offline payment recording are the intended testing paths. Never point this script at hosted Supabase or run a production migration/deployment.
