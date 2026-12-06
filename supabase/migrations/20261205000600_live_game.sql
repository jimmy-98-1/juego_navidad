begin;

alter table concurso.players add column if not exists ready boolean not null default false;
alter table concurso.games add column if not exists current_question_id uuid;
alter table concurso.games add column if not exists paused_from text;
alter table concurso.games add column if not exists paused_remaining interval;
alter table concurso.games add column if not exists practice boolean not null default false;
alter table concurso.games add column if not exists audio_on boolean not null default true;

create or replace function concurso.game_ranking(room uuid)
returns table(player_id uuid, name text, avatar text, points bigint, place bigint)
language sql stable set search_path = ''
as $$
  with totals as (
    select p.id, p.name, p.avatar, coalesce(sum(s.points), 0) as points
    from concurso.players p
    left join concurso.score_events s on s.game_id = p.game_id and s.player_id = p.id
    where p.game_id = room
    group by p.id
  )
  select id, totals.name, totals.avatar, totals.points, rank() over (order by totals.points desc)
  from totals;
$$;

create or replace function concurso.next_game_question(room uuid, current_id uuid)
returns concurso.questions
language sql stable set search_path = ''
as $$
  select q.* from concurso.questions q
  join concurso.game_questions schedule on schedule.game_id = q.game_id and schedule.question_id = q.id
  left join concurso.questions prev on prev.id = current_id
  where q.game_id = room and (current_id is null or (q.category_id, q.position) > (prev.category_id, prev.position))
  order by q.category_id, q.position limit 1
$$;

create or replace function concurso.advance_game(room uuid)
returns concurso.games
language plpgsql set search_path = ''
as $$
declare
  g concurso.games;
  following concurso.questions;
  current_category smallint;
  next_phase text;
  deadline timestamptz;
  current_id uuid;
  server_time timestamptz;
begin
  select * into g from concurso.games where id = room;
  if g.phase_ends_at is null or g.phase_ends_at > clock_timestamp() then return g; end if;
  select * into g from concurso.games where id = room for update;
  server_time := clock_timestamp();
  if g.phase_ends_at is null or g.phase_ends_at > server_time then return g; end if;
  current_id := g.current_question_id;
  select * into following from concurso.next_game_question(g.id, current_id);
  case g.phase
    when 'countdown' then
      next_phase := 'question_open';
      current_id := following.id;
      deadline := server_time + make_interval(secs => following.duration_seconds);
    when 'question_open' then
      insert into concurso.score_events (game_id, player_id, event_key, points)
      select g.id, a.player_id, 'question:' || current_id::text, schedule.points
      from concurso.answers a
      join concurso.questions q on q.id = a.question_id and q.game_id = a.game_id
      join concurso.game_questions schedule on schedule.game_id = a.game_id and schedule.question_id = a.question_id
      where a.game_id = g.id and a.question_id = current_id and a.choice = q.correct_option
      on conflict do nothing;
      next_phase := 'reveal';
      deadline := server_time + interval '9 seconds';
    when 'reveal' then
      next_phase := 'ranking';
      deadline := server_time + interval '3 seconds';
    when 'ranking' then
      select category_id into current_category from concurso.questions where id = current_id;
      if following.id is not null and following.category_id = current_category then
        next_phase := 'question_open';
        current_id := following.id;
        deadline := server_time + make_interval(secs => following.duration_seconds);
      elsif not g.practice and exists (
        select 1 from concurso.game_ranking(g.id) r group by r.points having count(*) > 1
      ) then
        next_phase := 'tie_pending';
      else
        next_phase := 'category_podium';
        deadline := server_time + interval '9 seconds';
      end if;
    when 'category_podium' then
      if following.id is null then
        next_phase := 'final_podium';
      else
        next_phase := 'question_open';
        current_id := following.id;
        deadline := server_time + make_interval(secs => following.duration_seconds);
      end if;
    else return g;
  end case;
  update concurso.games set phase = next_phase, phase_ends_at = deadline, current_question_id = current_id
  where id = room returning * into g;
  return g;
end;
$$;

create or replace function concurso.game_clock(g concurso.games)
returns jsonb language sql set search_path = ''
as $$
  select jsonb_build_object('phase', g.phase, 'questionId', g.current_question_id,
    'remainingMs', greatest(0, extract(epoch from (g.phase_ends_at - clock_timestamp())) * 1000),
    'practice', g.practice, 'audioOn', g.audio_on);
$$;

