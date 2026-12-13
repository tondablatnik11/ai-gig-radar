/**
 * Zjistí TELEGRAM_CHAT_ID: napište svému botovi v Telegramu libovolnou zprávu a spusťte
 *
 *   pnpm telegram:chat-id
 *
 * Vypíše chaty z posledních zpráv bota (getUpdates). Token se nikam nevypisuje.
 */
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import { loadLocalEnv } from "./lib/local-env";

loadLocalEnv();

interface Update {
  message?: { chat?: { id?: number; type?: string; title?: string; first_name?: string } };
}

async function main(): Promise<number> {
  const env = parseEnv(ServerEnvSchema);
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.error("Doplňte TELEGRAM_BOT_TOKEN do .env.local (token od @BotFather).");
    return 1;
  }
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getUpdates`, {
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json()) as { ok: boolean; description?: string; result?: Update[] };
  if (!body.ok) {
    console.error(`Telegram odmítl token: ${body.description ?? response.status}`);
    return 1;
  }
  const chats = new Map<number, string>();
  for (const update of body.result ?? []) {
    const chat = update.message?.chat;
    if (chat?.id !== undefined) {
      chats.set(chat.id, `${chat.type ?? "?"} ${chat.title ?? chat.first_name ?? ""}`.trim());
    }
  }
  if (chats.size === 0) {
    console.error("Bot zatím nedostal žádnou zprávu. Napište mu v Telegramu a spusťte znovu.");
    return 1;
  }
  console.table([...chats].map(([id, label]) => ({ TELEGRAM_CHAT_ID: String(id), chat: label })));
  return 0;
}

main()
  // exitCode místo process.exit(): na Windows exit hned po fetch padá v libuv
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message.replace(/bot[^/]+\//, "bot<TOKEN>/") : error,
    );
    process.exitCode = 1;
  });
