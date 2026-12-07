begin;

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
    when 'stop_rehearsal' then
      if g.rehearsal_of is null and not g.practice then raise exception 'INVALID_ACTION'; end if;
      if g.phase <> 'stopped' then
        if g.phase in ('lobby','final_podium') then raise exception 'INVALID_ACTION'; end if;
        update concurso.games set phase='stopped', phase_ends_at=null, published_at=null, preview_expires_at=null,
          paused_from=null, paused_remaining=null where id=g.id returning * into g;
      else
        operation := 'state';
      end if;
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

create or replace function concurso.live_quiz_player(
  room_code text, player_key text, operation text, ready_value boolean, answer_choice text, question_key uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  g concurso.games;
  p concurso.players;
  selected text;
  result jsonb;
begin
  if player_key is null or player_key !~ '^[a-f0-9]{64}$' then raise exception 'NOT_JOINED'; end if;
  select * into g from concurso.games where code = room_code;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  select * into p from concurso.players where game_id = g.id and token_hash = sha256(convert_to(player_key, 'UTF8'));
  if not found then
    if g.phase <> 'lobby' then raise exception 'ROOM_CLOSED'; end if;
    if g.published_at is null and (g.preview_expires_at is null or g.preview_expires_at <= now()) then raise exception 'ROOM_NOT_PUBLISHED'; end if;
    raise exception 'NOT_JOINED';
  end if;
  if operation in ('ready', 'answer') then
    select * into g from concurso.games where id = g.id for update;
  end if;
  g := concurso.advance_game(g.id);
  if operation = 'ready' then
    if g.phase <> 'lobby' or ready_value is null then raise exception 'ROOM_CLOSED'; end if;
    update concurso.players set ready = ready_value, last_seen_at = now() where id = p.id returning * into p;
  elsif operation = 'answer' then
    if g.phase <> 'question_open' or g.phase_ends_at <= clock_timestamp()
       or question_key is distinct from g.current_question_id or not p.ready then
      raise exception 'ANSWER_CLOSED';
    end if;
    if answer_choice is null or answer_choice not in ('A','B','C','D') then raise exception 'INVALID_ANSWER'; end if;
    insert into concurso.answers (game_id, question_id, player_id, choice, updated_at)
    values (g.id, question_key, p.id, answer_choice, clock_timestamp())
    on conflict (game_id, question_id, player_id) do nothing;
    if not found and not exists (
      select 1 from concurso.answers a where a.game_id=g.id and a.question_id=question_key
      and a.player_id=p.id and a.choice=answer_choice
    ) then raise exception 'ANSWER_LOCKED'; end if;
  elsif operation is distinct from 'state' then raise exception 'INVALID_ACTION';
  end if;
  if p.last_seen_at < now() - interval '4 seconds' then
    update concurso.players set last_seen_at = now() where id = p.id and last_seen_at < now() - interval '4 seconds';
  end if;
  select choice into selected from concurso.answers
  where game_id = g.id and question_id = g.current_question_id and player_id = p.id;
  if g.phase in ('reveal','ranking') then
    select jsonb_build_object(
      'status', case when selected is null then 'unanswered'
        when selected=q.correct_option then 'correct' else 'incorrect' end,
      'points', case when selected=q.correct_option then scheduled.points else 0 end)
    into result from concurso.questions q
    join concurso.game_questions scheduled on scheduled.question_id=q.id and scheduled.game_id=q.game_id
    where q.game_id=g.id and q.id=g.current_question_id;
  end if;
  return concurso.game_clock(g) || jsonb_build_object(
    'name', p.name, 'avatar', p.avatar, 'ready', p.ready, 'selected', selected, 'answerResult', result);
end;
$$;

create or replace function public.navidad_delete_game(room_code text, screen_key text)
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
  if room.phase not in ('lobby','final_podium','stopped') then raise exception 'GAME_IN_PROGRESS'; end if;

  update concurso.games set deleted_at=clock_timestamp(), phase='deleted', published_at=null,
    preview_expires_at=null, phase_ends_at=null,
    screen_key=replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','')
    where id=room.id;
  insert into concurso.admin_events(game_id,actor_id,kind) values(room.id,subject,'delete');
  return jsonb_build_object('deleted',true);
end;
$$;

create or replace function public.navidad_tv_media(room_code text, screen_key text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('image', case when g.phase='observation' or q.image_seconds=0
      or (g.phase='question_open' and g.phase_ends_at - make_interval(secs => q.duration_seconds - q.image_seconds) > statement_timestamp()) then q.image_path end,
    'audio', case when g.phase='question_open' and g.audio_on and q.duration_seconds>5
      and g.phase_ends_at - make_interval(secs => q.duration_seconds - least(q.duration_seconds, 5 + coalesce(nullif(q.audio_seconds,0), q.duration_seconds))) > statement_timestamp() then q.audio_path end)
  from concurso.games g join concurso.questions q on q.id=g.current_question_id and q.game_id=g.id
  where g.code=room_code and g.screen_key=navidad_tv_media.screen_key
    and g.phase in ('observation','question_open');
$$;

notify pgrst,'reload schema';
commit;