create or replace function concurso.game_display(g concurso.games)
returns jsonb language sql set search_path = ''
as $$
  select concurso.game_clock(g) || jsonb_build_object(
    'code', g.code,
    'players', coalesce((
      select jsonb_agg(jsonb_build_object('name', p.name, 'avatar', p.avatar, 'ready', p.ready,
        'online', p.last_seen_at > now() - interval '20 seconds') order by p.joined_at, p.id)
      from concurso.players p where p.game_id = g.id
    ), '[]'::jsonb),
    'question', (
      select jsonb_build_object('prompt', q.prompt, 'position', q.position, 'category', c.title, 'points', s.points,
        'options', jsonb_build_array(q.option_a, q.option_b, q.option_c, q.option_d),
        'correct', case when g.phase = 'reveal' then q.correct_option end)
      from concurso.questions q
      join concurso.categories c on c.id = q.category_id
      join concurso.game_questions s on s.game_id = q.game_id and s.question_id = q.id
      where q.id = g.current_question_id and g.phase in ('question_open', 'reveal')
    ),
    'votes', case when g.phase = 'reveal' then coalesce((
      select jsonb_object_agg(t.choice, t.total) from (
        select a.choice, count(*) as total from concurso.answers a
        where a.game_id = g.id and a.question_id = g.current_question_id group by a.choice
      ) t
    ), '{}'::jsonb) end,
    'ranking', case when g.phase in ('ranking', 'category_podium', 'final_podium', 'tie_pending') then (
      select jsonb_agg(jsonb_build_object('place', r.place, 'name', r.name, 'avatar', r.avatar, 'points', r.points)
        order by r.place, r.name, r.player_id)
      from concurso.game_ranking(g.id) r
    ) end
  );
$$;

create or replace function public.navidad_live_player(
  room_code text, player_key text, operation text, ready_value boolean, answer_choice text, question_key uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  g concurso.games;
  p concurso.players;
  selected text;
begin
  if player_key is null or player_key !~ '^[a-f0-9]{64}$' then raise exception 'NOT_JOINED'; end if;
  select * into g from concurso.games where code = room_code;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  select * into p from concurso.players where game_id = g.id and token_hash = sha256(convert_to(player_key, 'UTF8'));
  if not found then
    if g.phase <> 'lobby' then raise exception 'ROOM_CLOSED'; end if;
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
    on conflict (game_id, question_id, player_id) do update set choice = excluded.choice, updated_at = excluded.updated_at;
  elsif operation is distinct from 'state' then raise exception 'INVALID_ACTION';
  end if;
  if p.last_seen_at < now() - interval '4 seconds' then
    update concurso.players set last_seen_at = now() where id = p.id and last_seen_at < now() - interval '4 seconds';
  end if;
  select choice into selected from concurso.answers
  where game_id = g.id and question_id = g.current_question_id and player_id = p.id;
  return concurso.game_clock(g) || jsonb_build_object(
    'name', p.name, 'avatar', p.avatar, 'ready', p.ready, 'selected', selected);
end;
$$;

create or replace function public.navidad_live_tv(room_code text, screen_key text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare g concurso.games;
begin
  select * into g from concurso.games r where r.code = room_code and r.screen_key = navidad_live_tv.screen_key;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  g := concurso.advance_game(g.id);
  return concurso.game_display(g);
end;
$$;

create or replace function public.navidad_live_rooms()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare subject uuid := concurso.require_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', g.code, 'screenKey', g.screen_key,
      'phase', g.phase, 'practice', g.practice, 'players', concurso.game_display(g)->'players',
      'published', (select count(*) from concurso.questions q where q.game_id = g.id and q.published))
      order by g.created_at desc)
    from concurso.games g where g.owner_id = subject
  ), '[]'::jsonb);
end;
$$;

create or replace function public.navidad_game_control(room_code text, operation text, question_data jsonb)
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
      if (select count(*) from concurso.questions where game_id = g.id and published)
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

create or replace function public.navidad_public_lobby()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('code', (
    select case when g.phase = 'lobby' then g.code end from concurso.games g
    where g.owner_id is not null order by g.created_at desc, g.id desc limit 1
  ));
$$;

revoke all on function public.navidad_live_player(text,text,text,boolean,text,uuid), public.navidad_live_tv(text,text),
  public.navidad_live_rooms(), public.navidad_game_control(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.navidad_live_player(text,text,text,boolean,text,uuid), public.navidad_live_tv(text,text) to anon;
grant execute on function public.navidad_live_rooms(), public.navidad_game_control(text,text,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
