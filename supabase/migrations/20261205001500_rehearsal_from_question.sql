begin;

create function public.navidad_publish_rehearsal_from(room_code text, from_category integer, from_position integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  source concurso.games;
  created jsonb;
  copy_id uuid;
begin
  select * into source from concurso.games g
    where g.code=room_code and g.owner_id=subject and g.deleted_at is null for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if source.phase<>'lobby' or source.archived_at is not null or source.rehearsal_of is not null
    then raise exception 'INVALID_ACTION'; end if;
  if (from_category is not null or from_position is not null)
     and (coalesce(from_category,0) not between 1 and 4 or coalesce(from_position,0) not between 1 and 10)
    then raise exception 'INVALID_QUESTION'; end if;
  if not exists (select 1 from concurso.questions q where q.game_id=source.id and q.published
      and (from_category is null or (q.category_id=from_category and q.position=from_position)))
    then raise exception 'REHEARSAL_EMPTY'; end if;

  created := public.navidad_create_game();
  update concurso.games set rehearsal_of=source.id, title=source.title, audio_on=source.audio_on,
    published_at=clock_timestamp(), countdown_seconds=source.countdown_seconds, reveal_seconds=source.reveal_seconds,
    ranking_seconds=source.ranking_seconds, podium_seconds=source.podium_seconds,
    tie_observation_seconds=source.tie_observation_seconds, tie_answer_seconds=source.tie_answer_seconds, duel_seconds=source.duel_seconds
  where code=created->>'code' returning id into copy_id;

  insert into concurso.questions(game_id,category_id,position,prompt,option_a,option_b,option_c,option_d,correct_option,
    media_path,media_type,duration_seconds,published,image_path,audio_path,image_seconds,audio_seconds,audio_start)
  select copy_id,category_id,position,prompt,option_a,option_b,option_c,option_d,correct_option,
    media_path,media_type,duration_seconds,true,image_path,audio_path,image_seconds,audio_seconds,audio_start
  from concurso.questions where game_id=source.id and published
    and (from_category is null or (category_id, position) >= (from_category, from_position));
  insert into concurso.admin_events(game_id,actor_id,kind) values(copy_id,subject,'rehearsal_published');
  return created;
end;
$$;
revoke all on function public.navidad_publish_rehearsal_from(text,integer,integer) from public,anon,authenticated;
grant execute on function public.navidad_publish_rehearsal_from(text,integer,integer) to authenticated;

create or replace function public.navidad_publish_rehearsal(room_code text)
returns jsonb language sql security definer set search_path = ''
as $$
  select public.navidad_publish_rehearsal_from(room_code,null,null);
$$;

notify pgrst,'reload schema';
commit;
