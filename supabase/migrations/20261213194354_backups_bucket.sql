-- Privátní bucket pro týdenní zálohy klíčových tabulek (scripts/backup.ts).
-- Žádné storage policies: přístup má jen service role (GitHub Actions), ne přihlášený uživatel ani anon.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('backups', 'backups', false, 52428800, array['application/gzip', 'application/json'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
