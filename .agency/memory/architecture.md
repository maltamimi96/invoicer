# Kirei architecture
The Next.js web app and mobile Expo client share business rules and Supabase-backed workflows. See AGENTS.md, docs/LOCAL_DEVELOPMENT_SAFETY.md and docs/MOBILE_PARITY_PLAN.md before editing. Keep generated types and migrations under one owner. Use the local Next version documentation before modifying route behaviour.

Install both locked dependency trees with `npm ci` and `npm ci --prefix mobile --legacy-peer-deps --ignore-scripts` for web verification. Install Chromium with `npx playwright install chromium`. Run the disposable database only on a GitHub-hosted Linux runner. Keep Docker off on developer Macs. The mobile TypeScript contract test needs Expo even when building only the web app.
