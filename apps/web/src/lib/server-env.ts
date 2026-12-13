import "server-only";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import type { z } from "zod";

// Web zatím nepotřebuje service role klíč – bere jen to, co opravdu používá
const WebServerEnvSchema = ServerEnvSchema.pick({
  NEXT_PUBLIC_SUPABASE_URL: true,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: true,
  APP_BASE_URL: true,
  LOG_LEVEL: true,
  DISPLAY_THRESHOLD: true,
  GITHUB_DISPATCH_TOKEN: true,
  GITHUB_REPOSITORY: true,
  GITHUB_DISPATCH_REF: true,
});
type WebServerEnv = z.infer<typeof WebServerEnvSchema>;

let cached: WebServerEnv | undefined;

export function getServerEnv(): WebServerEnv {
  cached ??= parseEnv(WebServerEnvSchema);
  return cached;
}
