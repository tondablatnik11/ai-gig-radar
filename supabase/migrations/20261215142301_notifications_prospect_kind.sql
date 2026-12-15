-- Souhrn nových leadů z hledání klientů (Telegram), unikátnost přes dedupe_key
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (
  kind in ('job_alert', 'daily_summary', 'budget_stop', 'weekly_report', 'run_failure', 'prospect')
);
