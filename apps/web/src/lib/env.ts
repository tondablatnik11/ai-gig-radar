import { PublicEnvSchema, parseEnv, type PublicEnv } from "@gig-radar/core/env";

let cached: PublicEnv | undefined;

/**
 * Veřejné proměnné (smí do prohlížeče). Odkazy na process.env.NEXT_PUBLIC_* musí být
 * doslovné, aby je Next při buildu vložil do klientského bundlu.
 */
export function getPublicEnv(): PublicEnv {
  cached ??= parseEnv(PublicEnvSchema, {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  return cached;
}
