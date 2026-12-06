begin;

alter table concurso.games alter column owner_id drop not null;
alter table concurso.games add column preview_expires_at timestamptz;
alter table concurso.games add constraint games_owner_or_preview
  check ((owner_id is null) = (preview_expires_at is not null));

create function concurso.guard_preview_join()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1 from concurso.games g
    where g.id = new.game_id and g.preview_expires_at <= now()
  ) then
    raise exception 'ROOM_CLOSED';
  end if;
  return new;
end;
$$;

create trigger guard_preview_join
before insert or update of last_seen_at on concurso.players
for each row execute function concurso.guard_preview_join();

commit;
