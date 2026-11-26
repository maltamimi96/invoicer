# Kirei QA Checklist

## Next contact validation finding — local 2026-10-24

- [x] Prospect phone editing accepted `not-a-phone`; the shared edit-path validation in section 35 now rejects it visibly while retaining realistic local and explicit international formats.
- [x] Restored Sophie's original demo phone `+61455502000`; local SQL confirmed original email, phone and converted status. No outreach, payments or hosted services used. Further exploration paused at this confirmed failure.

## Local development responsiveness — 24 October 2026

- [x] One explicitly Webpack-backed local session showed a roughly 2.7-minute first compile for `/prospects/[id]`; already-warm reachability checks returned in roughly 30–50 ms.
- [x] `dev:check:local` now verifies only the exact loopback reachability marker and explicitly does not claim protected routes were authenticated, requested or compiled.
- [x] The local launcher warns when the explicit Webpack fallback is selected; the shared test server was not restarted or switched while browser verification was underway.
- [x] During a later Lead cold compile, the fail-closed guard became temporarily unavailable and recovered after a healthy marker response and Retry.
- [ ] A code-level root cause and authenticated cold-route compile improvement remain unproven; no production responsiveness claim is made.

## Continued Prospect filtering — local 24 October 2026

- [x] Searching `Sophie` returned the expected prospect.
- [x] Combining `New` with `Sophie` returned no rows; `Converted` returned Jack and Sophie; clearing filters restored all six local demo prospects.

## Remaining Prospect/Lead contact boundaries — local 24 October 2026

- [x] Manual Lead create and Prospect create/import normalize optional email and phone before session/database access; malformed supplied values reject before writes.
- [x] Legacy REST/MCP Lead creation and MCP Prospect create/import use the same contact rules; blank contact fields remain optional.
- [x] Canonical inbound enquiry behavior is unchanged: malformed or missing identity is retained as `invalid`/`incomplete` review evidence rather than rejected at the adapter.
- [x] Cookie and MCP Lead deletion share a pre-delete converted-Prospect check with a clear refusal; the existing database trigger remains the direct-write boundary.
- [x] Linked converted-Prospect Leads expose a disabled detail delete control with the preservation reason; list actions refuse before opening the destructive confirmation.
- [x] Focused source/mock suite: 7 files / 72 tests; no-emit nonincremental TypeScript and scoped diff checks pass.
- [x] Rollback-only local SQL: intake regression 44/44 passes; inbound-review visibility allows owner/admin and denies editor/viewer/worker/outsider. Existing conversion/follow-up invariant suites pass.
- [x] Rollback-only API-key/source binding SQL: default-disabled binding denied; enabled binding created once and replayed the same Lead; revoked, expired, read-only-key and disabled-source cases denied without extra Lead/event rows.
- [x] Managing Director browser: malformed Prospect/Lead create showed persistent inline errors and wrote zero rows; mixed Prospect import showed its validation error and wrote none of the batch.
- [x] Rollback SQL directly attempted to delete a linked Lead and confirmed the database refused it; browser verification showed Sophie’s disabled Delete control and persistent conversion-history explanation while the Lead remained intact.
- [ ] No native-device verification is claimed.

This is local validation/invariant work only. The binding check proves the local SQL wrapper contract, not provider delivery, HTTP activation or concurrent delivery. It did not send messages, call providers, process payments, change production, or deploy.

### Mobile-web Lead detail correction

- [x] Contact facts use one column below `sm`, two from `sm`, and retain four columns at `lg`, preventing narrow phone/email fragmentation without changing desktop layout.
- [x] Edit contact retains a persistent accessible inline error after malformed email/phone submission; the existing toast remains supplementary.
- [x] Browser at 390×844 and 320px: no page overflow; phone fact remained one readable line at 320px; malformed Edit contact stayed as an inline error and did not save.

### Mobile-web follow-up editor correction

- [x] Priority/Assignee/Due and Work order/Customer/Contact stack to one column below `sm`, retain three columns at `sm`, and allow each control cell to shrink.
- [x] Required Lead follow-up due-date/assignee validation and desktop field order are unchanged.
- [x] Task board `DndContext` uses a React-stable ID so server/client accessibility descriptions hydrate consistently.
- [x] Browser at 320px: controls and date picker fit without horizontal page overflow; Jack completion/reopen passed and was restored to To do.
- [x] Fresh full Tasks reload produced no new console error after the stable DnD ID; the only matching log entries were two timestamped pre-fix records.
- [x] At both 320px and 390px the full date picker remained visible and body scroll width equalled the viewport. Missing date/staff stayed inline-denied; Jack completion → Done → reopen → To do preserved due date and assignee.
- [x] At 390px, converted Prospect history navigated to the correct linked Lead.
- [ ] Physical-phone Safari/Android touch, keyboard and native-app behavior were not tested or inferred from responsive browser viewports.

### Mobile-web create, import and inbound-review pass

- [x] At 320×740, malformed Lead phone creation retained its inline error, wrote zero `LOCAL Mobile Reject` rows, and the dialog contained horizontal content (`clientWidth = scrollWidth = 271`) while remaining vertically scrollable.
- [x] At 320px, a mixed Prospect paste import (`mobile-import@test.invalid` plus `bad@`) retained its inline error and wrote zero rows for either item; dialog content remained horizontally contained (`clientWidth = scrollWidth = 286`).
- [x] The read-only inbound-review empty state rendered at 320px with no page overflow (`body clientWidth = scrollWidth = 320`).
- [ ] Populated inbound-review rows were not checked in this pass. Review resolution and promotion remain unavailable and are not certified functionality.
- [ ] Evidence is local responsive-web only. LAN access stayed disabled; no physical device, live system, payment or outbound action was used.

## Prospect conversion timeline — local 2026-10-23

- [x] Shared reader merges `prospect_activities` with business/prospect-scoped `prospect_promoted` lifecycle evidence; notes and email activity remain present.
- [x] Conversion items use stable `lifecycle:` IDs, original `occurred_at`, “Converted to lead” summary and resulting Lead link; repeated source rows are deduplicated.
- [x] Mixed-offset timestamps sort by instant, not string representation.
- [x] A failure from either activity store produces a visible unavailable state rather than “No activity yet.”
- [x] MCP `list_prospect_activities` uses the same reader under `prospects:read`, then resolves the API-key actor's current business role before the service-role read; worker/missing/inactive actors fail closed.
- [x] Isolated activity suite: 1 file / 6 tests pass. TypeScript passes.
- [x] Local browser: Sophie's fresh conversion appears with the prior note preserved and links to the correct Lead; Contacted persists after reload. Jack's historic event appears exactly once, uses the correct Sydney-local display date for its stored instant, and links to the correct Lead.
- [ ] Native Prospect activity parity remains Phase 2. No schema, backfill, provider call, payment, hosted access or deployment was performed.

## Lead calendar follow-up visibility — local 2026-10-23

