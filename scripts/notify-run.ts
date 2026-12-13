/**
 * Telegram upozornění na silné poptávky (skóre ≥ NOTIFY_THRESHOLD, atraktivita ≥ ok,
 * riziko ≠ high). Každá poptávka max. jednou – hlídá tabulka notifications.
 *
 *   pnpm notify:run              pošle nová upozornění
 *   pnpm notify:run --test       pošle zkušební zprávu (ověření tokenu a chat ID)
 *   pnpm notify:run --dry-run    jen vypíše, kolik by se poslalo
 *
 * Bez TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID skončí bez chyby (notifikace jsou volitelné).
 */
import { parseArgs } from "node:util";
import { createServiceClient, listAlertCandidates } from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import { createLogger } from "@gig-radar/core/logger";
import { isAlertWorthy, runJobAlerts, sendTelegramMessage } from "@gig-radar/core/notify";
import { loadLocalEnv } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("notify-run");

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      test: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const env = parseEnv(ServerEnvSchema);
  const db = createServiceClient(env);
  const now = new Date();

  if (values["dry-run"]) {
    const since = new Date(now.getTime() - 48 * 3_600_000);
    const candidates = await listAlertCandidates(db, {
      minScore: env.NOTIFY_THRESHOLD,
      since,
      limit: 100,
    });
    const eligible = candidates.filter((job) => isAlertWorthy(job, env.NOTIFY_THRESHOLD));
    console.table({
      práh: env.NOTIFY_THRESHOLD,
      "kandidáti (skóre ≥ práh)": candidates.length,
      "splňují pravidla": eligible.length,
      "ID poptávek": eligible.map((job) => job.id).join(", ") || "-",
    });
    return 0;
  }

  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    log.info("TELEGRAM_BOT_TOKEN nebo TELEGRAM_CHAT_ID chybí – upozornění se neposílají");
    return values.test ? 1 : 0;
  }
  const telegram = { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID };
  const send = (html: string) => sendTelegramMessage(telegram, html);

  if (values.test) {
    const result = await send(
      `✅ <b>AI Gig Radar</b>\nZkušební zpráva – upozornění fungují (práh ${env.NOTIFY_THRESHOLD}).`,
    );
    if (!result.ok) {
      console.error(`Telegram odmítl zprávu: ${result.error} (HTTP ${result.status ?? "-"})`);
      return 1;
    }
    console.log("Zkušební zpráva odeslána.");
    return 0;
  }

  const summary = await runJobAlerts(db, {
    send,
    threshold: env.NOTIFY_THRESHOLD,
    appBaseUrl: env.APP_BASE_URL,
    now,
    logger: log,
  });
  console.table({
    práh: env.NOTIFY_THRESHOLD,
    kandidáti: summary.candidates,
    "splňují pravidla": summary.eligible,
    odesláno: summary.sent,
    "už odesláno dříve": summary.alreadySent,
    selhalo: summary.failed,
  });
  return summary.failed > 0 ? 1 : 0;
}

main()
  // exitCode místo process.exit(): na Windows exit hned po fetch padá v libuv
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    log.fatal(
      { err: error instanceof Error ? error.message : String(error) },
      "Upozornění selhala",
    );
    process.exitCode = 1;
  });
