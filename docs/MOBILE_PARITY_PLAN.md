# Mobile Feature Parity Plan

## Prospect conversion timeline — local 2026-10-23

Web Prospect detail now merges existing notes/email activity with the authoritative `prospect_promoted` lifecycle event, retaining its original timestamp and linking to the resulting Lead. MCP `list_prospect_activities` uses the same business/prospect-scoped presentation under `prospects:read`. Native Prospect activity parity remains Phase 2. This is read-time presentation only: it writes or backfills no events, changes no schema, and triggers no email, payment, provider or hosted action.

## Lead calendar follow-up visibility — local 2026-10-23

Web Lead calendar retains lead-arrival dates and now also shows due-dated Lead follow-up tasks with distinct pending/completed styling, assigned staff, and links to the task and Lead. Date-only due values are grouped without UTC conversion. The data comes from the existing session/RLS-scoped task action; a task-load failure is shown rather than treated as an empty calendar. Native calendar follow-up visibility remains a Phase 2 parity item; no shared schema, reminder delivery, payments, or external services changed.

## Follow-up completion controls — local 2026-10-23

Web Lead detail and task editor provide Mark complete / Reopen (Done / To do), preserving the due date, assignment and lead link. Existing MCP `update_task_status` supports the same statuses. Native follow-up controls remain Phase 2 before release; no shared types or permissions changed. No payment or reminder-delivery work.

## Scheduled Lead follow-ups — local 2026-10-22

Web Tasks now link to Leads through `related_lead_id`, with mandatory due date and owner/admin/editor assignee. Lead detail lists linked tasks and opens create/edit deep links. The mobile Task mirror includes the optional field; native Lead selector, follow-up list, and due/assignment validation remain a Phase 2 parity follow-up before release. No email/SMS scheduler or payment behavior is included. Database isolation applies equally to native clients.

## Local stage visibility repair — 2026-10-22

Web board/list/drawer/detail now use all ten lifecycle stages. Won is terminal and automatic; no manual customer promotion. Existing quote opens directly. Mobile shared LeadStatus mirror expanded; native screens still require Phase 2 adoption of the full vocabulary and equivalent transition controls before release. Native UI/device parity is not claimed. Local follow-up test confirmed saved notes, but scheduled tasks lack a lead relation; this remains a shared product gap, not a reminder implementation.

## Local quote conversion UX — 2026-10-22

Secure acceptance sharing: web Share now offers an explicit Generate acceptance link action for sent, unexpired, lead-linked quotes. MCP `get_portal_links` supports explicit `include_acceptance` under quotes-write scope and sales-write role. Native generation UI remains a tracked Phase 2 follow-up; existing customer-facing web portal works on mobile browsers. No new shared database types or permissions. Native UI/device tests remain pending.

Web draft/list invoice controls now require accepted status and no existing invoice, with acceptance guidance. Native parity is pending: mirror this eligibility and guidance in the quote detail before release. This local-only repair changes no server contract; existing server conversion enforcement remains authoritative. Native UI was not tested in this walkthrough. Track alongside `docs/quote-save-issue-2026-10-22.md`.

## Accepted quote to delivery handoff — 2026-10-26

The web source now exposes one atomic, idempotent accepted-quote → linked draft work-order command through quote detail and MCP. It preserves the customer and optional originating Lead, leaves payment/Won state unchanged, and sends the user to the existing job editor for scheduling. The additive database command remains unapplied until its isolated database and security gates pass. Native quote detail does not yet expose this Create/Open work-order action; native parity and device testing remain pending and no mobile release claim is made.

**Goal:** Connected Hub becomes the full Kirei experience on mobile — same features as the web app, with role-aware access (owner > admin > editor > worker > viewer).

This document is the canonical roadmap. Every web feature shipped from now on must also ship on mobile (or have a tracked exception with rationale). Update the matrix below in the same PR that changes web behaviour.

---

## Where we are today (May 2026)

