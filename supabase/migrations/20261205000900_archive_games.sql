begin;

alter table concurso.games add column archived_at timestamptz;

create or replace function public.navidad_public_lobby()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('code', (
    select g.code from concurso.games g
    where g.owner_id is not null and g.phase='lobby' and g.published_at is not null and g.archived_at is null
    order by g.published_at desc, g.id desc limit 1
  ));
$$;

create or replace function public.navidad_live_rooms()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare subject uuid := concurso.require_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('code',g.code,'screenKey',g.screen_key,'phase',g.phase,
      'practice',g.practice,'title',g.title,'publishedAt',g.published_at,'archivedAt',g.archived_at,
      'players',concurso.game_display(g)->'players',
      'published',(select count(*) from concurso.questions q where q.game_id=g.id and q.published))
      order by (g.archived_at is not null),g.created_at desc)
    from concurso.games g where g.owner_id=subject
  ),'[]'::jsonb);
end;
$$;

alter function public.navidad_game_control(text,text,jsonb) set schema concurso;
alter function concurso.navidad_game_control(text,text,jsonb) rename to control_tiebreaks;
revoke all on function concurso.control_tiebreaks(text,text,jsonb) from public,anon,authenticated;

create function public.navidad_game_control(room_code text,operation text,question_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  g concurso.games;
begin
  if operation='state' then
    select * into g from concurso.games where code=room_code and owner_id=subject;
  else
    select * into g from concurso.games where code=room_code and owner_id=subject for update;
  end if;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if operation in ('archive','restore') then
    if g.phase not in ('lobby','final_podium') then raise exception 'INVALID_ACTION'; end if;
    if (operation='archive') <> (g.archived_at is not null) then
      update concurso.games set archived_at=case when operation='archive' then clock_timestamp() end,
        published_at=null,preview_expires_at=null where id=g.id returning * into g;
      insert into concurso.admin_events(game_id,actor_id,kind) values(g.id,subject,operation);
    end if;
    operation := 'state';
  elsif g.archived_at is not null and operation<>'state' then
    raise exception 'ROOM_ARCHIVED';
  end if;
  return concurso.control_tiebreaks(room_code,operation,question_data) || jsonb_build_object('archivedAt',g.archived_at);
end;
$$;
revoke all on function public.navidad_game_control(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.navidad_game_control(text,text,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
