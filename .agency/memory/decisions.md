# Decisions
Use a clean branch with locked dependencies and no live environment files. Run python3 .agency/engine.py verify engineering-defaults --agent qa-automation-engineer to check local guards. It returns blocked on a Mac because the remaining checks require the GitHub-hosted runner. The GitHub build, browser and database jobs run separately. Only merge when all required checks and independent reviews pass with owner approval. Main can deploy.

### Kirei Field internal testing
codex/field-testflight is a CI-only branch with Git-triggered Vercel deployments disabled. Use mobile/field-preview/store.mjs to generate isolated EAS sources, never the production release or OTA commands. The app imports a validated snapshot of work order numbers, dates and statuses. No customer records, login tokens or generated packages belong in Git or store inputs. Require hosted checks and review before submission. Use explicit signed build IDs for internal testing only.

### Account sign-in for field tests
The account-login branch supersedes the key and import flow. Testers sign in with existing Kirei credentials and optional device biometrics. A protected refresh token enables unlock. Verify the authenticated user, second factor when enrolled, current business and membership on load and refresh. Workers require assignments. Display only job identifiers, numbers, dates and statuses. Lock on background and discard private session notes. No live migration, business write, OTA or web deployment. Use node --experimental-strip-types --test mobile/field-preview/session.test.mjs and the hosted disposable database tests. Only authorized TestFlight staging may use --testflight with the verified public client configuration. Use Docker Hub only in the hosted test runner after upstream image traffic limits.

### Internal field job workspace
Build 11 supersedes the read-only and no-OTA decisions for the internal iOS track only. No prototype records. Work order updates and ordinary tasks are company records under existing access policies. Never use an update as trusted approval or a private channel. The app limits task creation and completion to owners and admins. Workers see only assigned jobs and their own tasks in this UI. These filters do not narrow existing database grants. No policy changes or database migration in this change. Private messaging, authoritative senders and narrower grants require a separately reviewed server rollout.

Only field-testflight on the original Expo project may serve kirei-field-ios-r1. Check the signed IPA and actual channel mapping before handoff. A new native dependency, permission, plugin or native configuration requires another build and runtime. Keep web, public binaries and production update mapping untouched. No updates are published automatically. For a future owner-authorised compatible fix, generate a fresh isolated store input from the reviewed commit and run store-check.mjs with --testflight on the exports. Verify the isolated mapping with field-channel.mjs before publishing an iOS-only update from that same clean input with preview environment. Do not use a production OTA command. Record source, update group, runtime, approvals and rollback result.

### Field quick actions
The red plus opens a native creation sheet. Creating a job saves a real draft after confirmation. Reuse the request ID on uncertain retry within the open workspace. Use a mobile M reference based on the UUID under the business prefix, keeping the web sequence unchanged. New task and update actions select an authorised job. Show only published logos on the configured project origin with an initials fallback. Compatible JavaScript changes only. Release with the field-only iOS procedure and verify no further channel pages exist.

### Field chat integration
Use the approved phone source at 83c3c58 for the field inbox, thread, job summary and feature sheet. Render only working tools. Keep participant-only conversations separate from company work-order updates, including when the server lacks staff tables. The additive, unreleased staff schema from 5ed3896 includes a direct composite foreign key for scoped message previews. Never apply it without reviewed CI, a verified restore point and explicit rollout approval. Only the data adapter loads records. Session-only pins, read markers and colours reset on lock. No prototype fixtures or model runner enter release packaging. Test the authenticated and offline flows with navigation-check.mjs and disposable hosted database fixtures. Native screenshots and hardware testing are separate gates.

### Field messaging
Use one thread for jobs and participant chats. Recheck recipient access for replies, references, private media, unread counts and phone alerts. Forward copies only after confirmation. Phone delivery is separately gated, opt-in, generic and disabled by default. Keep the worker secret off phones. Native pickers and microphone integration require the isolated messaging r2 runtime and device review. Do not update the installed older runtime. Keep both additive migrations unapplied pending hosted checks, independent review, a verified restore point and release approval.

