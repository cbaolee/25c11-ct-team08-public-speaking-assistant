-- Store whether a practice used free-choice, saved, or AI-generated text.
-- Run once on the core project (psc-main).
alter table public.sessions
  add column if not exists script_kind text check (
    script_kind is null or script_kind in ('free', 'saved', 'ai')
  );
