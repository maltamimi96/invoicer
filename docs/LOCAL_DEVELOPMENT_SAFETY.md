# Local development safety

Kirei is actively used in production. Local development must not read from or
write to the live Supabase database, and an unreviewed branch must not replace
the live Vercel deployment.

## Feature branch workflow

Keep the Mac free of Docker. Use one `codex/<feature>` branch per change. Run `python3 .agency/engine.py audit` and `node scripts/check-hosted-db-guard.mjs` locally. Neither command starts a service. Do not launch the app with production configuration.

Once preview safety is verified, push only the authorised feature branch. The Actions workflow runs the build, tests and browser journeys. Its isolated database job uses a disposable loopback stack on GitHub-hosted Linux. A missing check blocks handoff. Require passing checks on the combined revision and separate review before requesting approval.

## Commands that are never part of local development

- `supabase db push`
- `supabase db query --linked ...`
- `supabase db reset --linked`
- `vercel --prod`, `vercel deploy --prod`, `vercel promote`, or `vercel rollback`
- pushing or committing directly on `main`
- pulling production Vercel variables into `.env.local`

These commands affect, or can target, live systems. Production migrations and
deployments require an exact approval and a rollback plan.

## Preview deployments are not isolated yet

Do not push a development branch merely to obtain a Vercel preview until the
Preview environment is confirmed to use a separate Supabase project. A preview
that uses production Supabase credentials is another production client, not a
safe test environment.

## Preserving the live application

- The current source baseline is commit `2b4b200` on `origin/main`.
- Vercel retains deployment artifacts, but the production deployment that
  currently serves users must be identified before the first agency release.
- Database recovery cannot be guaranteed by Git or Docker. Before the first
  production migration, the owner must verify Supabase backup/PITR coverage and
  the team must record a tested restore procedure.
- Prefer additive, backward-compatible migrations. Never combine an
  irreversible schema change with the code that first depends on it.

Until preview isolation and database recovery are verified, all agency work
stays on local feature branches without a database. Do not start Docker to unblock a check.

## Historical checkpoint — 19 November 2026

The following notes are archival. The feature branch workflow above supersedes the old local setup.

- Local source checkpoint: `50e392c` on `codex/prospect-lead-customer-lifecycle`.
- Calendar date-only correction: `9d5f2a2`, tested without Docker. Neither commit
  was pushed or deployed. These commits are code recovery points, not database
  backups or production-release approvals.
- Docker was off during this pass. The earlier temporary database dump was no
  longer at its recorded path; a fresh local export and verified restore are
  required to preserve the current demo database on another machine.
- This chat's project is the separate `connected-studio-agency` repository.
  A chat/Git handoff for that project must not be assumed to transfer this
  `invoicer` checkout, ignored files, Docker volumes or database contents.
- Before handoff, prepare matching saved projects on the destination and
  transfer this local branch through a private, owner-approved mechanism.
  A fresh clone from origin alone does not contain these unpushed checkpoints.
  Do not push merely to transfer them: preview isolation is still unverified.
- Reinstall dependencies on the destination; do not copy `node_modules`,
  `.next`, platform-specific runtime state, hosted credentials or `.env.local`.
  Recreate local configuration with the loopback-only launcher and verify the
  database target before starting tests. Never restore a demo dump into a hosted
  database or reset the source database as part of transfer.
- Keep the source checkout and Docker data intact until the destination restore
  and local-only application checks have passed. No transfer was performed by
  this development pass.

Chat handoff reference: https://learn.chatgpt.com/docs/remote-connections#hand-off-a-chat-between-hosts
