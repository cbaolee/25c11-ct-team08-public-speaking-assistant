-- Record whether each practice used free, saved, or AI-generated text.
-- Run once on every shard project (psc-shard01 ... psc-shard09).
alter table public.sessions
  add column if not exists script_kind text check (
    script_kind is null or script_kind in ('free', 'saved', 'ai')
  );
