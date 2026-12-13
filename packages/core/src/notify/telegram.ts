// Odesílání zpráv přes Telegram Bot API (sendMessage, HTML formátování).

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface TelegramConfig {
  token: string;
  chatId: string;
  fetchImpl?: typeof fetch;
}

export type SendResult = { ok: true } | { ok: false; status: number | null; error: string };

/** Pošle zprávu; chyby vrací jako hodnotu (logují se bez tokenu). */
export async function sendTelegramMessage(
  config: TelegramConfig,
  html: string,
): Promise<SendResult> {
  const fetchImpl = config.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${config.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: config.chatId,
        text: html,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return { ok: true };
    // Telegram vrací {ok:false, description}; description neobsahuje token
    const body = (await response.json().catch(() => null)) as { description?: unknown } | null;
    const description = typeof body?.description === "string" ? body.description : "neznámá chyba";
    return { ok: false, status: response.status, error: description };
  } catch (error) {
    // Text výjimky může obsahovat URL s tokenem – nevracíme ho
    return {
      ok: false,
      status: null,
      error: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "síťová chyba",
    };
  }
}
