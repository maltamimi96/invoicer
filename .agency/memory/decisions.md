# Decisions
Use a clean branch with locked dependencies and no live environment files. Run python3 .agency/engine.py verify engineering-defaults --agent qa-automation-engineer to exercise the first tooling specification. The GitHub build, browser and database jobs run separately. Only merge when all required checks and independent reviews pass with owner approval. Main can deploy.
