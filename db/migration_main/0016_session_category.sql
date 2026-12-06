-- Store the selected practice category on core sessions.
-- Run once on the core project (psc-main). IF NOT EXISTS also tolerates the earlier 0016.
alter table public.sessions
  add column if not exists category text check (
    category is null or category in (
      'cinematography',
      'gender_studies',
      'information_technology',
      'learning_experiences',
      'sports',
      'wildlife'
    )
  );