### Mobile (Connected Hub) — currently a worker-only app
- ✅ Auth — login + signup with invite code
- ✅ Dashboard — today's jobs (worker-flavoured)
- ✅ Tasks — kanban-lite (mobile)
- ✅ Schedule — list of upcoming jobs
- ✅ Profile / settings — basic
- ✅ Job detail — booker/onsite contacts, native maps, photo gallery, status changes
- ❌ Everything else (see matrix below)

### Web (Kirei)
- 25+ pages, ~200 server actions, full multi-tenant with RBAC

---

## Architecture for parity

### Auth + tenancy
- **Same Supabase backend.** Mobile signs into the same auth.users → same business_members → RLS handles the rest. No duplicate user system.
- **Multi-business switcher** mirrors web — list of businesses the user is a member of, store the active one in AsyncStorage.

### Role-based navigation
Mobile bottom-tab bar adapts to the caller's role in the active business. Same role helpers (`canEdit`, `canManageTeam`, `isOwner`, `isWorker`) are mirrored in mobile to match `lib/permissions.ts` exactly.

| Role | Tabs visible |
|---|---|
| Owner / Admin | Dashboard · Sales · Service · Customers · Assistant · Profile |
| Editor | Same minus Settings/Team |
| Viewer | Read-only versions |
| Worker | Dashboard · Jobs · Schedule · Tasks · Profile |

Sub-pages reachable via stack navigation off each tab.

### Data layer
Mobile calls server actions via `supabase.rpc()` or directly via Supabase queries (RLS enforces tenancy). Heavy lifting (briefing engine, AI agent, PDF render) stays server-side and is invoked the same way.

### Shared code with web
- Type definitions (`types/database.ts`) — copy via build step or symlink
- Permissions helpers (`lib/permissions.ts`) — mirror exactly
- Country/address formats (`lib/country-formats.ts`) — mirror exactly

### Mobile-only adjustments
- Native voice via `expo-speech-recognition` (replaces Web Speech API) — already wired for the agent panel via Whisper fallback
- Share via `expo-sharing` (native share sheet, replaces clipboard-only)
- Push notifications via `expo-notifications` (briefing alerts, new lead pings)
- Click-to-call uses `Linking.openURL("tel:...")` — already done
- Camera direct-capture in photo flows
- File downloads use `expo-file-system` for PDFs

---

## Feature parity matrix

Status legend: ✅ done · 🟡 partial · ❌ missing · 🚫 not applicable on mobile

