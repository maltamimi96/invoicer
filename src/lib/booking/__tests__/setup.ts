// Vitest setup — test-specific values must win over ordinary local values.
// `npm run test:db` injects the running local Supabase values directly, so it
// cannot accidentally inherit a hosted target from .env.local.
import { config } from "dotenv";
config({ path: ".env.test.local" });
config({ path: ".env.test" });
config({ path: ".env.local" });
config({ path: ".env" });
