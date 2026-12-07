begin;

alter table concurso.games add column rehearsal_of uuid references concurso.games(id);

create or replace function concurso.game_clock(g concurso.games)
returns jsonb language sql set search_path = ''
as $$
  select jsonb_build_object('phase', g.phase, 'questionId', g.current_question_id,
    'remainingMs', greatest(0, extract(epoch from (g.phase_ends_at - clock_timestamp())) * 1000),
    'practice', g.practice, 'rehearsal', g.rehearsal_of is not null, 'audioOn', g.audio_on, 'title', g.title, 'publishedAt', g.published_at);
$$;

create or replace function public.navidad_public_lobby()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('code', (
    select g.code from concurso.games g
    where g.owner_id is not null and g.phase='lobby' and g.published_at is not null and g.archived_at is null and g.rehearsal_of is null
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
      'practice',g.practice,'rehearsal',g.rehearsal_of is not null,'title',g.title,'publishedAt',g.published_at,'archivedAt',g.archived_at,
      'players',concurso.game_display(g)->'players',
      'published',(select count(*) from concurso.questions q where q.game_id=g.id and q.published))
      order by (g.archived_at is not null),g.created_at desc)
    from concurso.games g where g.owner_id=subject and g.deleted_at is null
  ),'[]'::jsonb);
end;
$$;

create or replace function concurso.control_game_base(room_code text, operation text, question_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  g concurso.games;
  fields record;
  publish_question boolean;
  now_at timestamptz;
begin
  if operation = 'state' then
    select * into g from concurso.games where code = room_code and owner_id = subject;
  else
    select * into g from concurso.games where code = room_code and owner_id = subject for update;
  end if;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  g := concurso.advance_game(g.id);
  now_at := clock_timestamp();
  case operation
    when 'state' then null;
    when 'practice' then
      if g.phase <> 'lobby' or exists (select 1 from concurso.questions where game_id = g.id) then
        raise exception 'QUESTIONS_LOCKED';
      end if;
      insert into concurso.questions (game_id, category_id, position, prompt, option_a, option_b, option_c, option_d, correct_option, published)
      values
        (g.id,1,1,'¿Cuál es la capital de Ecuador?','Quito','Lima','Bogotá','Madrid','A',true),
        (g.id,1,2,'¿Cuántos lados tiene un hexágono?','Cinco','Seis','Siete','Ocho','B',true),
        (g.id,1,3,'¿Cuál es el océano más grande?','Atlántico','Índico','Pacífico','Ártico','C',true),
        (g.id,1,4,'¿Cuántos minutos hay en una hora?','Treinta','Cuarenta','Cincuenta','Sesenta','D',true);
      update concurso.games set practice = true where id = g.id returning * into g;
    when 'save_question' then
      if g.phase <> 'lobby' or g.practice or g.rehearsal_of is not null then raise exception 'QUESTIONS_LOCKED'; end if;
      select * into fields from jsonb_to_record(question_data) as form(category smallint, position smallint,
        prompt text, a text, b text, c text, d text, correct text, published boolean);
      publish_question := coalesce(fields.published, false);
      if fields.category is null or fields.category not between 1 and 4 or fields.position is null or fields.position not between 1 and 10
         or (publish_question and (coalesce(btrim(fields.prompt), '') = '' or coalesce(btrim(fields.a), '') = ''
           or coalesce(btrim(fields.b), '') = '' or coalesce(btrim(fields.c), '') = '' or coalesce(btrim(fields.d), '') = ''
           or fields.correct is null or fields.correct not in ('A','B','C','D'))) then
        raise exception 'INVALID_QUESTION';
      end if;
      insert into concurso.questions (game_id, category_id, position, prompt, option_a, option_b, option_c, option_d, correct_option, published)
      values (g.id,fields.category,fields.position,fields.prompt,fields.a,fields.b,fields.c,fields.d,nullif(fields.correct,''),publish_question)
      on conflict (game_id, category_id, position) do update set
        prompt=excluded.prompt, option_a=excluded.option_a, option_b=excluded.option_b, option_c=excluded.option_c,
        option_d=excluded.option_d, correct_option=excluded.correct_option,published=excluded.published;
    when 'start' then
      if g.phase <> 'lobby' then raise exception 'ROOM_CLOSED'; end if;
      if not exists (select 1 from concurso.players where game_id = g.id) or exists (
        select 1 from concurso.players where game_id = g.id and (not ready or last_seen_at <= now_at - interval '20 seconds')
      ) then raise exception 'PLAYERS_NOT_READY'; end if;
      if g.rehearsal_of is null and (select count(*) from concurso.questions where game_id = g.id and published)
          <> (case when g.practice then 4 else 40 end) then raise exception 'QUESTIONS_INCOMPLETE'; end if;
      insert into concurso.game_questions (game_id, question_id, points)
      select g.id, shuffled.id,
        (case when g.practice then (array[100,75,50,25])[shuffled.slot]
          else (array[100,100,100,75,75,75,50,50,25,25])[shuffled.slot] end)::smallint
      from (
        select id, row_number() over (partition by category_id order by random())::integer as slot
        from concurso.questions where game_id = g.id and published
      ) shuffled;
      update concurso.games set phase = 'countdown', phase_ends_at = now_at + interval '5 seconds'
      where id = g.id returning * into g;
    when 'pause' then
      if g.phase_ends_at is null then raise exception 'INVALID_ACTION'; end if;
      update concurso.games set paused_from = phase, paused_remaining = greatest(interval '0', phase_ends_at - now_at),
        phase = 'paused', phase_ends_at = null where id = g.id returning * into g;
    when 'resume' then
      if g.phase <> 'paused' or g.paused_from is null then raise exception 'INVALID_ACTION'; end if;
      update concurso.games set phase = paused_from, phase_ends_at = now_at + paused_remaining,
        paused_from = null, paused_remaining = null where id = g.id returning * into g;
    when 'audio' then
      update concurso.games set audio_on = not audio_on where id = g.id returning * into g;
    else raise exception 'INVALID_ACTION';
  end case;
  if operation <> 'state' then
    insert into concurso.admin_events (game_id, actor_id, kind) values (g.id, subject, operation);
  end if;
  return concurso.game_display(g) || jsonb_build_object('screenKey', g.screen_key, 'questions', coalesce((
    select jsonb_agg(jsonb_build_object('category', q.category_id, 'position', q.position, 'prompt', q.prompt,
      'a', q.option_a, 'b', q.option_b, 'c', q.option_c, 'd', q.option_d, 'correct', q.correct_option,
      'published', q.published) order by q.category_id, q.position)
    from concurso.questions q where q.game_id = g.id
  ), '[]'::jsonb));
end;
$$;

create function public.navidad_publish_rehearsal(room_code text)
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
  if not exists (select 1 from concurso.questions q where q.game_id=source.id and q.published)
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
  from concurso.questions where game_id=source.id and published;
  insert into concurso.admin_events(game_id,actor_id,kind) values(copy_id,subject,'rehearsal_published');
  return created;
end;
$$;
revoke all on function public.navidad_publish_rehearsal(text) from public,anon,authenticated;
grant execute on function public.navidad_publish_rehearsal(text) to authenticated;

notify pgrst,'reload schema';
commit;