- [x] Source wiring retains lead-arrival events and adds linked tasks by their date-only `due_date`, with distinct completed styling, title, Lead, status, assignee, and task/Lead links.
- [x] Task loading uses the existing session/RLS-scoped `listTasks`; failure produces a visible warning while arrival dates remain available.
- [x] Linked task create, edit, completion, move and delete paths invalidate `/leads` and affected Lead detail pages.
- [x] Focused follow-up suite: 4 files / 22 tests pass, including date-only grouping, filtered Lead visibility and completed labeling. TypeScript passes.
- [x] Local browser: October 23 showed Jack's completed follow-up with title, Completed state, Owner, and working task/Lead links; reopening changed it to todo after refresh. Search filtering hid/restored it correctly, and September retained all ten arrival events behind the existing collapsed count.
- [ ] Native calendar parity and device tests remain Phase 2. No reminders, sends, payments, hosted data or deployment were exercised.
- [ ] Prospect conversion activity remains a separate follow-up: Prospects was enabled for the local demo business and the fictional converted prospect links to the correct Lead, but its Activity panel still says “No activity yet.”

## Follow-up completion controls — local 2026-10-23

- [x] Lead detail Mark complete updates the fictional Jack task to done; local SQL confirms completed_at is set and due date / lead link remain intact.
- [x] Reopen returns the lead panel to todo with Mark complete available again.
- [x] Task editor Mark complete moves the card to Done and exposes Reopen. Demo task left done after this second completion test.
- [x] Local SQL verifies reopening clears completed_at without changing the due date.
- [x] Focused suite: 19 tests pass, including completion/reopen action tests, denied/missing row failure, authentication and input validation. TypeScript passes.
- [x] Web Lead code review PASS; existing MCP status tool covers done/todo. No hosted database, migration, deployment, messages or payments.
- [ ] Native completion controls and device tests remain Phase 2.
- [x] The prior source gap is closed: Lead calendar now includes due-date follow-ups as well as lead arrivals. Browser confirmation is tracked in the section above.
- [ ] Prospect walkthrough blocked in current demo configuration: /prospects redirects to /dashboard; dashboard layout gates disabled plugins and Prospects defaults off. No plugin configuration changed during this pass.

## Scheduled Lead follow-ups — local 2026-10-22

- [x] Local database backup created and archive directory verified before additive migration; no remote connection or reset.
- [x] Lead detail → Schedule follow-up preselects the correct Lead.
- [x] Saving without due date/assignee displays an inline error without saving.
- [x] Created fictional Jack task due 2026-10-23, assigned Owner; local SQL confirms persisted lead/date/assignment and todo status.
- [x] Task appears on board and Lead detail; reopened from Lead, edited description and saved successfully.
- [x] Focused follow-up schema/MCP tests: 14 pass; TypeScript check passes.
- [x] Local rollback integrity tests reject missing fields, wrong-business Lead and outsider assignee; valid owner accepted. Fixtures rolled back.
- [x] Isolation migration reviewed PASS and applied locally; post-apply transaction/rollback test passes worker denial, viewer read-only, editor/admin access and unlink protection. Ordinary unlinked task policies unchanged.
- [ ] Native UI parity/device tests: pending, Phase 2.
- [ ] Reminder delivery: deliberately not implemented or tested. These are internal due-dated tasks, not automatic communications.

The previous missing Lead relation blocker is resolved by this slice. Payments and live systems remain out of scope.

## Local lead stage and follow-up pass — 2026-10-22

- [x] Ten lifecycle stages represented in shared stage vocabulary; Jack visible under Awaiting payment, Qualified demo lead also restored to board.
- [x] Manual Won entry/exit blocked in menus, drawer, detail and drag handling; existing server enforcement unchanged. Drawer updates only after success.
- [x] Customer promotion replaced with payment-rule explanation; linked quote action opens quote instead of claiming it remains drafted.
- [x] Two stage regression tests and TypeScript check pass; Web Lead PASS.
- [x] Fictional follow-up note saved in Jack's drawer and persisted when reopened.
- [ ] Scheduled lead follow-up: blocked by missing lead relation in Tasks. Task editor has assignee/due date and job/customer/contact links, but no lead selector; customer list contains paid clients only. Lead calendar groups creation date, not follow-up date. No reminder delivery tested.
- [ ] Native stage UI parity and device checks remain Phase 2 follow-up. Shared mobile LeadStatus mirror updated.

No payments, outbound messages, remote database access or deployments in this pass.

## Local quote walkthrough — 2026-10-22

- [x] Draft save preserves immutable account/invoice identity (three isolated tests, local UI save).
- [x] Web draft conversion disabled with acceptance guidance; list/detail share policy (five isolated policy tests; detail browser checked).
- [x] Secure acceptance through manually shared quote link: explicit Generate acceptance link, sent quote required; fictional local quote accepted in browser (2026-10-22).
- [x] Shared-link policy tests: role, business/customer-scoped lookup, eligibility, expiry cap, hash-only issuance and issuance failure. 23 focused tests overall.
- [ ] Accepted quote to invoice, local recorded payment, paid-customer projection: deferred by owner; not exercised.
- [ ] Native quote conversion UX parity: pending; no production release claimed.

All walkthrough data is fictional and local. No external sends, live payments or production database changes.

## Accepted quote to work order — 2026-10-26

- [x] Source boundary confirmed on fictional Jack quote `8784ce1f-3790-4df3-b517-6768d3609603`: accepted, total 1100, same-business matching customer/Lead, Lead `awaiting_payment`, no linked work order, and no mutation during baseline inspection.
- [x] Web source uses one business-derived server action. The quote page exposes Create only to owner/admin/editor; an existing linked job remains openable to read-only staff who can view it.
- [x] MCP parity requires both `quotes:write` and `work_orders:write` and returns only the command receipt.
- [x] Focused isolated source suite: `vitest.prospect-to-job.config.ts`, 3 files / 14 tests PASS with `envDir: false`, no setup files and an empty environment.
- [ ] Additive RPC migration, database role/tenant/concurrency cases and AppSec review must pass before Root applies it to the local database.
- [ ] Local browser: Create once, repeat/reload opens the same job, original quote/customer/Lead links remain, then schedule 28 October 2026 09:00–10:00 without assignment or send.
- [ ] Payments/invoice/Won state, external delivery, production, native UI/device parity and every quote origin remain out of scope.

A full functional test pass for the app. Use this as the canonical source — copy/paste into a GitHub issue at the start of each QA cycle so you get tickable checkboxes.

How to test efficiently:
1. Auth + dashboards (sections 1-3) — confirms basic plumbing.
2. Daily-driver flows (6-9) — quotes, invoices, work orders, reports.
3. Settings (18) — make sure your data is right.
4. Customer portal (19).
5. Recent additions (20-22) — AI, delivery, scheduled sends.
6. Polish + cross-cutting (23-26).

Failing items: paste the section number + failing item into a comment on the QA issue.

---

## 1. Auth & onboarding

- [ ] Visit `/auth/login` — see Kirei branding (logo block + testimonial)
- [ ] Sign in with existing account → lands on `/dashboard`
- [ ] Sign out → redirected to `/auth/login`
- [ ] Sign up new account from `/auth/register` → guided to create a business
- [ ] Visit `/auth/register?email=x@y.com&biz=...` (invite link path) → email pre-filled, redeems invite on signup
- [ ] Forgotten password flow works end-to-end

