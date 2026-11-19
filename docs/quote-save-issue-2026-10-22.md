# Local quote save regression

Reproduction: convert fictional Jack Harris to a quote, edit the draft, add a priced line and Save draft. Observed error: `Unsupported quote update field: customer_id`.

Cause: the editor reused its create payload for updates, including immutable customer_id and invoice_id links. The server's strict update allowlist correctly rejected these fields.

Local repair: omit unchanged identity links from editor updates, reject attempted reassignment and show the existing client as fixed. Leave server authorization, business scoping and field allowlist unchanged. Creation retains its client selection.

Acceptance: three isolated, no-env unit tests passed. Browser retry saved DEMO-QUO-0001 at 1100.00; direct local database read confirmed unchanged customer_id and draft status. Server allowlist and business scoping unchanged. No production changes or external sending.

Next walkthrough boundary: the draft offers Convert to invoice, but clicking it displays only `Conversion failed`. The conversion service requires an accepted quote; the UI exposes the action prematurely and hides the actionable reason. No invoice or payment step has passed. Recipient acceptance must be tested through the scoped link, without externally sending a message.

Separate follow-ups: prospect/lead labels disagree; draft creation advances to Quoted before sending; disabled customer-conversion label is misleading. Invoice, payment and customer conversion walkthrough remains pending.

## Draft conversion repair and next boundary

The detail and list conversion controls now use a shared eligibility policy: only accepted quotes without an existing invoice can convert. Other statuses show acceptance guidance; the detail handler also guards attempts. Server authorization and accepted-quote RPC enforcement remain unchanged. Eight focused tests pass (three editor payload tests and five conversion-policy cases). Web Lead review: PASS. Browser verified the draft's disabled “Awaiting customer acceptance” control.

Continuing through Share exposed a separate acceptance blocker. The generated local quote URL opens the fictional customer's quote but lacks the quote-scoped acceptance capability. The portal displays “Open the secure link from the quote email or SMS to accept online.” Current email/SMS actions issue that capability; the generic Share action does not. No external message was sent and no acceptance guard was bypassed. Acceptance, invoice creation, payment recording and paid-customer projection are therefore NOT verified in this walkthrough.

Next repair: provide an explicitly authorized, business/customer/quote-scoped acceptance-link path without requiring an external message; test permissions, expiry and replay before resuming the local journey. Keep the ordinary customer portal link distinct from acceptance authority.

## Secure acceptance sharing repair — 2026-10-22

Added explicit Generate acceptance link to Share, distinct from view-only quote and hub URLs. Opening the dialog never rotates acceptance authority. Web and MCP generation share a role/scoped-record policy; MCP additionally requires quotes:write. Capabilities use the existing hashed-token/rotation RPC, expire within fourteen days or quote expiry, and send no message. The later database eligibility trigger requires sent status, so drafts receive actionable guidance rather than weakening the guard. No schema or payment changes.

Verification: 23 isolated tests pass. Web Lead PASS on corrected sent-only policy. Local Jack Harris quote was marked sent using the existing status control, an acceptance URL was generated, the customer portal exposed Accept quote, and clicking it displayed Quote accepted. No external message or payment-provider action occurred. Payment and invoice walkthroughs are deferred by owner. Native generation UI and dedicated negative HTTP replay/expired-token tests are not claimed as completed by this patch.
