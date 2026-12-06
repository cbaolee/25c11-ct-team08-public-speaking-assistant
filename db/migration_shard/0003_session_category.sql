-- Store the selected practice category so completed sessions can be matched to the schedule.
-- Run once on every shard project (psc-shard01 ... psc-shard09).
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
