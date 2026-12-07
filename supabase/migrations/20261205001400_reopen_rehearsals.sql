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
      if g.phase <> 'lobby' or g.practice then raise exception 'QUESTIONS_LOCKED'; end if;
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
      if (select count(*) from concurso.questions where game_id=g.id and published)
          not between (case when g.rehearsal_of is not null then 1 when g.practice then 4 else 40 end)
            and (case when g.practice then 4 else 40 end) then raise exception 'QUESTIONS_INCOMPLETE'; end if;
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

create or replace function concurso.control_published_game(room_code text, operation text, question_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  g concurso.games;
  detail jsonb;
  options record;
  media_prefix text;
  img text;
  sound text;
begin
  if operation = 'state' then
    select * into g from concurso.games where code=room_code and owner_id=subject;
  else
    select * into g from concurso.games where code=room_code and owner_id=subject for update;
  end if;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  if operation in ('settings','publish','unpublish','save_question') and g.phase <> 'lobby' then
    raise exception 'QUESTIONS_LOCKED';
  end if;
  if operation in ('settings','save_question') and g.rehearsal_of is not null and g.published_at is not null then
    raise exception 'QUESTIONS_LOCKED';
  end if;
  if operation = 'start' and g.published_at is null then raise exception 'ROOM_NOT_PUBLISHED'; end if;

  if operation = 'settings' then
    select * into options from jsonb_to_record(question_data) as form(title text, countdown integer,
      reveal integer, ranking integer, podium integer);
    if options.title is null or char_length(btrim(options.title)) not between 1 and 80
      or coalesce(options.countdown,0) not between 3 and 15 or coalesce(options.reveal,0) not between 3 and 30
      or coalesce(options.ranking,0) not between 2 and 20 or coalesce(options.podium,0) not between 4 and 45 then
      raise exception 'INVALID_SETTINGS';
    end if;
    update concurso.games set title=btrim(options.title), countdown_seconds=options.countdown,
      reveal_seconds=options.reveal, ranking_seconds=options.ranking, podium_seconds=options.podium
    where id=g.id;
  elsif operation = 'publish' then
    if (select count(*) from concurso.questions q where q.game_id=g.id and q.published)
       not between (case when g.rehearsal_of is not null then 1 when g.practice then 4 else 40 end)
         and (case when g.practice then 4 else 40 end) then raise exception 'QUESTIONS_INCOMPLETE'; end if;
    update concurso.games set published_at=coalesce(published_at,clock_timestamp()) where id=g.id;
  elsif operation = 'unpublish' then
    update concurso.games set published_at=null where id=g.id;
  elsif operation = 'save_question' then
    select * into options from jsonb_to_record(question_data) as form(category smallint, position smallint,
      response_seconds integer, image_seconds integer, audio_seconds integer, audio_start integer,
      image_path text, audio_path text);
    img := nullif(options.image_path,'');
    sound := nullif(options.audio_path,'');
    media_prefix := subject::text || '/' || g.code || '/';
    if coalesce(options.response_seconds,20) not between 5 and 120 or coalesce(options.image_seconds,0) not between 0 and 120
      or coalesce(options.audio_seconds,0) not between 0 and 120 or coalesce(options.audio_start,0) not between 0 and 3600 then
      raise exception 'INVALID_SETTINGS';
    end if;
    if img is not null and ((left(img,length(media_prefix)) <> media_prefix
      and not (g.rehearsal_of is not null and exists (
        select 1 from concurso.questions q where q.game_id=g.id and q.category_id=options.category
          and q.position=options.position and q.image_path=img
      ))) or not exists (
      select 1 from storage.objects f where f.bucket_id='navidad-media' and f.name=img and f.metadata->>'mimetype' like 'image/%'
    )) then raise exception 'INVALID_MEDIA'; end if;
    if sound is not null and ((left(sound,length(media_prefix)) <> media_prefix
      and not (g.rehearsal_of is not null and exists (
        select 1 from concurso.questions q where q.game_id=g.id and q.category_id=options.category
          and q.position=options.position and q.audio_path=sound
      ))) or not exists (
      select 1 from storage.objects f where f.bucket_id='navidad-media' and f.name=sound and f.metadata->>'mimetype' like 'audio/%'
    )) then raise exception 'INVALID_MEDIA'; end if;
    perform concurso.control_game_base(room_code,operation,question_data);
    update concurso.questions set duration_seconds=coalesce(options.response_seconds,20),
      image_path=img, audio_path=sound, image_seconds=case when img is null then 0 else coalesce(options.image_seconds,0) end,
      audio_seconds=case when sound is null then 0 else coalesce(options.audio_seconds,0) end,
      audio_start=case when sound is null then 0 else coalesce(options.audio_start,0) end
    where game_id=g.id and category_id=options.category and position=options.position;
  else
    perform concurso.control_game_base(room_code,operation,question_data);
    if operation = 'start' then
      update concurso.games set phase_ends_at=clock_timestamp()+make_interval(secs=>g.countdown_seconds) where id=g.id;
    end if;
  end if;

  if operation in ('settings','publish','unpublish') then
    insert into concurso.admin_events(game_id,actor_id,kind) values(g.id,subject,operation);
  end if;
  detail := concurso.control_game_base(room_code,'state',null);
  select * into g from concurso.games where id=g.id;
  return detail || jsonb_build_object('title',g.title,'publishedAt',g.published_at,
    'countdown',g.countdown_seconds,'reveal',g.reveal_seconds,'rankingSeconds',g.ranking_seconds,'podium',g.podium_seconds,
    'questions',coalesce((
      select jsonb_agg(j.entry || jsonb_build_object('responseSeconds',q.duration_seconds,'imagePath',q.image_path,
        'audioPath',q.audio_path,'imageSeconds',q.image_seconds,'audioSeconds',q.audio_seconds,'audioStart',q.audio_start)
        order by q.category_id,q.position)
      from jsonb_array_elements(detail->'questions') as j(entry)
      join concurso.questions q on q.game_id=g.id and q.category_id=(j.entry->>'category')::smallint
        and q.position=(j.entry->>'position')::smallint
    ),'[]'::jsonb));
end;
$$;

create or replace function public.navidad_owns_media(object_name text, editing boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from concurso.games g join concurso.administrators a on a.user_id=g.owner_id
    where g.owner_id=auth.uid() and g.deleted_at is null
      and (
        (split_part(object_name,'/',1)=g.owner_id::text and split_part(object_name,'/',2)=g.code
           and (not editing or g.phase='lobby'))
        or (not editing and g.rehearsal_of is not null and exists (
          select 1 from concurso.questions q where q.game_id=g.id and object_name in (q.image_path,q.audio_path)
        ))
      )
  );
$$;

create or replace function public.navidad_live_rooms()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare subject uuid := concurso.require_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('code',g.code,'screenKey',g.screen_key,'phase',g.phase,
      'practice',g.practice,'rehearsal',g.rehearsal_of is not null,'title',g.title,'publishedAt',g.published_at,'archivedAt',g.archived_at,
      'players',coalesce((
        select jsonb_agg(jsonb_build_object('name',p.name,'avatar',p.avatar,'ready',p.ready,
          'online',p.last_seen_at>now()-interval '20 seconds') order by p.joined_at,p.id)
        from concurso.players p where p.game_id=g.id
      ),'[]'::jsonb),
      'published',(select count(*) from concurso.questions q where q.game_id=g.id and q.published))
      order by (g.archived_at is not null),g.created_at desc)
    from concurso.games g where g.owner_id=subject and g.deleted_at is null
  ),'[]'::jsonb);
