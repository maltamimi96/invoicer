# Decisions
Use a clean branch with locked dependencies and no live environment files. Run python3 .agency/engine.py verify engineering-defaults --agent qa-automation-engineer to check local guards. It returns blocked on a Mac because the remaining checks require the GitHub-hosted runner. The GitHub build, browser and database jobs run separately. Only merge when all required checks and independent reviews pass with owner approval. Main can deploy.

### Kirei Field internal testing
codex/field-testflight is a CI-only branch with Git-triggered Vercel deployments disabled. Use mobile/field-preview/store.mjs to generate isolated EAS sources, never the production release or OTA commands. The app imports a validated snapshot of work order numbers, dates and statuses. No customer records, login tokens or generated packages belong in Git or store inputs. Require hosted checks and review before submission. Use explicit signed build IDs for internal testing only.