## 2. Dashboard (owner)

- [ ] Greeting matches time of day (morning/afternoon/evening)
- [ ] Header has only **New invoice** button (no View Reports)
- [ ] Overdue strip shows when there are overdue invoices, hidden when none
- [ ] KPI cards: Revenue, Outstanding, Overdue, Paid this month — all use correct currency
- [ ] **Briefing widget** sits at the top of the left column (above Revenue chart)
- [ ] Revenue chart shows last 6 months
- [ ] Recent invoices table — clicking a row navigates to that invoice
- [ ] Quick actions tile on the right
- [ ] **Your todos** widget under Quick actions — open tasks with one-click complete
- [ ] **New leads widget** — most recent unconverted leads (status=new or contacted), shows source + suburb + age
- [ ] **Operations widget** — Team / Recurring jobs / Agents running, each clickable
- [ ] Today's jobs list shows scheduled jobs

## 3. Dashboard (worker view)

- [ ] Login as a worker → sidebar only shows: Dashboard, Work Orders, Schedule, Help
- [ ] Worker dashboard matches the rest of the app's design (same fonts, teal accents)
- [ ] KPI strip shows: Today, On site now, Upcoming, Done this week
- [ ] "Jobs in progress" amber strip appears when applicable
- [ ] Today's jobs + Upcoming sit side-by-side
- [ ] Worker cannot navigate to `/customers`, `/leads`, `/quotes`, `/invoices`, `/team` — gets redirected

## 4. Customers

### Address fields (per-country format)
- [ ] When the active business is set to **Australia**, address forms show: Street address, **Suburb**, **State (dropdown: ACT/NSW/NT/QLD/SA/TAS/VIC/WA)**, Postcode, Country — in that order
- [ ] Address autocomplete (street line) populates suburb / state / postcode / country on selection
- [ ] Other countries (US/UK) show appropriate labels (City, ZIP / County, Postcode)
- [ ] Settings → Business → Address uses the same per-country layout
- [ ] Customer detail → Add property → autocomplete works (was broken before)
- [ ] Edit customer → Address card uses per-country layout + autocomplete

### General customer flows
- [ ] List shows customers with stats columns (invoice count, billed, outstanding)
- [ ] Search filters live
- [ ] Multi-select checkboxes → bulk archive works
- [ ] Click a customer → detail page loads
- [ ] Add customer form works
- [ ] Smart Organise button finds duplicates / suggests cleanups
- [ ] Smart Organise apply works → undo works
- [ ] Customer detail shows their invoices, quotes, jobs
- [ ] **Customer hub link** button on detail page (next to Edit)
  - [ ] Opens dialog with the link already loaded — no "click to generate"
  - [ ] Reuses any active 90-day token (same link as last time)
  - [ ] Copy / Open / WhatsApp / SMS / Email shortcuts present
  - [ ] WhatsApp + SMS only show when customer has a phone on file
  - [ ] **Rotate** button revokes the old token and mints a fresh one

## 5. Leads

- [ ] List view with status colour-tinted cards
- [ ] Add lead manually
- [ ] **Source field accepts custom values** (e.g. "HiPages", "ServiceSeeking", "word-of-mouth", or anything else)
- [ ] Source dropdown shows: built-in presets + any sources used on this business's past leads + free-text input
- [ ] Convert lead → customer
- [ ] Convert lead → quote
- [ ] Convert lead → work order
- [ ] Lead status changes (new → contacted → quoted → won/lost)
- [ ] Smart Organise on leads
- [ ] **Source badge** on the lead card renders friendly label (e.g. "HiPages" not "hipages")

## 6. Quotes

