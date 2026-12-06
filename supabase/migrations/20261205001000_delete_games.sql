begin;

alter table concurso.games add column deleted_at timestamptz;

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
    from concurso.games g where g.owner_id=subject and g.deleted_at is null
  ),'[]'::jsonb);
end;
$$;

create function public.navidad_delete_game(room_code text, screen_key text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  room concurso.games;
begin
  select g.* into room from concurso.games g
    where g.code=room_code and g.owner_id=subject and g.screen_key=navidad_delete_game.screen_key
      and g.deleted_at is null
    for update;
  if not found then return jsonb_build_object('deleted',false); end if;
  if room.phase not in ('lobby','final_podium') then raise exception 'GAME_IN_PROGRESS'; end if;

  update concurso.games set deleted_at=clock_timestamp(), phase='deleted', published_at=null,
    preview_expires_at=null, phase_ends_at=null,
    screen_key=replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','')
    where id=room.id;
  insert into concurso.admin_events(game_id,actor_id,kind) values(room.id,subject,'delete');
  return jsonb_build_object('deleted',true);
end;
$$;
revoke all on function public.navidad_delete_game(text,text) from public,anon,authenticated;
grant execute on function public.navidad_delete_game(text,text) to authenticated;

alter function public.navidad_game_control(text,text,jsonb) set schema concurso;
alter function concurso.navidad_game_control(text,text,jsonb) rename to control_archiving;
revoke all on function concurso.control_archiving(text,text,jsonb) from public,anon,authenticated;
create function public.navidad_game_control(room_code text,operation text,question_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from concurso.games g where g.code=room_code and g.deleted_at is not null) then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  return concurso.control_archiving(room_code,operation,question_data);
end;
$$;
revoke all on function public.navidad_game_control(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.navidad_game_control(text,text,jsonb) to authenticated;

alter function public.navidad_live_player(text,text,text,boolean,text,uuid) set schema concurso;
alter function concurso.navidad_live_player(text,text,text,boolean,text,uuid) rename to live_tiebreak_player;
revoke all on function concurso.live_tiebreak_player(text,text,text,boolean,text,uuid) from public,anon,authenticated;
create function public.navidad_live_player(room_code text,player_key text,operation text,ready_value boolean,
  answer_choice text,question_key uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from concurso.games g where g.code=room_code and g.deleted_at is not null) then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  return concurso.live_tiebreak_player(room_code,player_key,operation,ready_value,answer_choice,question_key);
end;
$$;
revoke all on function public.navidad_live_player(text,text,text,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.navidad_live_player(text,text,text,boolean,text,uuid) to anon;

create or replace function public.navidad_owns_media(object_name text, editing boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from concurso.games g join concurso.administrators a on a.user_id=g.owner_id
    where g.owner_id=auth.uid() and g.deleted_at is null
      and split_part(object_name,'/',1)=g.owner_id::text and split_part(object_name,'/',2)=g.code
      and (not editing or g.phase='lobby')
  );
$$;

notify pgrst,'reload schema';
commit;
