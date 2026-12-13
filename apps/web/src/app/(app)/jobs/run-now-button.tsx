"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { runNow, type RunNowState } from "./run-actions";

const initialState: RunNowState = { status: "idle" };

export function RunNowButton() {
  const [state, formAction, pending] = useActionState(runNow, initialState);
  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Spouštím…" : "Spustit teď"}
      </Button>
      {state.message ? (
        <p
          aria-live="polite"
          className={
            state.status === "error"
              ? "text-destructive max-w-xs text-right text-xs"
              : "text-muted-foreground max-w-xs text-right text-xs"
          }
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