- [ ] List view, filter by status
- [ ] New quote — pick customer, add line items from catalog or manually
- [ ] Smart Fill with paste → respects already-selected customer (doesn't create duplicate)
- [ ] Discount applied correctly (% and fixed)
- [ ] Tax calculation correct
- [ ] Save → quote opens in detail view
- [ ] PDF download — logo + business contact + licence number visible on every page
- [ ] Send email with attached PDF
- [ ] Send SMS with portal link
- [ ] Schedule for later toggle in send modal → datetime picker → schedule succeeds
- [ ] Scheduled-sends card appears with cancel button → cancel works
- [ ] Delivery status card shows sent → delivered → opened (after Resend webhook config)
- [ ] Share link button → opens dialog with doc + hub URLs + WhatsApp/SMS/email shortcuts → links open correctly
- [ ] Duplicate menu item creates a copy (status: draft, "(copy)" appended)
- [ ] Reset to draft in status menu works
- [ ] Mark as expired option present
- [ ] Convert quote → invoice (preserves line items + customer)
- [ ] Customer name shows large + prominent on PDF + portal
- [ ] Currency reflects business setting

## 7. Invoices

- [ ] List view, filter by status (draft/sent/paid/overdue/cancelled)
- [ ] New invoice — same flow as quote
- [ ] Smart Fill respects pre-selected customer
- [ ] PDF download — logo + contact + licence visible
- [ ] Send email — attaches PDF, includes portal link
- [ ] Send SMS — sends portal link
- [ ] Schedule for later works for both email + SMS
- [ ] Scheduled-sends card + cancel button visible
- [ ] Delivery status updates from Sent → Delivered → Opened
- [ ] Share link dialog
- [ ] Duplicate in dropdown
- [ ] Reset to draft in status dropdown
- [ ] Mark paid / sent / cancelled dropdown options
- [ ] Record payment — partial payments update status to "partial", full payment marks "paid"
- [ ] Payment history sidebar shows recorded payments
- [ ] Send deposit opens progress invoice modal
  - [ ] 30% preset works
  - [ ] Custom amount works
  - [ ] Remainder preset works
  - [ ] Resulting deposit invoice keeps original line items + appends "Balance due on completion" line
  - [ ] Total = deposit amount, no NaN
- [ ] Send remainder button appears on parent once children exist
- [ ] When deposit child is paid → parent shows "Deposits received" line + adjusted balance due
- [ ] Parent auto-flips to paid when collected ≥ total
- [ ] Currency consistent across portal, PDF, email
- [ ] Workers cannot delete invoices

## 8. Work orders / Jobs

- [ ] List view, status tabs filter correctly
- [ ] New work order — pick customer/site/contact, schedule, assign workers
- [ ] Work order detail loads — Job Portfolio view with sticky TOC
- [ ] Status pipeline pills update on status change
- [ ] Workers card on header — clicking opens AssignWorkersDialog
  - [ ] Multi-select to add workers
  - [ ] Save → workers update on the page
  - [ ] Timeline logs the assignment change
- [ ] Only owner/admin sees the edit pencil on Workers card
- [ ] Workers cannot delete the work order
- [ ] Workers list dropdown — Delete option hidden for workers
- [ ] Photos section — upload, caption, mark phase (before/during/after), delete
- [ ] Time tracking — start/stop, manual entry, delete
- [ ] Materials — add product, quantity, total
- [ ] Documents — upload, view, delete
- [ ] Signatures — add, view, delete
- [ ] Financials — linked quotes/invoices visible, "Invoice unbilled" works
- [ ] Share link for the job page (worker-friendly view via `/jobs/[token]`)
- [ ] PDF download of the work order

## 9. Reports / Site Reports

- [ ] List view of inspection reports
- [ ] New report — generate via AI from photos + description
- [ ] Inspector Name + Inspector Licence Number (optional) fields present
- [ ] AI generates sections, photo captions, risk items
- [ ] Detail page shows inspector + licence (e.g. "Jane Doe (Lic. 471250C)")
- [ ] Toggle Complete / Back to Draft works
- [ ] PDF download — every page has business header (logo + phone/email/website + licence + ABN)
- [ ] DOCX download works
- [ ] Share link button → portal page renders correctly with prepared-for + photos
- [ ] Duplicate button creates a copy
- [ ] Edit individual sections inline, save persists
- [ ] Edit photo captions inline
- [ ] Delete report (owner only)

## 10. Schedule

- [ ] Calendar view shows scheduled jobs
- [ ] Drag/drop or reschedule via UI
- [ ] Worker filter (when owner/admin)
- [ ] Worker only sees their own scheduled jobs

## 11. Tasks

- [ ] Kanban board renders
- [ ] Add task, change status by dragging
- [ ] Tag/link to a customer or job
- [ ] Mobile (Connected Hub) shows tasks correctly

## 12. Messages

- [ ] Inbox view
- [ ] Reply to a message
- [ ] Send a new message

## 13. Products

- [ ] List with stored prices
- [ ] Add product — name, price, tax rate, unit
- [ ] Edit / archive
- [ ] Smart Organise on products

## 14. Recurring

- [ ] List of recurring jobs
- [ ] Create recurring (template + cadence)
- [ ] Activate / deactivate
- [ ] Cron generates next instances on schedule

## 15. Team

- [ ] List of team profiles
- [ ] Add team member form — fills email, name, phone, role title, skills
- [ ] On submit → invite email is sent
- [ ] Pending invite shows in Settings → Team with code
- [ ] Edit profile
- [ ] Delete profile (owner only)

## 16. Agents

- [ ] List of automation agents (reminders, daily digest, etc.)
- [ ] Toggle each agent on/off per business
- [ ] Settings persist
- [ ] Agent run logs visible

## 17. Analytics

- [ ] Range selector pills (30d / 90d / 12m / YTD)
- [ ] KPI strip: Revenue (with delta %), Outstanding, Overdue, Avg invoice
- [ ] Revenue last-12-months bar chart (paid filled, invoiced outline)
- [ ] Top 5 customers table with rank medallions
- [ ] Quote outcome donut with accept rate centred
- [ ] A/R aging bars (Current / 1-30 / 31-60 / 61-90 / 90+)
- [ ] Lead funnel with conversion %

## 18. Settings

### Business tab
- [ ] Name, email, phone, website, address, city, postcode, country
- [ ] Licence number field
- [ ] VAT / Tax number
- [ ] Currency selector
- [ ] Logo upload — appears on PDFs + customer portal headers
- [ ] Save → revalidates everywhere

### Bank tab
- [ ] Bank name, account name, account number, sort code, IBAN
- [ ] Saved fields appear on customer portal "How to pay" card

### Team tab
- [ ] List of business members + status (active/pending)
- [ ] Add member by email + role
- [ ] Owner can add admin; admin cannot
- [ ] Copy invite code for pending members
- [ ] Update role
- [ ] Remove member (owner can remove anyone, admin can't remove other admins)

### API Keys tab
- [ ] Generate API key for AI agent endpoint
- [ ] Revoke key

### Profile tab
- [ ] Update display name + avatar

### Appearance / Personalize
- [ ] Accent colour picker
- [ ] Background pattern picker
- [ ] Sidebar theme picker
- [ ] Changes apply live

## 19. Customer portal

### Hub page
- [ ] Logo renders large (64-80px) with white card backing
- [ ] Business name + phone + licence shown in header
- [ ] Greeting with customer's first name
- [ ] Outstanding balance card (when balance > 0)
- [ ] Currency matches business setting
- [ ] Summary cards: Invoices / Quotes / Jobs counts
- [ ] Invoices clickable (opens detail)
- [ ] Quotes clickable
- [ ] Work orders open share-token page
- [ ] Reports section appears with reports listed
- [ ] Footer "Powered by Kirei"

### Invoice portal page
- [ ] Logo big + business contact in header
- [ ] "Billed to" card shows customer name large + address
- [ ] Line items table with correct prices in correct currency
- [ ] Totals (Subtotal, Discount, Tax, Total, Paid, Balance due)
- [ ] Payment history if any
- [ ] "How to pay" card with bank details + reference + amount (when balance > 0 + bank fields set)
- [ ] Notes / Terms shown if set
- [ ] Download PDF button works

### Quote portal page
- [ ] Header + "Prepared for" same treatment
- [ ] Line items + totals
- [ ] Accept-quote action (if not already accepted)
- [ ] Download PDF

### Report portal page
- [ ] Header + "Prepared for" card
- [ ] Property/inspection summary (inspector + licence)
- [ ] Sections render
- [ ] Photo grid
- [ ] Download PDF (works without auth via `?token=`)

## 20. AI assistant / Agent panel

- [ ] Bottom-left round button always visible (icon-only, doesn't cover other CTAs)
- [ ] Click → panel opens
- [ ] Type a message → AI responds
- [ ] AI sees live context: ask "how much is outstanding?" → quotes the actual figure
- [ ] AI sees current page — say "send a reminder for this invoice" while on `/invoices/[id]` → AI knows which one
- [ ] Tool steps render with check marks as actions complete
- [ ] Navigation suggestions clickable
- [ ] Mic button — tap to start, tap to stop
- [ ] Red "Listening" bubble appears with live transcript as you speak
- [ ] On stop → final text auto-sends
- [ ] Microphone-permission errors shown clearly
- [ ] Short blip → "Recording too short" message
- [ ] Clear conversation button works

## 21a. AI briefing / Assistant page (NEW)

### `/assistant` page
- [ ] Sidebar shows new "Assistant" link in Workspace section
- [ ] Page title: "Your AI assistant"
- [ ] Briefing items list every priority of attention item
- [ ] Items grouped/sorted: high priority first, then by age
- [ ] Each item shows: type label, title, subtitle, snooze button, dismiss button, action button
- [ ] Click action button → navigates to relevant entity (invoice/quote/lead/job)
- [ ] Click snooze (clock icon) → item hides for 24h, reappears after
- [ ] Click dismiss (X) → item hidden until something changes about that entity
- [ ] Refresh button reloads with current state
- [ ] Empty state when caught up: "Your inbox is zero — take a break"

### Header bell (NEW)
- [ ] Sparkles icon in the top nav (left of dark mode toggle)
- [ ] Badge shows count of items (rose-coloured if any are high priority)
- [ ] Click opens a popover with the briefing list
- [ ] Each row has Snooze / Done / action buttons
- [ ] Click action button → closes popover + navigates
- [ ] "Open full briefing" link at the bottom takes you to /assistant
- [ ] Polls every 60s while open to stay current
- [ ] Inbox-zero state shows green checkmark + friendly copy

### Dashboard widget
- [ ] Briefing widget appears below the 2-col dashboard body (not above)
- [ ] Shows top 5 items + "See all" link when more
- [ ] Each row has Snooze / Done / action buttons (not just X)
- [ ] "Done" button is emerald-coloured with checkmark icon
- [ ] Refresh button works
- [ ] Empty state when nothing is pending

### Item types verified
- [ ] **Overdue invoices** — appears for invoices past due_date with balance > 0
- [ ] **Stale quotes** — appears for quotes sent > 7 days ago, no movement
- [ ] **Draft quotes** — appears for drafts sitting > 3 days
- [ ] **New leads** — appears for status=new (priority increases past 2 days)
- [ ] **Stale leads** — appears for status=contacted, > 5 days no movement
- [ ] **Today's jobs** — appears for jobs scheduled today, with assigned/unassigned variants
- [ ] **Submitted work orders** — appears for status=submitted (waiting review)
- [ ] **Completed unbilled** — appears for completed jobs in last 30d not yet invoiced

### Snooze persistence
- [ ] Snooze a high-priority item → item disappears
- [ ] Refresh → item still hidden
- [ ] After 24h (or DB-level update) → item reappears
- [ ] Dismiss permanently → item stays hidden until underlying entity changes

## 22. Email delivery tracking

- [ ] Send any invoice/quote → DeliveryStatusCard appears on detail
- [ ] Status starts at Sent (in transit)
- [ ] After Resend webhook: flips to Delivered
- [ ] If recipient opens: flips to Opened
- [ ] If recipient bounces: shows Bounced + red hint about domain verification
- [ ] Refresh button updates the latest status
- [ ] Multiple recipients show separately

## 22. Scheduled sends

- [ ] Schedule an invoice for "in 2 minutes" → ScheduledSendsCard shows it as Pending
- [ ] Cron fires within 60s of scheduled time → status flips to Sent
- [ ] Pending send can be cancelled before its time → status: Cancelled
- [ ] Failed send shows reason in card
- [ ] Schedule SMS works the same way

## 23. Smart Organise

Per entity (customers, contacts, leads, invoices, quotes, products, work orders, team profiles):
- [ ] Click "Smart Organise" → modal opens with progress
- [ ] AI proposes merges / archives / tidies
- [ ] Apply → log entries created
- [ ] Undo restores previous state

## 24. Voice command coverage

Try saying these and verify behaviour:
- [ ] "Show me invoices outstanding"
- [ ] "How much money is overdue?"
- [ ] "Create a new customer John Doe"
- [ ] "Send a deposit invoice for John for 30 percent"
- [ ] "What jobs do I have today?"
- [ ] "Reschedule the Smith Street job to Friday"
- [ ] "Send Mike to the 42 Main St job tomorrow at 2pm"
- [ ] "Send a reminder for this invoice" (while on an invoice page)

## 25. Connected Hub mobile app (worker app)

### Auth
- [ ] Login screen — sign in with existing account works
- [ ] "Got an invite code?" → enter email + 8-char code + password → joins business
- [ ] Sign out

### Tabs
- [ ] Dashboard — today's jobs visible
- [ ] Tasks — kanban with priority dot, due date, tag chips, checkbox toggle
- [ ] Schedule — upcoming jobs
- [ ] Settings — profile + sign out

### Job detail
- [ ] Booker contact + on-site contact cards
- [ ] Native maps deep link from address
- [ ] Photo gallery — pinch to zoom, delete from modal
- [ ] Pre-filled notes
- [ ] Status update buttons (Start / Submit / etc.)

## 26. Cross-cutting / regression

- [ ] Multi-business switcher (top-left) — switching changes data
- [ ] Currency change in Settings → reflects everywhere immediately
- [ ] Logo change → reflects on PDFs + portal within seconds
- [ ] Worker access enforcement — try to hit `/customers` as worker → redirected
- [ ] Business deletion / leaving — owner cannot leave their own business
- [ ] All 200/300 API responses return JSON (no HTML error pages)

### Smart back navigation
- [ ] On any detail page (invoice / quote / customer / work order / report), the back arrow returns to the **previous page in your browser history**, not always the list
- [ ] Quote → click customer → press back → returns to the quote (not /customers)
- [ ] Invoice → click customer → press back → returns to the invoice (not /invoices)
- [ ] Work order → click customer → back → returns to the work order
- [ ] Bookmarked detail page (no history) → back falls back to the list view

## 27. Prospect/lead intake Slice 0 — local source gate

- [x] REST rejects malformed, non-object, non-string and over-limit parsed input before storage/effects
- [x] REST authenticates and checks `leads:write` before reading the JSON body
- [x] RPC results and optional UTM patches must match the authenticated business and lead ID before success effects
- [x] REST and MCP return only `{id, business_id}` rather than an existing lead's full PII/internal row
- [x] MCP keeps `leads:write` and never falls back to a plain insert after RPC failure
- [x] Returned or rejected database errors are generic at the integration boundary
- [x] Isolated source tests: 4 files / 42 tests; TypeScript and scoped diff check pass
- [ ] Runtime database/RPC, full HTTP transport-size/rate-limit, webhook consumer mapping, browser and mobile-device verification — **HOLD**
- [ ] Mobile native lead writer parity — **unchanged/deferred**; this slice modifies REST/MCP only

## 28. Prospect/lead intake Slice 1a — unwired source contract

- [x] Pure envelope parser accepts only bounded normalized fields and rejects business, actor, connection, channel and digest smuggling
- [x] Automatic identity eligibility requires a name plus a valid email or exact E.164 phone; incomplete/invalid identity remains a reviewable event
- [x] Command adapter calls only `record_inbound_enquiry_v1`, returns a validated PII-free receipt and has no direct-table fallback or effects
- [x] Mocked receipt validation and static SQL contract specify that same-event replay preserves its original outcome with `replayed=true`; digest conflict is review-required with `replayed=false`
- [ ] Database RPC, source-connection authentication, provider/route wiring, runtime idempotency, mobile parity and device verification — **HOLD**

## 29. Slice 1a isolated SQL validation — 25 September 2026

- [x] All 150 original application migrations replayed in a disposable, networkless PostgreSQL database with synthetic fixtures
- [x] Native SQL intake regression: 44 checks passed (receipt/review visibility, creation, replay, conflicts, continuation and role denials)
- [x] Original four-table tenant read sentinel reproduced 16 cross-tenant failures out of 64 checks; production applicability remains unknown
- [x] Additive qualified-policy correction: all 151 migrations replayed and all 320 read/write/tenant-change checks passed
- [x] Observed actual PostgreSQL lock contention and correct committed outcomes for duplicate delivery, conflicting delivery and distinct enquiries sharing an identity (3 scenarios)
- [ ] Web/mobile authenticated HTTP and device journeys, assigned-worker customer access and rollout verification — **HOLD**

These are raw PostgreSQL/role-context tests using official compatibility schemas, not a running Supabase Auth/Storage/PostgREST stack. No production migration, release, live-data copy or app push is authorised by these results.

## 30. API-key admin scope correction — 25 September 2026

- [x] REST scope checks accept the documented admin wildcard through the shared scope-expansion helper while preserving explicit matches
- [x] 111 new permission tests pass, including every concrete admin grant and empty/unrelated-scope denials; 23 existing REST/MCP adapter tests also pass
- [x] Root TypeScript check passes with no emitted files
- [x] Original imported-handler reproduction changed from admin-key GET `403` to `200`; missing, unknown, expired, revoked and insufficient-scope controls still deny access
- [x] Resumed offline checks passed: 15 REST GET/POST invocations, one scope-helper comparison, three MCP create-lead adapter cases and one webhook-failure case (20 result records)
- [x] Actual webhook dispatcher selected the enabled same-business/event subscription, produced verified HMAC signatures, and logged controlled 204/500 transport responses without storing response bodies
- [x] Denied/invalid POST requests made no fixture RPC call; rejected POSTs produced no recorded automation or webhook effects
- [x] Mobile impact assessed: server API-key helper only; no native screen, mobile JWT flow or shared mobile type changed
- [ ] Full HTTP routing, database-backed API-key authentication, MCP transport, external webhook delivery and mobile-device verification remain separate checks

The handler checkpoints use real application authentication, scope, REST handler, MCP adapter and webhook-dispatch code with an in-memory database substitute, an automation recorder and a substituted webhook destination transport. They do not prove SQL persistence, automation durability, destination-policy enforcement or external delivery. These results do not establish production behavior or authorize deployment.

## 31. Dormant inbound REST/MCP write adapters — 25 September 2026

- [x] 310 focused offline checks in 10 files: bounded request bytes, trusted API-key context, strict flat-envelope preflight, receipt validation, REST/MCP parity and existing legacy lead contracts
- [x] Independent no-emit/nonincremental TypeScript check; Web Lead source review complete
- [x] Final independent application-security source review: PASS for source/mock scope only
- [ ] Separately gated disposable 152-migration database verification, including current authorization, locks, replay/conflict and review-row persistence
- [ ] Retention/deletion policy, activation controls, rate limits, source-principal authenticity and provider setup — HOLD
- [ ] Review queue/detail/resolution UI, mobile/device journeys and reliable outbound delivery — future slices

The additive `POST /api/v1/inbound-enquiries` and MCP `record_inbound_enquiry` share one command adapter. Bindings default disabled, no binding is seeded, and no setup/activation writer is provided. The new service-only wrapper resolves the connection from the authenticated API-key binding and locks/rechecks current authority before calling the existing canonical command. Its SQL behavior is not yet runtime verified.

MCP deliberately uses an unknown-valued nested envelope to preserve attempted authority/prototype keys until the shared strict preflight rejects them; the public schema is not itself the validation boundary. Missing server-authenticated key identity denies cookie/in-app assistant contexts before database creation. Responses expose only a validated eight-field receipt; there is no new PII read endpoint or outbound side effect. Source/mock tests cannot establish SQL persistence, concurrency, source authenticity or production readiness. Legacy lead create routes remain unchanged.

## 32. Read-only owner/admin inbound review queue — 2 October 2026

- [x] 402 focused source/mock checks in 19 files and root no-emit/nonincremental TypeScript check
- [ ] Targeted native no-emit typecheck — HOLD: first harness React-type lookup failure corrected; the single retry stopped at missing Expo/Node ambient `process` declarations in the targeted type environment
- [x] Independent Web Lead and Application Security final source review (source/mock only; not runtime/release)
- [ ] Separately gated database replay: grants, current key/actor authority, observed lock races, exact tenant evidence joins, pagination and zero intake/evidence mutation
- [ ] Browser and native-device journeys: owner/admin access, restricted-role refusal, business/user switch and logout, background/blur masking, stale responses, back/refresh and private/no-store behavior
- [ ] Audited resolution, immutable evidence enforcement, retention/activation and deployment — HOLD

Source adds open-only list/detail for four inbound review types on web and native, plus `list_inbound_reviews` / `get_inbound_review` API-key MCP tools. Summaries exclude contact data; detail returns only original name/email/phone/subject/service/suburb and safe source context. Changed-event conflict shows original evidence only; the rejected body is not retained. Resolution is explicitly unavailable and no resolution control/tool is added.

MCP requires a dedicated `inbound_reviews:read` (or admin) key and current owner/active-admin authority in a service-only SQL wrapper. Cookie assistant tools intentionally cannot use this key-only path, even for owners/admins; owner/admin web/native session reads use their separate authenticated wrapper. This does not change ordinary clean-lead staff access. Existing direct queue-update and mutable inbound-evidence permissions are unresolved prerequisites for a future audited resolution slice, not guarantees delivered here. No database, browser/device, provider, app push or deployment is authorized by source/mock results.

### Incomplete-identity resolution source slice — 25 October 2026

- [x] Strict correction and minimal receipt validators; owner/admin session action and dedicated `inbound_reviews:write` API-key MCP command
- [x] Separate resolved-detail projection/parser; original event evidence remains read-only and distinct from corrected identity
- [x] Successful web action invalidates the queue, detail and resulting Lead; rejected form data remains entered with persistent field/command errors
- [x] Conflicts remain read-only; cookie assistant cannot invoke resolution and the write scope is never auto-granted
- [x] Local database runtime/replay and both concurrency races passed; owner web journey passed at desktop, 390 px and 320 px with no horizontal overflow or console errors
- [x] Invalid required/optional identity kept values entered and left the review open with zero corrections; valid email resolved once, persisted after reload and opened the correctly attributed Lead
- [x] Web/MCP capability copy now states that incomplete-identity reviews can be resolved while conflicts remain read-only; native copy explicitly identifies only the mobile screen as read-only
- [x] Resolved panels use theme `ok`/foreground tokens rather than fixed light emerald colours; dark-theme screenshot and measured text/background contrast remained readable at 320 px with no overflow or console errors
- [ ] Admin browser journey, conflict-detail browser journey, physical-phone/native resolution, provider/runtime wiring and deployment — **HOLD**

Focused checks use the dedicated environment-isolated Vitest config with no setup files, network denied and `.env*` reads denied. Final focused evidence is 9 files / 240 tests plus TypeScript. Local runtime and owner-browser evidence do not prove hosted authorization, an admin browser journey, physical-device/native resolution or production readiness.

### Phone-width web detail correction — 11 October 2026

The isolated 10 October static fixture reached desktop navigation but exposed mobile detail overflow. The local correction adds a zero-minimum single grid track and shrinkable field children; it preserves all evidence, privacy markers and desktop columns. No native code, shared type, role, API or database contract changes.

- [ ] Focused source-contract regression passes for grid sizing, wrapping, full value rendering and privacy markers
- [ ] At 390×844, the original 200-emoji name and unbroken service value wrap inside the card without page overflow, clipping or lost text; Back remains usable
- [ ] At 1280×900, two-column detail remains readable; phone list keeps its internal table scroll without page overflow
- [ ] Remaining six static-fixture browser states and keyboard/error checks complete after the failed detail boundary passes
- [ ] Native device/full Next cookie/RSC acceptance remains separate; a static fixture cannot close these checks

All checks above are pending at source freeze. The existing isolated fixture substitutes action results; it is not a live service or full application build, and no release is authorized.

## 33. Converted prospect invariants — local only, 24 October 2026

- [x] Shared policy rejects status regression for both `converted` and Lead-linked prospects, rejects manual `converted` without a Lead, and permits contact-only edits
- [x] Web detail disables the converted status control, preserves contact saves and shows the linked Lead action
- [x] Server action and MCP update paths invoke the shared guard; the database trigger remains the final boundary for direct/bulk writes
- [x] Verified local database backup before apply: custom-format dump validated by `pg_restore --list`, SHA-256 `4a773e67527bcf64c8c14da8ed697de8ba429ac8c01b16651a60f4aafa797ce6`
- [x] Applied only `20261024090000_prospect_conversion_invariants.sql` to the existing local demo database; Sophie remained `converted` with the same Lead
- [x] Rollback-only SQL checks: contact edit allowed; status regression, unlink, manual converted-without-Lead and linked-Lead tenant moves denied; a fresh promotion atomically linked/converted, returned the same Lead on retry and retained exactly one conversion event
- [x] Focused policy/source checks: 1 file / 5 tests; no-emit, nonincremental TypeScript check passed
- [x] Managing Director browser verification: disabled Converted state and View Lead persisted; a temporary title edit saved/reloaded without changing status or Lead, then was restored
- [ ] Follow-up defect: the linked Lead edit accepted `not-an-email`, persisted it and rendered `mailto:not-an-email`; the original local-demo email was restored and verification stopped at this first unrelated failure
- [ ] Native device UX, outreach caller error handling, Lead deletion UX, hosted/production migration and deployment — **HOLD**

The browser and database evidence is local demo evidence only. The direct SQL checks ran inside one transaction and rolled back. The database trigger intentionally prevents `ON DELETE SET NULL` from unlinking a converted prospect; no Lead deletion flow was changed or tested. No production database, provider, payment flow, deployment, commit or push was used.

## 34. Lead/prospect edit email validation — local only, 24 October 2026

- [x] Shared rule trims/lowercases valid email, permits explicit blank/null clearing and preserves omitted fields
- [x] Malformed nonblank values reject before mixed lead status/contact writes or lead/prospect MCP/API edit writes
- [x] Web lead detail, lead-list edit and prospect detail use `type=email`, the shared rule and visible thrown messages
- [x] Focused pure/source checks: 1 file / 15 tests; no-emit nonincremental TypeScript and scoped diff checks pass
- [x] Managing Director browser: invalid Lead email left Lead/contact unchanged; mixed-case plus-tag normalised; blank email retained phone; original restored; malformed prospect email left DB unchanged and a valid spaced mixed-case address saved
- [ ] Native creation/device, bulk/import/provider intake, production and deployment verification — **HOLD**

This correction covers edit paths only. It does not claim that every creation/import/provider path shares the same rule, and it sends no email or other outbound action.

## 35. Lead/prospect edit phone validation — local only, 24 October 2026

- [x] Shared rule accepts realistic formatted AU local, six-digit `13` service and explicit international numbers, removing formatting without adding a country
- [x] Blank/null clearing and omitted-field semantics remain available for email-only contacts
- [x] Letters, misplaced `+`, unbalanced parentheses, implausible digit counts, repeated-placeholder digits and absurd lengths reject before mixed writes
- [x] Lead/prospect web, server action, MCP and v1-agent edit boundaries use the same rule; web fields use `type=tel` and expose validation errors
- [x] Focused contact validation: 2 files / 35 tests; no-emit nonincremental TypeScript check passes
- [x] Managing Director browser: malformed Lead/prospect values left DB unchanged; local formatting normalised without adding a country; explicit `+61` retained; blank Lead phone retained email; original values restored and verified
- [ ] Native creation/device, bulk/import/provider intake, production and deployment verification — **HOLD**

This remains an edit-only syntactic safeguard, not proof that a number is assigned, reachable or owned by the contact. It does not infer Australia for an unprefixed number and performs no network lookup.

## 36. Lead and converted-Prospect deletion guards — local source, 25 October 2026

- [x] Tracked inbound Lead refuses before Prospect lookup/delete using exact tenant-scoped Lead provenance; malformed, missing and lookup-error results fail closed
- [x] Ordinary manual Lead still reaches the existing linked-Prospect check and one-row delete path; converted-Prospect Lead refusal remains intact
- [x] Converted or Lead-linked Prospect refuses before single/bulk delete; exact unique input/result sets and one tenant-scoped delete statement prevent false counts
- [x] Web detail/list show the applicable retention reason; server action and MCP use the same shared helpers
- [x] Leads navigation now says **Inbound reviews**, matching the available owner/admin web correction workflow
- [x] Isolated denied-network/denied-`.env*` run: 9 files / 84 tests; nonincremental TypeScript check passed
- [x] Managing Director browser: inbound Lead, converted Prospect, mixed bulk, shared list/board menu and corrected navigation states passed; ordinary Prospect remained enabled; no delete was clicked
- [x] Fresh Leads board reload and Board → List → Board navigation produced no new hydration errors; only the two recorded pre-fix 16:01:09 errors remain in history
- [ ] Rollback-only local database deletion checks — pending; existing FK evidence is not re-certified by this source/browser slice
- [ ] Historical provenance completeness, hosted database, production, native-device behavior and release — **HOLD**

The same local browser pass exposed a dnd-kit hydration mismatch on the Leads board. `DndContext` now receives a stable React `useId()` value, matching the established Tasks-board correction; the focused contract rejects `suppressHydrationWarning`. A fresh browser reload without a new mismatch remains pending Managing Director verification.

This is a friendly pre-delete source guard, not a replacement for audit foreign keys. No demo record was deleted and no migration, provider, payment, deployment, commit or push was performed.

## 37. Durable canonical Lead webhooks — Slice 1 local source, 25 October 2026

- [x] Only canonical `inbound_lead_created`, `inbound_lead_continued` and `inbound_identity_incomplete_resolved` events map to durable `lead.created` / `lead.updated` deliveries
- [x] Stable event/delivery IDs, bounded PII-minimal body, per-destination dedupe, leases, attempt-at-claim, backoff/dead-letter and fenced acknowledgements are source-implemented
- [x] Owner/admin-only redacted status and bounded manual retry share the web/MCP command boundary; MCP also revalidates current active role
- [x] Destination tombstone/version rules prevent queued data redirect; a claimed old-recipient attempt is the documented cut point
- [x] Worker/management/cron plus existing destination/security regressions: final isolated 8 files / 84 tests; network and `.env*` reads denied; nonincremental TypeScript passed
- [x] Legacy dispatcher/callers and payment lifecycle/cron hashes remain unchanged
- [x] Fresh disposable-clone migration, RLS, role, resolved/continued mapping, unsubscribe/tombstone and claim-v-management concurrency checks passed; the clone was removed with absence proof
- [x] Normal local database backup and additive schema/history application passed once; protected pre-existing fingerprints matched, queue count stayed zero, no matching cron job existed and the contained launcher forced the worker off with no cron credential
- [x] Owner browser baseline: authenticated account observed, Webhooks page rendered, Refresh returned the empty durable-delivery state, and an invalid destination URL created no row
- [ ] Synthetic retry/tombstone controls — **HOLD**; pre-write baseline comparison found only the combined sequence category changed while durable rows/catalog/cron stayed unchanged. No baseline was overwritten and no fixture was created
- [ ] Scheduled worker, real Zapier/provider, historical replay, retention policy, broader Lead-path cutover and release — **HOLD**

`2xx` means only that the endpoint accepted the request; it does not prove a Zap completed. This first slice does not make manual/API/MCP/Prospect/stage legacy Lead dispatch durable.

## 38. Accepted quote to work order — local only, 26 October 2026

- [x] Owner/admin/editor creation and viewer/worker/inactive/missing/cross-tenant denial are enforced by the shared RPC; cookie actors and MCP actors use the same command
- [x] The accepted quote, customer and optional Lead are validated and locked; retry returns the same linked work order
- [x] Work-order numbers are unique per business, stale counters are skipped, and revocation/create plus legacy-allocator/RPC races passed in a fresh disposable clone
- [x] The created draft is unscheduled and unassigned, links back to the authoritative quote, and carries bounded quantity/name/description-only delivery scope without prices or private quote notes
- [x] Isolated source tests: 3 files / 15 tests; nonincremental TypeScript and scoped diff checks passed
- [x] Fresh-clone source contract, rollback role/tenant/state suite and concurrency suite passed; the disposable clone was removed with absence proof
- [x] The reviewed additive migration was applied once to the named local database after backup and duplicate-number preflight
- [x] Managing Director browser: Jack Harris accepted quote created exactly one linked `DEMO-WO-0001`; repeat navigation showed the existing job; schedule saved for 28 October 2026, 09:00–10:00
- [x] Quote **Open work order** reopened the same job UUID; Schedule displayed it on Wednesday 28 October
- [x] Database verification: customer and Lead links and delivery scope persisted; invoices remained 7 and payments remained 3
- [ ] The sample has no site address and remains unassigned; staff assignment, field-readiness, mobile/native device behavior, hosted database and release remain **HOLD**

This pass begins at an already accepted local-demo quote. It does not replay or certify prospect conversion, quote acceptance, payment, provider delivery or outbound notification. A legacy work-order creator racing the new atomic path is prevented from duplicating a number by the database, but that older path can surface a unique-conflict error until it adopts the shared allocator.

Follow-up: the Schedule header showed 25–31 October while the rendered columns were 24–30 October. The job was on the correct Wednesday 28 column; the header/column date-boundary mismatch is logged rather than changed in this slice.

## 39. Calendar labels and prepared job readiness — source only, 19 November 2026

- [x] Schedule page, week navigation, dispatch columns and new-job default share strict date-only helpers; impossible or malformed query values fall back rather than normalise
- [x] 28 October 2026 resolves to Monday 26 October–Sunday 1 November, including cross-month/year, Sunday, leap-day and DST-zone cases
- [x] Calendar evidence: 23 focused cases across Sydney, UTC, Los Angeles and Auckland (92 executions); prior quote-to-job 15-test regression and nonincremental TypeScript passed
- [x] Prepared readiness adapter rejects conflicting address modes and preserves null/empty/nonempty worker-list semantics; 24 mock/static checks pass with network and `.env*` reads denied
- [x] Prepared SQL source revalidates owner/admin, session/API-key identity, tenant, non-null customer, saved site and active workers before writes; its receipt is allowlisted
- [ ] Readiness migration apply, PostgreSQL syntax/atomicity/role/concurrency tests and writer cutover — **HOLD** while Docker is off
- [ ] Calendar browser retest and job site/staff browser journey — **HOLD**; no server/browser ran in this checkpoint

The readiness migration and adapter are deliberately unreferenced by existing web, schedule, portfolio and MCP writers. Their current delete-then-insert assignment paths remain known unsafe and are not described as fixed. The prepared command is designed to mirror one deterministic selected worker into legacy single-assignee fields for existing RLS/booking compatibility, but that behavior and multi-worker booking still require database/runtime review. No database backup was created: the old temporary dump is gone, and a fresh export is required before any future local apply or computer transfer.

## 40. Dashboard redesign — isolated UI preview, 26 November 2026

- [x] Actual DashboardClient composition renders existing Tasks, Briefing, New Leads and Outlook widgets with six action modules replaced by inert synthetic fixtures outside the repository.
- [x] Scoped Next/TypeScript ESLint, nonincremental TypeScript and scoped whitespace check passed; no backend or worker-dashboard changes.
- [x] Browser: 3M range updates displayed months; unavailable 12M is disabled; overdue action filters the recent list and focuses its section; keyboard Enter on Paid shows the matching invoice.
- [x] Light desktop/mobile, Midnight mobile/narrow and empty-state screenshots inspected. Observed narrow CSS widths 433px/355px have no horizontal overflow; financial metrics stack below `sm` to prevent split amounts. Empty-state screenshot is desktop-width, not narrow-mobile evidence.
- [x] All five quick destinations remain; invoice status and issue date remain visible; monthly revenue and recent-client totals accurately state their limited scope.
- [ ] Authenticated app-shell, persisted widget actions, production data, physical-phone and native parity — not exercised in this visual slice.

Preview is loopback-only on port 3011 with synthetic data, installed build tooling and no database connection. Docker, live app/database, migrations and payments remain untouched. This does not complete the prepared work-order readiness cutover in section 39.

## 41. Web redesign and forms — local candidate, 26 November 2026

- [x] Review shared page and control changes, office document and work-order forms, builders, public forms, auth and public/customer layouts in the combined source diff.
- [x] Render actual form components in a loopback fixture with synthetic records, inert actions and an isolated auth stub. Confirm sign-in errors and password toggle, keyboard field selection and preview, and onboarding confirmation message edits enabling Save.
- [x] Check narrow enquiry and work-order layout, with labeled account and site controls and create enabled on entry of a title. Check Midnight invoice item controls and totals with 2 × A$100 and 20% fixture tax. Scroll Total into view above the mobile action bar.
- [x] Creative review of six sample captures. Scope covers visible design and layout. PDF generation is outside the fixture.
- [ ] Verify all signed-in routes, persisted saves, public submissions, booking, portal and admin interactions, full theme/zoom coverage and physical devices against an isolated app stack.

The sample preview runs on loopback port 3012. Runtime writes, email sends, payments and production deployment remain outside this UI verification.