| Web feature | Mobile status | Phase | Notes |
|---|---|---|---|
| **Auth** |
| Login | ✅ | shipped | |
| Signup with invite code | ✅ | shipped | |
| Forgot password | ✅ | 2f | Sends Supabase recovery email; reset link opens on web |
| **Foundation** |
| Multi-business switcher | ✅ | 1 | AsyncStorage-backed, sits above the index tab |
| Active business sync | ✅ | 1 | useActiveBusiness hook |
| Role-aware navigation | ✅ | 1 | Index tab branches: OwnerDashboard vs WorkerJobsList |
| Mirrored permissions | ✅ | 1 | mobile/src/lib/permissions.ts |
| **Dashboard** |
| Owner dashboard (KPIs, overdue strip, leads strip) | ✅ | 1 | |
| Owner dashboard (briefing widget) | ✅ | 1.5 | Inline supabase queries; snooze deferred to phase 2 |
| Owner dashboard (tasks widget) | ✅ | 1.5 | Top 6 open tasks, one-tap complete |
| Owner dashboard (outlook widget) | ✅ | 1.5 | Team / recurring / agents counts |
| Worker dashboard | ✅ | shipped | |
| Briefing widget | ❌ | 1 | Mobile version of `/assistant` |
| Header bell briefing | ❌ | 1 | Top-bar icon with unread count |
| New leads widget | ❌ | 2 | |
| Sales tab (hub menu) | ✅ | 2a | Owner-only, 4 cards: Leads/Customers/Quotes/Invoices |
| **Sales** |
| Leads list (search + status filters + tap-to-call/email) | ✅ | 2a | |
| Lead detail (status changer + quick contact) | ✅ | 2a | |
| Add lead (with custom source) | ✅ | 2c | |
| REST/MCP lead-create boundary hardening | 🚫 | Slice 0 source boundary | Server integration surfaces only: runtime validation, tenant result checks, minimal receipt and fail-closed MCP fallback. Native mobile lead creation is unchanged; canonical intake/event parity and device verification remain deferred. |
| Canonical inbound-enquiry source boundary | 🚫 | Slice 1a source boundary | Unwired server-only normalized envelope, RPC adapter and additive migration source. The migration is unapplied; no mobile writer, provider adapter, database runtime or device parity is claimed. |
| Convert lead → customer | ✅ | 2d | UserCheck button on lead detail; mints customer + marks lead won |
| Convert lead → quote | ✅ | 3a | Find/create customer + draft quote, mark lead 'quoted' |
| Convert lead → work-order | ❌ | 3 | Needs work-order create flow |
| Convert quote → invoice | ✅ | 2d | FileCheck button on quote detail; mints invoice number, copies line items |
| Quotes list + detail | ❌ | 2 | |
| New quote (with line items) | ✅ | 2f | LineItemsEditor + CustomerPicker; mints number from prefix counter |
| Send quote email/SMS | ❌ | 2 | |
| Duplicate quote | ❌ | 2 | |
| Convert quote → invoice (matrix anchor) | ✅ | 2d | See above |
| Invoices list + detail | ❌ | 2 | |
| New invoice | ✅ | 2f | LineItemsEditor + CustomerPicker; due defaults to issue + 14d |
| Send invoice email/SMS | ❌ | 2 | |
| Record payment | ❌ | 2 | |
| Deposit / progress invoice | ✅ | 3b | "Bill deposit" action mints a child invoice (25/30/50%); use 50% twice or 100% for final balance |
| Send remainder | 🟡 | 3b | Implicit via Bill deposit 100% on the remaining; dedicated UI deferred |
| Duplicate invoice | ❌ | 2 | |
| Reset to draft | ❌ | 2 | |
| Smart Fill (paste → form) | ✅ | 3a | Modal on /quotes/new + /invoices/new; hits /api/ai smart_fill_document |
| **Service** |
| Work orders list | ✅ | 3d | Owner /work-orders/index; status filter pills; worker /jobs unchanged |
| Work order detail (full portfolio) | ✅ | 3d | /work-orders/[id]: workers picker (multi-select), financials with link-out, share toggle, "create invoice" affordance |
| Site reports list | ✅ | 3 | |
| Site report detail (sections, photos, PDF, share) | ✅ | 3 | |
| New site report (AI generated) | ✅ | 3g | /reports/new — photos + notes → /api/ai generate_report → structured sections + meta + captions saved |
| Recurring jobs (list + activate toggle) | ✅ | 3 | |
| **Contacts** |
| Customers list (search + tap-to-call/email) | ✅ | 2a | |
| Customer detail (counts, contact actions, address) | ✅ | 2a | |
| Add customer (with per-country addresses) | ✅ | 3b | AddressFields component mirrors web; AU/US/UK templates with state pickers |
| Customer hub link button | ✅ | 2d | Native share sheet — mints/reuses 90-day portal token |
| Customer properties (sites) | ✅ | 2g | Read-only list on customer detail; add coming with portfolio editor |
| **Catalog** |
| Products list + add/edit | ✅ | 3c | /products list + add modal; "Pick from products" affordance in LineItemsEditor inserts a line item |
| **Workforce** |
| Team profiles list | ❌ | 4 | |
| Add team member (sends invite) | ✅ | 2g | Modal in /settings/team |
| Agents on/off | ✅ | 4 | List + toggle per agent |
| **Insights** |
| Analytics page (KPIs, range pills) | ✅ | 4 | Charts via victory-native — phase 4+ |
| **Workspace** |
| Tasks (kanban) | 🟡 | shipped (basic) | Polish: drag-drop on mobile, link to job |
| Messages (SMS inbox) | ✅ | 3f | /messages — conversations list with unread badges; tap row to open native SMS |
| Assistant page | ✅ | 2g | Full briefing inbox with deep-links + pull-to-refresh |
| AI agent chat | ✅ | 3e | /agent text chat hits new /api/mobile/agent (bearer auth, 9-tool surface) |
| AI agent native voice | ✅ | 3f | Mic button records via expo-audio, posts to /api/ai/transcribe (bearer-auth fallback added), result fills the input field |
| **Settings** |
| Business profile | ✅ | 2d | Name, contact, ABN, currency, address — owner/admin only |
| Bank details | ✅ | 3a | /settings/bank — name, account name/number, BSB/sort, IBAN |
| Stripe card payments | 🟡 | 3f | Web: Settings → Payment connects Stripe (Standard, account_links), "Pay with card" on portal invoice + in invoice emails, payment receipt email, quote-accept deposit. Mobile: deep-link `/settings/payments` to web for now; native onboarding requires WebView around accountLinks URL — follow-up. |
| Pay link in invoice emails | 🟡 | 3f | Server-side — emails sent from mobile auto-include the card-pay button when Stripe is enabled |
| Quote deposit by card | 🚫 | — | Customer-facing portal flow (accept quote → pay deposit); not the tradie's app |
| Card on file / autopay | 🟡 | 3f | Customer saves a card (portal, SetupIntent) → invoices auto-charge off-session on send; "Charge saved card" on invoice detail (web). Mobile: surfaces autopay status; charge action could mirror later |
| Team management | ✅ | 2g | List + add (email/role) + change role + remove; pending → active on first login |
| API keys | 🟡 | 3f | /settings/advanced surfaces it with web deep-link (mint/revoke needs server endpoint) |
| Webhooks | 🟡 | 3f | Same — /settings/advanced deep-links to web |
| Email config | 🟡 | 3f | Same — IMAP creds belong on web |
| Email templates (per-business) | 🟡 | 3f | Web editor at /settings/email-templates; templates apply automatically to mobile-triggered sends (server-side) |
| Appearance / personalisation | ✅ | 3f | /settings/appearance — accent colour + bg pattern picker |
| **Cross-cutting** |
| Smart Organise (cleanup) | 🟡 | 3f | /settings/advanced deep-links to web (cross-entity dedupe lives there) |
| Share links (WhatsApp/SMS/Email) | ❌ | 2 | Native share sheet |
| Schedule send (later) | ❌ | 2 | |
| Email delivery tracking | 🚫 | — | View-only on web is enough |
| Customer portal | 🚫 | — | Customer-facing, not the tradie's app |
| Online booking — admin config | ✅ | 7 | `mobile/app/settings/booking.tsx` — enable, slug + shareable link, rules, required-field/auto-create toggles, services, resources + working hours, upcoming bookings with status actions. Owner/admin only. Customer booking surface is web/widget (`/book/{slug}`). |
| **Mobile-native bonuses** |
| Push notifications | 🟡 | 3f | Local 9am morning briefing notification scheduled from dashboard. Server-push triggers (real-time new-lead pings) need EAS credentials + server cron — follow-up. |
| Offline-first (jobs / photos) | ❌ | 5 | Power feature |
| Camera direct-capture for invoices | ✅ | 3d | Camera/library buttons in Smart Fill modal — runs describe_images then smart_fill_document |