Field chat can be installed before the optional lead follow-up module. Read the optional lead ID from the matched task row as JSON, retaining typed business, assignee and job checks. Only the absence of that optional field or a null value is compatible with worker access. Keep task ownership and lead schema changes outside messaging releases.

The optional Apple message sender uses the reviewed field worker with a signed, short-lived scheduler wake. Stage field-push-edge.mjs as the Edge entry with field-push-worker.mjs alongside it. Bind the approved project explicitly and keep the cron secret separate from the server key. The scheduler sends only a timestamp and signature when work is due. Keep it unscheduled until the provider and release checks pass. Unschedule first to stop delivery. Preserve queue state, especially unknown outcomes.

## Field messaging after build 12

The field app prompts automatically on reopen for opted-in users. Store only the last selected business ID per authenticated account in device storage. Fresh membership and job checks are mandatory. Always mask background content. Cancelled authentication leaves password fallback. The native launch image stays unchanged. Show the Kirei wordmark during JS startup and use the Kirei mark instead of initials only if a trusted company logo is unavailable.

Owner requested one-tap job posting. Keep the audience visible, require a destination check for forwards and retain retry identifiers. Conversations hide global tabs. Jobs use blue, direct messages teal and groups vermilion unless customised. Request compatible gallery assets and check actual uploaded bytes. No server, schema, runtime or distribution changes. Real biometric, keyboard, picker and logo verification on TestFlight remains a release check.

The owner selected a white iOS-style messenger with spacious rows, discreet type labels and floating controls on both operating systems. Keep the floating navigation outside message threads. Use a trusted first work-order photo or active direct peer portrait only from the configured public storage buckets and only after the existing visibility checks. Never present the generic sample roof as a real job cover. Keep neutral fallbacks and preserve custom tint overrides.

Owners requested vivid type colours, a warm patterned conversation and swipe and hold tools. Use Kirei trade motifs drawn in local SVG, no coloured edge strips. Respect system reduced motion and retain visible menus. Store wallpaper IDs and up to 40 star IDs in device-only secure storage per authenticated user, business and conversation. Search only currently loaded, authorised content. Do not save message bodies or grant access through a star. Reuse approved active member portrait URLs by user ID and fail closed on other origins. No new public photo uploads. No changes to the native runtime, distribution or database.

Owner clarified new profile photos must be private to signed-in members of that business. Extend the same chat portrait paths with a separate additive member thumbnail table. Authenticated active members manage only their own picture. Both viewer and subject must still belong to the business. Save the preview PNG after local bitmap redraw, with no public URL or original file upload. Cache only in the current workspace, check revisions on resume and every minute. This does not privatise previously public legacy assets. Withhold mobile distribution until approved database rollout and phone checks. Roll back by withholding/disabling the client update, retain the private rows and access controls.

Compact navy headers keep job navigation and collapsible member details. Darken chat by default, preserve explicit background choices and remove repeated drawings. Higgsfield MCP requires reauthentication, so the interim offline themes use native colour fills. A single short-lived typing signal is scoped to a writable conversation, with no draft payload. Poll only the active thread. Treat receipt of an alert envelope or a loaded message by an authenticated device as delivery. Push acceptance and mark-read do not establish Seen. A foreground message has to occupy at least 60 percent of its height or the viewport, whichever is smaller, for a settled 550 ms. Receipt counts are sender-only and apply to original recipients who still have access. No read-state backfill. Withhold rollout until additive migrations have been separately approved and physical phone checks are possible.

### Conversation and job actions

