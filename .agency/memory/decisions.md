# Decisions
Use a clean branch with locked dependencies and no live environment files. Run python3 .agency/engine.py verify engineering-defaults --agent qa-automation-engineer to check local guards. It returns blocked on a Mac because the remaining checks require the GitHub-hosted runner. The GitHub build, browser and database jobs run separately. Only merge when all required checks and independent reviews pass with owner approval. Main can deploy.

### Kirei Field internal testing
codex/field-testflight is a CI-only branch with Git-triggered Vercel deployments disabled. Use mobile/field-preview/store.mjs to generate isolated EAS sources, never the production release or OTA commands. The app imports a validated snapshot of work order numbers, dates and statuses. No customer records, login tokens or generated packages belong in Git or store inputs. Require hosted checks and review before submission. Use explicit signed build IDs for internal testing only.

### Current work orders
The tester supplies a per-business work_orders:read key at runtime. Only the fixed list_work_orders MCP call is supported. Authentication updates the API key usage timestamp. No schema, invoice or customer edits. Imported jobs remain an offline option. Test the fixed destination and projection with node --test mobile/field-preview/reader.test.mjs. Use Docker Hub only in the hosted test runner after upstream image traffic limits.
