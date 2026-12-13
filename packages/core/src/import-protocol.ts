import { z } from "zod";

// ---------------------------------------------------------------------------------------
// Ruční import poptávky (bookmarklet + stránka /import).
//
// Tok: bookmarklet na cizí stránce otevře okno APP/import → stránka po načtení pošle
// openeru zprávu READY (bez dat) → bookmarklet ověří event.origin === APP a event.source
// === otevřené okno a teprve pak pošle URL, titulek a vybraný text s targetOrigin = APP.
// Stránka data jen předvyplní do formuláře, uloží je až uživatel. Žádný token v bookmarkletu.
// ---------------------------------------------------------------------------------------

export const IMPORT_READY = "gig-radar:ready";
export const IMPORT_PAYLOAD = "gig-radar:payload";
export const IMPORT_TEXT_LIMIT = 20_000;

/** Zpráva, kterou bookmarklet posílá do okna /import. */
export const ImportPayloadSchema = z.object({
  type: z.literal(IMPORT_PAYLOAD),
  url: z.string().max(2000),
  title: z.string().max(500),
  text: z.string().max(IMPORT_TEXT_LIMIT),
});
export type ImportPayload = z.infer<typeof ImportPayloadSchema>;

/** Zdrojový kód bookmarkletu pro danou origin aplikace (např. https://radar.example.com). */
export function buildBookmarklet(appOrigin: string): string {
  const origin = new URL(appOrigin).origin;
  const code = `(function(){var A=${JSON.stringify(origin)};var w=window.open(A+"/import","gigradar_import","width=780,height=900");if(!w){alert("Povolte vyskakovací okna pro AI Gig Radar.");return}var s=String(window.getSelection()||"").trim();var b=document.querySelector("main,article")||document.body;var t=(s||b.innerText||"").slice(0,${IMPORT_TEXT_LIMIT});var d={type:${JSON.stringify(IMPORT_PAYLOAD)},url:location.href,title:document.title.slice(0,500),text:t};function h(e){if(e.origin!==A||e.source!==w||!e.data||e.data.type!==${JSON.stringify(IMPORT_READY)})return;window.removeEventListener("message",h);w.postMessage(d,A)}window.addEventListener("message",h)})();`;
  return `javascript:${encodeURIComponent(code)}`;
}
