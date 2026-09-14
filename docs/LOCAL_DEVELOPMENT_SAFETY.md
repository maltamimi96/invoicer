# Local development safety

Kirei is actively used in production. Local development must not read from or
write to the live Supabase database, and an unreviewed branch must not replace
the live Vercel deployment.

## Safe local workflow

```bash
git switch main
git pull --ff-only
git switch -c codex/<short-change-name>

npm run db:local
npm run db:local:reset
npm run test:db
npm run dev:local
```

`test:db` and `dev:local` read credentials from the running local Supabase CLI
without printing them or writing them to an env file. They refuse any API URL
whose hostname is not `127.0.0.1`, `localhost`, or `::1`.

The local database is disposable. `db:local:reset` deletes and rebuilds only
the local Docker database from `supabase/migrations/` and `supabase/seed.sql`.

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
stays on local feature branches and uses the local Docker database only.
