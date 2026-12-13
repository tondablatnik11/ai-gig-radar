"use client";

import { IMPORT_READY, ImportPayloadSchema } from "@gig-radar/core/import-protocol";
import { useActionState, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { importJob, type ImportState } from "./actions";

const initialState: ImportState = { status: "idle" };

const selectClass =
  "border-input bg-background h-9 rounded-md border px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function FieldError({ state, name }: { state: ImportState; name: string }) {
  const message = state.fieldErrors?.[name];
  return message ? <p className="text-destructive text-sm">{message}</p> : null;
}

export function ImportForm() {
  const [state, formAction, pending] = useActionState(importJob, initialState);
  const [received, setReceived] = useState(false);
  const urlRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) return;
    function onMessage(event: MessageEvent) {
      // Data přijímáme jen od okna, které nás otevřelo (bookmarklet), a jen ve známém tvaru;
      // formulář se jen předvyplní, uložení vždy potvrzuje uživatel
      if (event.source !== opener) return;
      const parsed = ImportPayloadSchema.safeParse(event.data);
      if (!parsed.success) return;
      if (urlRef.current) urlRef.current.value = parsed.data.url;
      if (titleRef.current) titleRef.current.value = parsed.data.title;
      if (descriptionRef.current) descriptionRef.current.value = parsed.data.text;
      setReceived(true);
    }
    window.addEventListener("message", onMessage);
    // READY nenese žádná data, proto smí jít na libovolnou origin; bookmarklet si ověří naši
    opener.postMessage({ type: IMPORT_READY }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {received ? (
        <Alert>
          <AlertDescription>
            Data ze stránky jsou předvyplněná – zkontrolujte je a doplňte rozpočet.
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-col gap-2">
        <Label htmlFor="url">URL poptávky</Label>
        <Input
          id="url"
          name="url"
          type="url"
          ref={urlRef}
          placeholder="https://…"
          disabled={pending}
        />
        <FieldError state={state} name="url" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="title">Název</Label>
        <Input id="title" name="title" required ref={titleRef} disabled={pending} />
        <FieldError state={state} name="title" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="description">Popis</Label>
        <textarea
          id="description"
          name="description"
          required
          rows={12}
          ref={descriptionRef}
          disabled={pending}
          className="border-input bg-background rounded-md border px-3 py-2 text-sm shadow-xs focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-2"
        />
        <FieldError state={state} name="description" />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="budgetMin">Rozpočet od</Label>
          <Input id="budgetMin" name="budgetMin" inputMode="decimal" disabled={pending} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="budgetMax">Rozpočet do</Label>
          <Input id="budgetMax" name="budgetMax" inputMode="decimal" disabled={pending} />
          <FieldError state={state} name="budgetMax" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="currency">Měna</Label>
          <select
            id="currency"
            name="currency"
            defaultValue="CZK"
            className={selectClass}
            disabled={pending}
          >
            <option value="CZK">CZK</option>
            <option value="EUR">EUR</option>
            <option value="USD">USD</option>
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="budgetType">Typ</Label>
          <select
            id="budgetType"
            name="budgetType"
            defaultValue="fixed"
            className={selectClass}
            disabled={pending}
          >
            <option value="fixed">Fixní cena</option>
            <option value="hourly">Hodinově</option>
            <option value="unknown">Neuvedeno</option>
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="language">Jazyk</Label>
          <select
            id="language"
            name="language"
            defaultValue="auto"
            className={selectClass}
            disabled={pending}
          >
            <option value="auto">Automaticky</option>
            <option value="cs">Čeština</option>
            <option value="sk">Slovenština</option>
            <option value="en">Angličtina</option>
            <option value="de">Němčina</option>
          </select>
        </div>
      </div>
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Ukládám…" : "Uložit poptávku"}
      </Button>
      {state.status === "error" && state.message ? (
        <Alert variant="destructive" aria-live="polite">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}
