"use client";

import type { RunStage, StageKey } from "@gig-radar/core/github";
import {
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  ExternalLink,
  LoaderCircle,
  Play,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { getRadarStatus, runNow, type RadarStatus } from "@/app/(app)/radar-actions";
import { RadarGlyph } from "@/components/radar-glyph";
import { cn } from "cn";

// Panel „Radar“ v postranním panelu: stav posledního běhu radar.yml, fáze, výsledek
// a tlačítko Spustit teď. Během běhu se ptá každé 4 s, jinak jednou za minutu.

const FAST_POLL_MS = 4_000;
const IDLE_POLL_MS = 60_000;
/** Jak dlouho po spuštění čekáme, než GitHub běh zařadí do fronty. */
const DISPATCH_TIMEOUT_MS = 90_000;

const STAGE_LABELS: Record<StageKey, string> = {
  prepare: "Příprava prostředí",
  fetch: "Sběr poptávek",
  triage: "AI triáž",
  notify: "Upozornění",
};

const timeFormat = new Intl.DateTimeFormat("cs-CZ", { hour: "2-digit", minute: "2-digit" });
const relativeFormat = new Intl.RelativeTimeFormat("cs-CZ", { numeric: "auto" });

function formatElapsed(ms: number): string {
  const total = Math.max(Math.round(ms / 1000), 0);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes} min ${seconds} s` : `${seconds} s`;
}

function formatAgo(iso: string, now: number): string {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  if (Math.abs(minutes) < 60) return relativeFormat.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 48) return relativeFormat.format(hours, "hour");
  return relativeFormat.format(Math.round(hours / 24), "day");
}

function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return `${count} ${one}`;
  if (count >= 2 && count <= 4) return `${count} ${few}`;
  return `${count} ${many}`;
}

function StageIcon({ state }: { state: RunStage["state"] }) {
  switch (state) {
    case "done":
      return <CircleCheck className="text-score-strong size-4" aria-hidden="true" />;
    case "running":
      return (
        <LoaderCircle className="text-signal size-4 motion-safe:animate-spin" aria-hidden="true" />
      );
    case "failed":
      return <CircleX className="text-score-bad size-4" aria-hidden="true" />;
    case "skipped":
      return <CircleMinus className="size-4 opacity-50" aria-hidden="true" />;
    default:
      return <CircleDashed className="size-4 opacity-40" aria-hidden="true" />;
  }
}

const STATE_TEXT: Record<RunStage["state"], string> = {
  done: "hotovo",
  running: "probíhá",
  failed: "selhalo",
  skipped: "přeskočeno",
  pending: "čeká",
};

export function RadarStatusPanel() {
  const router = useRouter();
  const [status, setStatus] = useState<RadarStatus | null>(null);
  const [now, setNow] = useState(0); // skutečný čas se doplní s prvním stavem (prerender nesmí číst hodiny);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  /** ID běhu, který byl poslední před kliknutím – čekáme na nový. */
  const [awaitingAfter, setAwaitingAfter] = useState<{
    runId: number | null;
    since: number;
  } | null>(null);
  const [dispatching, startDispatch] = useTransition();
  const seenRunning = useRef<number | null>(null);

  const running = status?.run ? status.run.status !== "completed" : false;
  const fastPoll = running || awaitingAfter !== null;

  const refresh = useCallback(async () => {
    try {
      const next = await getRadarStatus();
      setStatus(next);
      setNow(Date.now());
      const run = next.run;
      if (!run) return;
      if (run.status !== "completed") {
        seenRunning.current = run.id;
      } else if (seenRunning.current === run.id) {
        // Běh, který jsme viděli probíhat, právě skončil → obnovit seznam poptávek
        seenRunning.current = null;
        router.refresh();
        if (run.conclusion === "success") {
          const inserted = next.summary?.inserted ?? 0;
          toast.success(
            inserted > 0
              ? `Radar doběhl: ${plural(inserted, "nová poptávka", "nové poptávky", "nových poptávek")}.`
              : "Radar doběhl. Žádné nové poptávky.",
          );
        } else {
          toast.error("Běh radaru selhal. Podrobnosti jsou v logu na GitHubu.");
        }
      }
      setAwaitingAfter((current) => {
        if (!current) return current;
        if (run.id !== current.runId) return null;
        return current;
      });
    } catch {
      // Výpadek sítě nebo vypršená session – další pokus proběhne v dalším intervalu
    }
  }, [router]);

  // Polling: rychlý během běhu, pomalý v klidu; v neaktivní záložce se neptáme
  useEffect(() => {
    // První dotaz hned po připojení (mimo synchronní průběh efektu)
    const initial = window.setTimeout(() => void refresh(), 0);
    const interval = window.setInterval(
      () => {
        if (document.visibilityState === "visible") void refresh();
      },
      fastPoll ? FAST_POLL_MS : IDLE_POLL_MS,
    );
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fastPoll, refresh]);

  // Ciferník uplynulého času během běhu
  useEffect(() => {
    if (!fastPoll) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, [fastPoll]);

  // GitHub běh nezařadil – nečekáme věčně
  useEffect(() => {
    if (!awaitingAfter) return;
    const timeout = window.setTimeout(
      () => {
        setAwaitingAfter(null);
        setDispatchError("GitHub běh do 90 sekund nezařadil. Zkontrolujte záložku Actions.");
      },
      DISPATCH_TIMEOUT_MS - (Date.now() - awaitingAfter.since),
    );
    return () => window.clearTimeout(timeout);
  }, [awaitingAfter]);

  const onRunNow = () => {
    setDispatchError(null);
    startDispatch(async () => {
      const result = await runNow();
      if (!result.ok) {
        setDispatchError(result.message ?? "Spuštění se nepovedlo.");
        return;
      }
      setAwaitingAfter({ runId: status?.run?.id ?? null, since: Date.now() });
      void refresh();
    });
  };

  return (
    <RadarStatusView
      status={status}
      now={now}
      awaiting={awaitingAfter !== null}
      dispatching={dispatching}
      dispatchError={dispatchError}
      onRunNow={onRunNow}
    />
  );
}

export interface RadarStatusViewProps {
  status: RadarStatus | null;
  now: number;
  /** Po kliknutí čekáme, až GitHub zařadí nový běh. */
  awaiting: boolean;
  dispatching: boolean;
  dispatchError: string | null;
  onRunNow?: () => void;
}

/** Čisté zobrazení panelu – bez dotazů, aby šly vykreslit všechny stavy. */
export function RadarStatusView({
  status,
  now,
  awaiting,
  dispatching,
  dispatchError,
  onRunNow,
}: RadarStatusViewProps) {
  const running = status?.run ? status.run.status !== "completed" : false;
  const run = status?.run ?? null;
  const showStages = run !== null && (running || run.conclusion !== "success");
  const failed = run?.status === "completed" && run.conclusion !== "success";

  let headline: string;
  let detail: string | null = null;
  if (!status) {
    headline = "Načítám stav…";
  } else if (awaiting && !running) {
    headline = "Předávám běh GitHubu…";
    detail = "Obvykle do 20 sekund.";
  } else if (run && running) {
    headline = run.status === "queued" ? "Ve frontě" : "Běží";
    detail = formatElapsed(now - new Date(run.createdAt).getTime());
  } else if (run && failed) {
    headline = run.conclusion === "cancelled" ? "Běh zrušen" : "Běh selhal";
    detail = formatAgo(run.updatedAt, now);
  } else if (run) {
    headline = "Hotovo";
    detail = `${formatAgo(run.updatedAt, now)}, trval ${formatElapsed(
      new Date(run.updatedAt).getTime() - new Date(run.createdAt).getTime(),
    )}`;
  } else {
    headline = status.error ? "Stav nedostupný" : "Zatím žádný běh";
  }

  const summary = status?.summary;

  return (
    <section
      aria-labelledby="radar-heading"
      className="border-sidebar-border bg-sidebar-accent/60 flex flex-col gap-3 rounded-xl border p-3"
    >
      <div className="flex items-center gap-2.5">
        <RadarGlyph active={running || awaiting} className="text-sidebar-foreground size-7" />
        <div className="min-w-0 flex-1">
          <h2 id="radar-heading" className="text-sidebar-foreground text-sm font-semibold">
            {headline}
          </h2>
          {detail ? (
            <p className="text-sidebar-foreground/60 text-xs tabular-nums" aria-live="off">
              {detail}
            </p>
          ) : null}
        </div>
      </div>

      {showStages && run ? (
        <ol className="flex flex-col gap-1.5" aria-label="Fáze běhu">
          {run.stages.map((stage) => (
            <li
              key={stage.key}
              className={cn(
                "flex items-center gap-2 text-xs",
                stage.state === "pending"
                  ? "text-sidebar-foreground/50"
                  : "text-sidebar-foreground/90",
              )}
            >
              <StageIcon state={stage.state} />
              <span className="flex-1">{STAGE_LABELS[stage.key]}</span>
              <span className="sr-only">{STATE_TEXT[stage.state]}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {summary && run?.conclusion === "success" && !awaiting ? (
        <dl className="grid grid-cols-3 gap-1 text-center">
          <div className="bg-sidebar/60 flex flex-col-reverse rounded-md px-1 py-1.5">
            <dt className="text-sidebar-foreground/60 text-[11px]">nových</dt>
            <dd className="text-sidebar-foreground text-base font-semibold tabular-nums">
              {summary.inserted}
            </dd>
          </div>
          <div className="bg-sidebar/60 flex flex-col-reverse rounded-md px-1 py-1.5">
            <dt className="text-sidebar-foreground/60 text-[11px]">ohodnoceno</dt>
            <dd className="text-sidebar-foreground text-base font-semibold tabular-nums">
              {summary.analyzed}
            </dd>
          </div>
          <div className="bg-sidebar/60 flex flex-col-reverse rounded-md px-1 py-1.5">
            <dt className="text-sidebar-foreground/60 text-[11px]">prošlo</dt>
            <dd className="text-sidebar-foreground text-base font-semibold tabular-nums">
              {summary.found}
            </dd>
          </div>
        </dl>
      ) : null}

      {summary && summary.failedSources.length > 0 ? (
        <p className="text-score-bad text-xs">Sběr selhal: {summary.failedSources.join(", ")}.</p>
      ) : null}

      {dispatchError || status?.error ? (
        <p role="alert" className="text-score-bad text-xs leading-snug">
          {dispatchError ?? status?.error}
        </p>
      ) : null}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onRunNow}
          disabled={!onRunNow || !status?.configured || running || dispatching || awaiting}
          className="bg-signal text-signal-foreground hover:bg-signal/90 focus-visible:ring-signal/50 inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-medium outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {dispatching || awaiting ? (
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
          ) : (
            <Play className="size-3.5" aria-hidden="true" />
          )}
          {running ? "Radar běží" : "Spustit teď"}
        </button>
        {run ? (
          <a
            href={run.htmlUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar/60 focus-visible:ring-signal/50 inline-flex size-8 items-center justify-center rounded-lg outline-none focus-visible:ring-3"
            title="Log běhu na GitHubu"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            <span className="sr-only">Log běhu na GitHubu</span>
          </a>
        ) : null}
      </div>

      {status ? (
        <p className="text-sidebar-foreground/50 text-[11px]">
          Další plánovaný běh v {timeFormat.format(new Date(status.nextScheduledAt))}
        </p>
      ) : null}
    </section>
  );
}