---

## Phased rollout

Each phase is independently shippable — owner gets value at every step.

### Phase 1 — Foundation (~1 week)
**Goal:** Owner can log in on mobile and see their business with proper navigation.

- Multi-business switcher (top-left, mirrors web)
- Role-aware tab bar (worker tabs vs owner tabs)
- Owner dashboard skeleton: KPI strip, briefing widget, today's schedule
- Briefing list page (`/assistant` equivalent)
- Header bell with unread count
- Settings → Business basics (name, contact, currency)
- Forgot-password deep link
- **Mirror docs**: copy `lib/permissions.ts` and `types/database.ts` into `mobile/lib`

### Phase 2 — Sales (~1.5 weeks)
**Goal:** Owner can run sales end-to-end from their phone.

- Leads: list, detail, add with custom source, convert
- Quotes: list, detail, new, line items, send email/SMS, duplicate, convert
- Invoices: list, detail, new, line items, send email/SMS, record payment, duplicate, reset to draft
- Customers: list, detail, add, properties
- Share-link dialog (native share sheet — WhatsApp / SMS / mail)
- New-leads dashboard widget
- Schedule send

### Phase 3 — Service (~1 week)
**Goal:** Field-ops parity.

- Work order detail: workers picker, financials, share link
- Site reports: list, new (AI), detail, PDF download
- Recurring jobs
- Deposit / progress invoice
- Send remainder
- Smart Fill in invoice/quote
- Camera direct-capture flow

