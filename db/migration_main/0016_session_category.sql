-- Keep the core sessions table in step with the shard sessions schema.
-- Run once on the core project (psc-main).
alter table public.sessions
  add column category text check (
    category is null or category in (
      'cinematography',
      'gender_studies',
      'information_technology',
      'learning_experiences',
      'sports',
      'wildlife'
    )
  );
