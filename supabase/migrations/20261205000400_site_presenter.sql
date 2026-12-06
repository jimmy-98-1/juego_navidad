begin;

alter table concurso.games alter column owner_id drop not null;
alter table concurso.games add column if not exists preview_expires_at timestamptz;
alter table concurso.games add column if not exists site_subject text;
alter table concurso.games add column if not exists presenter_name text;
alter table concurso.games drop constraint if exists games_owner_or_preview;
alter table concurso.games add constraint games_owner_or_preview
  check (num_nonnulls(owner_id, site_subject, preview_expires_at) = 1);
create index if not exists games_site_subject_idx on concurso.games(site_subject, created_at desc);

alter table concurso.admin_events alter column actor_id drop not null;
alter table concurso.admin_events add column if not exists site_subject text;
alter table concurso.admin_events drop constraint if exists admin_events_actor;
alter table concurso.admin_events add constraint admin_events_actor
  check (num_nonnulls(actor_id, site_subject) = 1);

create table if not exists concurso.site_connection (
  slot boolean primary key check (slot),
  key_hash bytea not null check (length(key_hash) = 32)
);
alter table concurso.site_connection enable row level security;

create or replace function public.navidad_site_presenter(
  app_key text, site_user text, operation text, display_name text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  active_code text;
  game concurso.games;
  clean_name text;
begin
  if not exists (
    select 1 from concurso.site_connection c
    where c.key_hash = sha256(convert_to(app_key, 'UTF8'))
  ) then raise exception 'PRESENTER_SETUP'; end if;
  if site_user is null or char_length(site_user) not between 1 and 200 then
    raise exception 'ADMIN_REQUIRED';
  end if;

  if operation = 'lobby' then
    select g.code into active_code
    from concurso.games g
    where g.phase = 'lobby' and (
      g.owner_id is not null or g.site_subject is not null or g.preview_expires_at > now()
    )
    order by (g.preview_expires_at is null) desc, g.created_at desc, g.id desc
    limit 1;
    return jsonb_build_object('code', active_code);
  end if;

  if operation = 'list' then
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
      from concurso.games g where g.site_subject = site_user
    ), '[]'::jsonb);
  end if;

  if operation = 'create' then
    clean_name := btrim(normalize(display_name, NFC));
    if clean_name is null or char_length(clean_name) not between 2 and 24 or clean_name ~ '[[:cntrl:]]' then
      raise exception 'INVALID_NAME';
    end if;
    loop
      insert into concurso.games (site_subject, presenter_name, code, screen_key)
      values (site_user, clean_name, upper(left(gen_random_uuid()::text, 6)),
        replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
      on conflict (code) do nothing returning * into game;
      exit when found;
    end loop;
    insert into concurso.admin_events (game_id, site_subject, kind)
    values (game.id, site_user, 'game_created');
    return jsonb_build_object('code', game.code, 'screenKey', game.screen_key);
  end if;

  raise exception 'ADMIN_REQUIRED';
end;
$$;

revoke all on function public.navidad_site_presenter(text,text,text,text) from public, anon, authenticated;
grant execute on function public.navidad_site_presenter(text,text,text,text) to anon;

commit;
