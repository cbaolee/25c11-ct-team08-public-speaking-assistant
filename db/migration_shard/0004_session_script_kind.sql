-- Store whether a practice used free-choice, saved, or AI-generated text.
-- Run once on every shard project (psc-shard01 ... psc-shard09).
alter table public.sessions
  add column if not exists script_kind text check (
    script_kind is null or script_kind in ('free', 'saved', 'ai')
  );
