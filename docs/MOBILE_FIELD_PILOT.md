# Kirei mobile field pilot

Start with one online roof repair using synthetic data. The goal is to prove that the office can assign a job, the worker can record the work, and the office receives the same job with enough information to review it.

## Candidate and checks

- Use the local `codex/mobile-field-pilot` branch based on the engineering pilot. Preserve the separate redesign and unfinished readiness work.
- The hosted Linux test uses a disposable Supabase stack, real owner and worker sessions, the native job helpers, and a worker-authenticated storage upload of a generated demo image. Its owner-side database actions stand in for the office UI.
- A passing test proves the data handoff. A real device still needs to prove the screen, camera, map link, status feedback and app restart.

## Open gates

- `vercel.json` disables automatic Vercel deployments for `codex/mobile-field-pilot` only. The hosted database guard checks that exact rule. This does not isolate any other branch or a manual deployment. Verify all linked project roots and the branch's unpublished history before pushing. GitHub-hosted database and complete candidate verification are pending.
- For real crew use, enforce assignment and permitted status transitions at the database boundary, restrict photo rows to the assigned job, validate tenant linkage, and use private storage and authorized reads. The current receipt fix only confirms a write occurred. The synthetic handoff check does not establish these permission guarantees.
- A physical phone requires a persistent isolated backend, a dedicated internal build profile with a verified backend identity, and signing access. Neither is proven by a native bundle export.

## Internal build preparation

The separate `pilot` EAS profile resolves to **Kirei Pilot** with its own
iOS/Android app ID and URL scheme. It has no app-store submit profile or
Expo update channel. Existing builds retain their normal config.

Both entries in `mobile/pilot-origins.json` are intentionally unset until
the test web API and the test Supabase project are independently confirmed.
Pin only canonical HTTPS origins. Confirm the test web API uses the same
isolated database and has real provider integrations disabled. Supply
`EXPO_PUBLIC_APP_URL`, `EXPO_PUBLIC_SUPABASE_URL` and the test project's
public client key through the approved internal build environment. Inspect
the resolved config and keep the internal distribution link private. A URL
match does not prove control of the project or a key's provenance.

After the environment is approved, use the `pilot` profile for a signed
Android APK or an iOS ad hoc build with the pilot phone registered. No
signing, build request, store upload or device registration is part of
this source checkpoint.

## Phone walkthrough

1. Verify an approved test backend with synthetic data, isolated auth and storage, and no live messaging, payment or partner integrations. Verify the phone and office builds use that same backend before signing in. Existing preview settings are not evidence of isolation.
2. Install a test build for the pilot phone. Sign in as the synthetic office user and assign a scheduled roof repair with an address and instructions to the demo worker.
3. On the phone, sign in as the demo worker. Confirm the job appears in Today with the right time, address and instructions. Confirm a second, unassigned demo job is absent. Open directions to the demo address.
4. Start the job, take a test photo, save a note, and submit for review. Reopen the app and confirm the submitted status persists.
5. As the office user, open the same job and confirm the note and photo are present once. Review it and check the resulting status on the worker phone.
6. Record platform, OS, build and commit, test backend identity and result per step. Use only screenshots of sample data.

Before a pilot with actual customer photos, review job photo access and restrict storage and worker writes to the intended crew and office actions. The current test uses a synthetic image only.

Check-in/out, required before-and-after photos, offline capture and retry are follow-on work. The offline acceptance check will include closing the app with a queued photo and confirming exactly one attachment after reconnection.