### Phase 4 — Insights + AI (~1 week)
**Goal:** Mobile becomes a real-time intel tool.

- Analytics page
- AI agent chat (with native voice)
- Messages (SMS inbox)
- Team management
- Agents on/off
- Push notifications

### Phase 5 — Admin polish (~3-5 days)
- Bank settings
- API keys / webhooks (power-user)
- Email config
- Appearance settings
- Smart Organise across entities
- Offline-first job + photo cache

---

## Going-forward policy

**Every PR that adds or modifies a web feature must:**
1. Update the matrix in this doc — flip status / add row.
2. Open a paired mobile PR or document why it's deferred (with the phase it lands in).
3. Mirror any new shared types or permission helpers from `src/types/database.ts` and `src/lib/permissions.ts` into `mobile/lib`.

**The QA checklist (`docs/QA_CHECKLIST.md`) gets matching mobile checkboxes** as features roll out.

---

## Recommended start

Phase 1, this week. I can ship the multi-business switcher + role-aware tabs + owner dashboard skeleton + mirrored permissions in the first PR — that's enough scaffolding to make every subsequent feature plug-in trivially.

Sign-off needed before I start so we can scope each phase before committing.

## Shared tenant-policy correction — 25 September 2026

The additive migration `20260925010000_qualify_business_policy_scope.sql` corrects outer-row tenant references for customers, leads, quotes and invoices. It changes the shared database enforcement used by both web and mobile; there is no new screen, MCP capability or TypeScript permission/type contract to mirror. Existing assigned-worker customer policies remain untouched.

This is local source work only. The clean 151-migration replay and all 320 SQL read/write/tenant-change checks passed. Raw SQL role tests do not establish mobile session/JWT or assigned-job journey parity. Mobile device verification and production application remain pending alongside the matching QA checklist section 29.

## API-key wildcard parity — 25 September 2026

The local `src/lib/api-auth.ts` correction makes REST API-key scope checks recognize the existing `admin` wildcard, matching MCP for concrete scopes. This is not a change to staff roles or mobile bearer/JWT authentication. No native capability, screen or shared mobile type is added, so no paired mobile implementation is required for this correction; no application PR or deployment has been created. Native/device verification remains pending rather than inferred from the 134 unit tests and imported-handler checkpoint. See QA checklist section 30.

## Dormant credential-bound inbound adapters — 25 September 2026

Slice 2a adds a service/API-key-only REST write route and matching MCP tool, not a staff/mobile intake screen. The optional MCP key identity comes only from server authentication; keyless cookie/assistant contexts cannot invoke this capability. Staff roles, mobile JWT authentication and existing manual lead creation are unchanged.

`InboundApiKeySourceBinding` is a server-owned database type: row-level security and explicit grants exclude mobile/authenticated access, no binding is seeded, and there is no activation writer. Native clients must not expose this configuration table or invent a source connection. No paired mobile implementation or app PR is appropriate for this default-disabled server integration. Future review queue/read/resolution UI requires its own web/MCP/mobile parity plan and device checks; none is delivered by Slice 2a. See QA checklist section 31 for verification and activation holds.

## Read-only inbound review queue — 2 October 2026

Slice 2b.1 includes paired native source under `mobile/app/inbound-reviews/`, an owner/admin-only lead-screen entry, and a mobile read adapter using the same pure DTO/cursor validation as web and MCP. The native session calls the authenticated SQL read wrapper; MCP uses a separately revalidated current API key with `inbound_reviews:read` and current owner/admin authority. The scope is server API-key configuration, not a new mobile role. Cookie assistant invocation of these key-only tools is intentionally unavailable.

