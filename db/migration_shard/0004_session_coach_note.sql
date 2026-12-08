-- Nullable coach note, written once for Cerebras-sourced notes only.
alter table public.sessions add column if not exists coach_note jsonb;
