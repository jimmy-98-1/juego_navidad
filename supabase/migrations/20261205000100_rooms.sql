begin;

create schema concurso;
revoke all on schema concurso from public, anon, authenticated;

create table concurso.administrators (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table concurso.games (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references concurso.administrators(user_id),
  code text not null unique check (code ~ '^[A-F0-9]{6}$'),
  screen_key text not null unique check (screen_key ~ '^[a-f0-9]{64}$'),
  phase text not null default 'lobby',
  phase_ends_at timestamptz,
  created_at timestamptz not null default now()
);
create index games_owner_idx on concurso.games(owner_id, created_at desc);

create table concurso.players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references concurso.games(id) on delete cascade,
  token_hash bytea not null check (length(token_hash) = 32),
  name text not null check (char_length(name) between 2 and 24),
  name_key text not null,
  avatar text not null check (avatar in ('reno', 'estrella', 'regalo', 'nieve', 'arbol', 'campana')),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (game_id, token_hash),
  unique (game_id, name_key),
  unique (game_id, id)
);

create table concurso.admin_events (
  id bigint generated always as identity primary key,
  game_id uuid not null references concurso.games(id) on delete cascade,
  actor_id uuid not null references concurso.administrators(user_id),
  kind text not null,
  created_at timestamptz not null default now()
);

alter table concurso.administrators enable row level security;
alter table concurso.games enable row level security;
alter table concurso.players enable row level security;
alter table concurso.admin_events enable row level security;

create function concurso.require_admin()
returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  subject uuid := auth.uid();
begin
  if not exists (select 1 from concurso.administrators where user_id = subject) then
    raise exception 'ADMIN_REQUIRED';
  end if;
  return subject;
end;
$$;

create function public.navidad_create_game()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  game concurso.games;
begin
  loop
    insert into concurso.games (owner_id, code, screen_key)
    values (
      subject,
      upper(left(gen_random_uuid()::text, 6)),
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
    )
    on conflict (code) do nothing returning * into game;
    exit when found;
  end loop;
  insert into concurso.admin_events (game_id, actor_id, kind)
  values (game.id, subject, 'game_created');
  return jsonb_build_object('code', game.code, 'screenKey', game.screen_key);
end;
$$;

create function public.navidad_admin_games()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'code', g.code, 'screenKey', g.screen_key, 'phase', g.phase, 'createdAt', g.created_at,
      'players', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', p.name, 'avatar', p.avatar,
          'online', p.last_seen_at > now() - interval '20 seconds'
        ) order by p.joined_at, p.id), '[]'::jsonb)
        from concurso.players p where p.game_id = g.id
      )
    ) order by g.created_at desc)
    from concurso.games g where g.owner_id = subject
  ), '[]'::jsonb);
end;
$$;

create function public.navidad_tv_state(room_code text, screen_key text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  game concurso.games;
begin
  select * into game from concurso.games g
  where g.code = room_code and g.screen_key = navidad_tv_state.screen_key;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  return jsonb_build_object(
    'code', game.code, 'phase', game.phase,
    'players', (select coalesce(jsonb_agg(jsonb_build_object(
      'name', p.name, 'avatar', p.avatar
    ) order by p.joined_at, p.id), '[]'::jsonb)
    from concurso.players p
    where p.game_id = game.id and p.last_seen_at > now() - interval '20 seconds')
  );
end;
$$;

create function public.navidad_join(room_code text, player_key text, display_name text, avatar_choice text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  game concurso.games;
  player concurso.players;
  clean_name text;
  clean_key text;
  key_hash bytea;
begin
  if player_key is null or player_key !~ '^[a-f0-9]{64}$' then raise exception 'NOT_JOINED'; end if;
  key_hash := sha256(convert_to(player_key, 'UTF8'));
  select * into game from concurso.games g where g.code = room_code for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  update concurso.players p set last_seen_at = now()
  where p.game_id = game.id and p.token_hash = key_hash returning * into player;
  if not found then
    if game.phase <> 'lobby' then raise exception 'ROOM_CLOSED'; end if;
    clean_name := btrim(regexp_replace(normalize(display_name, NFC), '[[:space:]]+', ' ', 'g'));
    if clean_name is null or char_length(clean_name) not between 2 and 24 or clean_name ~ '[[:cntrl:]]' then
      raise exception 'INVALID_NAME';
    end if;
    if avatar_choice is null or avatar_choice not in ('reno', 'estrella', 'regalo', 'nieve', 'arbol', 'campana') then
      raise exception 'INVALID_AVATAR';
    end if;
    clean_key := lower(normalize(clean_name, NFKC));
    if exists (select 1 from concurso.players p where p.game_id = game.id and p.name_key = clean_key) then
      raise exception 'NAME_TAKEN';
    end if;
    insert into concurso.players (game_id, token_hash, name, name_key, avatar)
    values (game.id, key_hash, clean_name, clean_key, avatar_choice) returning * into player;
  end if;
  return jsonb_build_object('name', player.name, 'avatar', player.avatar, 'phase', game.phase);
end;
$$;

create function public.navidad_player_state(room_code text, player_key text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  game concurso.games;
  player concurso.players;
begin
  if player_key is null or player_key !~ '^[a-f0-9]{64}$' then raise exception 'NOT_JOINED'; end if;
  select * into game from concurso.games g where g.code = room_code;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  select * into player from concurso.players p
  where p.game_id = game.id and p.token_hash = sha256(convert_to(player_key, 'UTF8'));
  if not found then
    if game.phase <> 'lobby' then raise exception 'ROOM_CLOSED'; end if;
    raise exception 'NOT_JOINED';
  end if;
  if player.last_seen_at < now() - interval '4 seconds' then
    update concurso.players set last_seen_at = now() where id = player.id
    and last_seen_at < now() - interval '4 seconds';
  end if;
  return jsonb_build_object('name', player.name, 'avatar', player.avatar, 'phase', game.phase);
end;
$$;

revoke all on function public.navidad_create_game(), public.navidad_admin_games(),
  public.navidad_tv_state(text,text), public.navidad_join(text,text,text,text),
  public.navidad_player_state(text,text) from public, anon, authenticated;
grant execute on function public.navidad_create_game(), public.navidad_admin_games() to authenticated;
grant execute on function public.navidad_tv_state(text,text), public.navidad_join(text,text,text,text),
  public.navidad_player_state(text,text) to anon;

commit;