Both clients expose open-only, paginated summaries and original bounded evidence, with no resolution actions. Native state is bound to user/business/review identity, cleared on logout/blur/background, and stale responses are discarded. No enquiry data is added to persistent/offline storage. Metro watches only the shared lifecycle source folder while retaining mobile dependency priority. Actual runtime/device parity is pending: matching source and static contract tests do not establish iOS/Android behavior, Metro bundling, authorization races or deployment readiness. See QA checklist section 32; resolution remains a separate gated slice.

### Incomplete-identity resolution source slice — 25 October 2026

Web owner/admin actions and API-key MCP now have a narrowly typed incomplete-identity resolution command. The web detail keeps original event evidence and corrected identity separate and links the resulting Lead; conflicts remain read-only. Native remains read-only and has no resolution control or writer; its copy now says that this mobile screen is read-only and directs an authorised operator to the web app, rather than implying resolution is unavailable everywhere. The resolved web state uses theme-aware success and foreground tokens; dark-theme and 320 px browser evidence passed. Local SQL/concurrency and the owner web journey passed, but no physical-device/native resolution, admin-browser, conflict visual, provider or deployment parity is claimed.

### Web phone-width detail correction — 11 October 2026

| Change | Web | Paired native disposition |
|---|---|---|
| Original-evidence grid containment | Local `grid-cols-1` / `min-w-0` correction; focused static-fixture browser retest pending | No corresponding native CSS grid exists and no shared types, permissions or read capability changed. No native implementation patch or app PR is required for these two web classes. Existing native device acceptance remains pending in the read-only review phase. |

The original bounded content and privacy markers are retained. Phone-width web evidence must not be presented as iOS/Android device proof. See the dated checks under QA checklist section 32.

## Converted prospect invariants — 24 October 2026

The local web prospect detail now treats either `status = converted` or a stored Lead link as converted, disables manual status regression, keeps contact fields editable, and retains the Lead navigation. Server actions and MCP updates share the same status policy. The additive database trigger protects direct and bulk writes: a converted prospect requires a same-business Lead, and an established conversion cannot be regressed, relinked or unlinked.

The trigger is shared protection for web, MCP and native database writers; no native screen was changed. Native UX/device parity remains pending, including how a converted status is displayed and how a rejected stale status edit is surfaced. Deleting a Lead that is still linked to a prospect is now rejected by the invariant rather than silently clearing the link; deletion UX is a separate follow-up.

## Lead and prospect edit email validation — 24 October 2026

Web lead/prospect edit forms and their server, MCP and v1-agent edit boundaries now share one optional-email rule: trim and lowercase a valid nonblank address, allow blank clearing for phone-only contacts, and reject malformed nonblank values before any write. No native lead/prospect contact editor exists in the current mobile source, so there is no paired native edit screen to change. Native lead creation, imported/provider intake and device behavior are separate validation surfaces and are not certified by this edit-only correction.

The same edit boundaries now share a conservative optional-phone rule. It removes only spaces, parentheses and hyphens, preserves a local number as local and retains an explicit international `+`; it never invents a country. Blank remains valid for email-only contacts. Native creation/device behavior and regional number semantics remain outside this edit-only correction.

## Local Prospect/Lead contact-boundary note — 24 October 2026

- Web/server, REST and MCP create/import boundaries now share the optional email/phone syntax rules used by edits.
- Canonical inbound enquiries deliberately keep incomplete/invalid identity as owner/admin review evidence; that behavior was not changed.
- Linked converted-Prospect Lead deletion now has a clear server/MCP refusal in addition to the existing database trigger.
- Native UI files were not changed and no real-device pass was available. Native direct database writes remain governed by the existing database trigger; creation/import UX parity requires a later device review.
- Responsive web Lead detail now collapses contact facts to one column below `sm` and retains an inline accessible Edit-contact error. This is mobile-browser behavior only; it is not an iOS/Android native change or device certification.
- Responsive web Task editing now stacks the two three-control metadata rows below `sm`, avoiding sideways dialog scrolling while retaining the desktop grid. Native Task UI is unchanged.
- Responsive viewport evidence passed at 320px and 390px: no body overflow, the full date control was accessible, required-field denial stayed visible, follow-up completion/reopen preserved its scheduling fields, and a fresh Tasks reload had no new DnD hydration error. Lead contact facts and inline edit validation also passed. These are browser viewport checks, not physical Safari/Android touch-keyboard or native-app evidence.