end;
$$;

create function public.navidad_reopen_rehearsal(room_code text, edit_settings boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  previous_room concurso.games;
  next_id uuid;
  retained_code text;
  archive_identity text;
begin
  select * into previous_room from concurso.games g
    where g.code=room_code and g.owner_id=subject and g.deleted_at is null for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if previous_room.phase='lobby' and previous_room.rehearsal_of is not null then
    return public.navidad_game_control(room_code,'state',null);
  end if;
  if previous_room.phase<>'stopped' or (previous_room.rehearsal_of is null and not previous_room.practice)
    then raise exception 'INVALID_ACTION'; end if;

  -- Move the completed run aside before reusing its public identity.
  loop
    archive_identity := upper(left(gen_random_uuid()::text,6));
    exit when not exists (select 1 from concurso.games g where g.code=archive_identity);
  end loop;
  retained_code := previous_room.code;
  update concurso.games set code=archive_identity,
    screen_key=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''), deleted_at=clock_timestamp()
  where id=previous_room.id;

  insert into concurso.games(owner_id,code,screen_key,title,published_at,audio_on,rehearsal_of,
    countdown_seconds,reveal_seconds,ranking_seconds,podium_seconds,tie_observation_seconds,tie_answer_seconds,duel_seconds)
  values(subject,retained_code,previous_room.screen_key,previous_room.title,
    case when not coalesce(edit_settings,false) then clock_timestamp() end,previous_room.audio_on,
    coalesce(previous_room.rehearsal_of,previous_room.id),previous_room.countdown_seconds,previous_room.reveal_seconds,
    previous_room.ranking_seconds,previous_room.podium_seconds,previous_room.tie_observation_seconds,
    previous_room.tie_answer_seconds,previous_room.duel_seconds)
  returning id into next_id;

  insert into concurso.questions(game_id,category_id,position,prompt,option_a,option_b,option_c,option_d,correct_option,
    media_path,media_type,duration_seconds,published,image_path,audio_path,image_seconds,audio_seconds,audio_start)
  select next_id,category_id,position,prompt,option_a,option_b,option_c,option_d,correct_option,
    media_path,media_type,duration_seconds,published,image_path,audio_path,image_seconds,audio_seconds,audio_start
  from concurso.questions where game_id=previous_room.id;
  insert into concurso.players(game_id,token_hash,name,name_key,avatar,joined_at,last_seen_at,ready)
  select next_id,token_hash,name,name_key,avatar,joined_at,last_seen_at,false
  from concurso.players where game_id=previous_room.id and last_seen_at>clock_timestamp()-interval '20 seconds';
  insert into concurso.admin_events(game_id,actor_id,kind) values(next_id,subject,'rehearsal_reopened');
  return public.navidad_game_control(retained_code,'state',null);
exception when unique_violation then
  raise exception 'REHEARSAL_RETRY';
end;
$$;
revoke all on function public.navidad_reopen_rehearsal(text,boolean) from public,anon,authenticated;
grant execute on function public.navidad_reopen_rehearsal(text,boolean) to authenticated;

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
    if g.rehearsal_of is not null and g.published_at is null then raise exception 'ROOM_NOT_PUBLISHED'; end if;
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

notify pgrst,'reload schema';
commit;
