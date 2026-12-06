begin;

create table concurso.categories (
  id smallint primary key check (id between 1 and 4),
  title text not null unique
);
insert into concurso.categories values
  (1, 'Cultura general'),
  (2, '¿Cuánto conoces a tu familia?'),
  (3, 'Memoria visual y fotos familiares'),
  (4, 'Música ecuatoriana');

create table concurso.questions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references concurso.games(id) on delete cascade,
  category_id smallint not null references concurso.categories(id),
  position smallint not null check (position between 1 and 10),
  prompt text,
  option_a text,
  option_b text,
  option_c text,
  option_d text,
  correct_option text check (correct_option in ('A', 'B', 'C', 'D')),
  media_path text,
  media_type text check (media_type in ('image', 'audio')),
  duration_seconds smallint not null default 20 check (duration_seconds > 0),
  published boolean not null default false,
  unique (game_id, category_id, position),
  unique (game_id, id),
  check ((media_path is null) = (media_type is null)),
  check (not published or (
    coalesce(btrim(prompt), '') <> '' and coalesce(btrim(option_a), '') <> '' and
    coalesce(btrim(option_b), '') <> '' and coalesce(btrim(option_c), '') <> '' and
    coalesce(btrim(option_d), '') <> '' and correct_option is not null
  ))
);

create table concurso.game_questions (
  game_id uuid not null,
  question_id uuid not null,
  points smallint not null check (points in (25, 50, 75, 100)),
  primary key (game_id, question_id),
  foreign key (game_id, question_id) references concurso.questions(game_id, id) on delete cascade
);

create table concurso.answers (
  game_id uuid not null,
  question_id uuid not null,
  player_id uuid not null,
  choice text not null check (choice in ('A', 'B', 'C', 'D')),
  updated_at timestamptz not null default now(),
  primary key (game_id, question_id, player_id),
  foreign key (game_id, question_id) references concurso.game_questions(game_id, question_id),
  foreign key (game_id, player_id) references concurso.players(game_id, id)
);

create table concurso.score_events (
  game_id uuid not null,
  player_id uuid not null,
  event_key text not null,
  points integer not null,
  created_at timestamptz not null default now(),
  primary key (game_id, player_id, event_key),
  foreign key (game_id, player_id) references concurso.players(game_id, id)
);

alter table concurso.categories enable row level security;
alter table concurso.questions enable row level security;
alter table concurso.game_questions enable row level security;
alter table concurso.answers enable row level security;
alter table concurso.score_events enable row level security;

commit;