## Audit-backed deletion guards — 25 October 2026

Web Lead and Prospect controls now explain and disable deletion when canonical inbound or conversion audit must be retained. Server actions and MCP share the same tenant-scoped preflight helpers, while existing database foreign keys remain the final boundary. Native UI was not changed: direct database writers remain subject to those existing constraints, but native error presentation and physical-device behavior are not certified by the local source/unit evidence. The Leads-page **Inbound reviews** label correction is web navigation only; native continues to identify its own review screen as read-only.

## Durable canonical Lead webhooks — Slice 1 local source, 25 October 2026

This is server integration infrastructure for three canonical inbound/review-correction lifecycle events. The web Settings screen gains redacted owner/admin status and retry controls, with matching owner/admin MCP tools. Native has no webhook destination-management screen and no new writer, shared mobile type or offline payload cache; no paired native implementation is appropriate for this slice.

On 26 October 2026 the additive schema was applied once to the named local database after a fresh disposable-clone replay. The owner browser baseline then passed Webhooks rendering, empty-state Refresh and invalid-URL rejection. A pre-write sequence-fingerprint mismatch stopped the synthetic retry/tombstone fixture before any row was created. The worker remains feature-disabled and unscheduled, no real endpoint was contacted, and native/mobile UI and shared types remain unchanged. Mobile/device, hosted runtime, broader Lead-path cutover and release parity remain HOLD. See QA checklist section 37.

## Accepted quote to work order — 26 October 2026

The web quote detail now exposes one role-gated, idempotent accepted-quote handoff and a link to the resulting work order. Web actions and MCP share the same database command. It creates an unscheduled, unassigned draft with customer, optional Lead, property address and bounded non-financial quote-item scope; the quote remains the commercial source of truth.

No native screen or shared mobile writer was added. The database command protects any authenticated/service caller, but native navigation, error presentation, scheduling and physical-device behavior remain unverified. Local browser evidence covers only the already accepted Jack Harris demo quote through linked work order and schedule; it is not native parity or a full prospect-to-payment certification. See QA checklist section 38.

## Calendar labels and prepared job readiness — 19 November 2026

The web Schedule date-label correction is source-only and changes no shared database type, permission or native screen. Native calendar/date parsing was not inspected or changed, so iOS/Android date-boundary and device behavior remain unverified rather than inferred from the four-zone web utility tests.

The job-readiness SQL command and TypeScript adapter are prepared but unapplied and unwired. No web or native writer calls them. Existing assignment writers—including web Schedule/portfolio and MCP—remain on their prior non-atomic paths, so this checkpoint does not claim staff-assignment parity or safety. A later reviewed database apply and writer cutover must include an explicit native disposition, database tests and device/runtime evidence.

## Dashboard visual redesign — 26 November 2026

Refactoring UI applied to the owner/admin dashboard composition: schedule and existing task widget first, consolidated business metrics, readable recent-invoice list and client amount bars. Responsive browser fixture checks at observed CSS widths 433px and 355px found no horizontal overflow; large KPI values now stack below `sm`. Light and Midnight screenshots use synthetic data and inert action aliases. This is web layout evidence, not physical-phone, native-app, authenticated runtime or database certification. Worker dashboard, shared types and backend are unchanged.

## Web page and form redesign — 26 November 2026

Shared web page headers, navigation surfaces, list rows, form controls and document editors follow the dashboard's hierarchy. Dedicated layouts cover lead capture and onboarding builders, public and embedded forms, account access, booking, work order creation and the customer portal. Quote and invoice line items use labeled stacked controls when the editor is narrow. This visual pass introduces no shared data or permission types. The responsive web evidence uses representative synthetic fixtures. Physical-device and native parity are pending verification.