Use a compact translucent header, inline typing and optional original foreground cues. Default sounds off on Android because media volume can differ from ringer settings. Keep message visibility separate from business consent. A message may prefill a draft. Review, approval, recording a placed order, receiving goods and consuming stock are distinct actions. No external supplier send. Keep private files and purchasing data behind scoped server checks. Simulated browser walkthroughs demonstrate interaction only. Require disposable hosted database tests, inventory concurrency review across other writers, independent review and physical device coverage before release.

### Phase 1, conversation reliability

Dots only, a generic accessibility announcement, full-recipient ticks and message details. Open one 100-row history page at a time, carry one boundary row and preserve database timestamps. Keep a bounded text queue and draft per authenticated business and thread using device-only secure storage. Only retry active-session transient failures. Require a deliberate retry after reopening, always with the original request ID. Never background-upload attachments or silently replay a recorded clip. Validate on devices and through isolated hosted checks before release.

### Preliminary material requests

Use the local, English-focused intent classifier and deterministic quantity extraction only to suggest editable lines. Treat incoming text as untrusted. Flag unknown specifications instead of inferring them. Owners and admins select the job when starting from staff chat. Validate access again on entering purchasing. Do not copy chat history into an outgoing email. Only show a system mail draft or share sheet on a deliberate action after checking items and audience. The preliminary worksheet is session-only, independent from approved, persisted orders and receiving.

### Internal iOS candidate 1.0.2 (13)

Prepare only the isolated fieldtest package. No automatic submission, OTA, schema or production rollout. On a server without the purchasing RPC, a missing-function response to the initial load can open a draft-only worksheet after fresh business role and job checks. No product, inventory, supplier, approval or placement actions are implied by the local worksheet. Access errors, writes, network errors and internal SQL errors cannot select that mode. Verify both server capabilities with synthetic records. Status support requires the separate server migration. Require isolated hosted CI and review of this exact source before signing or submission.

### Instant chat opening

Render only the tapped inbox identity and a noninteractive conversation shell before access is verified. Check the selected business, role and identity on every open. Read independent data concurrently and start the verified job conversation before tasks and materials finish. Keep the full composer gated on current access and message details, and writes disabled during workspace loading. Invalidate pending reads on revocation. No history cache, database change or distribution is part of this change.

### Chat return

For quick repeat opens show a noninteractive preview of the last ten short text excerpts for up to six conversations. Retain only in the current foreground workspace, for up to 45 seconds after verification or a matching foreground poll. Never use this for authorization. Invalidate on loss of access, failure, background and workspace change. On cold entry keep the shell. The server still controls full history, media, drafts, read receipts, actions and posting. A briefly stale excerpt can be visible before a remote revocation reaches a foreground phone. The dark inbox uses translucent controls with an opaque dock option and no new native dependency. Scope is local. Do not publish or migrate.

### Chat photo delivery

Keep selected media private and thread-scoped. Treat the send RPC's returned ID as confirmation only, never as delivery or read. Use verified alerts to wake the open conversation. Reconcile with normal authorised reads. Limit automatic photo downloads and retain on-demand access for documents and older items.

### Foreground chat refresh
Status and phone alerts are optional signals. When status is unavailable, check only the newest authorized message ID in the visible conversation. Use the normal scoped refresh before showing content. Never use local navigation memory to grant access or unlock a workspace.

### Realtime field chat
Use a single active workspace channel for content-free hints. Only authorized reads can change the transcript, typing dots or ticks. Keep fallback polling, including on older servers. The signals migration depends on field_chat_status. It does not replace the background notification queue. Neither migration is authorized for a live target by development checks.

### Faster chat return and delivery
The device passcode protects the saved session. After sign-in and any required MFA, store a refresh token in device-only secure storage. A previous biometric login may require one migration read. Keep private content masked during background and foreground access checks, including sheets. Retain only a valid workspace. Message signals start an authorized transcript read without waiting for status. The queue clock can appear while storage is pending, but a send requires a durable local write. Renew only an explicitly registered business. The internal distribution channel and live schema stay unchanged until approved separately.
