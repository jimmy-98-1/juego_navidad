begin;

create or replace function concurso.advance_quiz_base(room uuid)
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
    when 'observation' then
      next_phase := 'question_open';
      deadline := server_time + make_interval(secs => (select duration_seconds from concurso.questions where id=current_id));
    when 'question_open' then
      insert into concurso.score_events (game_id, player_id, event_key, points)
      select g.id, a.player_id, 'question:' || current_id::text, schedule.points
      from concurso.answers a
      join concurso.questions q on q.id = a.question_id and q.game_id = a.game_id
      join concurso.game_questions schedule on schedule.game_id = a.game_id and schedule.question_id = a.question_id
      where a.game_id = g.id and a.question_id = current_id and a.choice = q.correct_option
      on conflict do nothing;
      next_phase := 'reveal';
      deadline := server_time + make_interval(secs => g.reveal_seconds);
    when 'reveal' then
      next_phase := 'ranking';
      deadline := server_time + make_interval(secs => g.ranking_seconds);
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
        deadline := server_time + make_interval(secs => g.podium_seconds);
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

create or replace function concurso.quiz_display_base(g concurso.games)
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
        'hasImage', q.image_path is not null and (g.phase='question_open' or q.image_seconds=0),
        'imageSeconds', q.image_seconds,
        'hasAudio', q.audio_path is not null and g.audio_on and g.phase = 'question_open',
        'duration', q.duration_seconds, 'audioSeconds', q.audio_seconds, 'audioStart', q.audio_start,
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

create or replace function public.navidad_tv_media(room_code text, screen_key text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('image', case when g.phase='observation' or q.image_seconds=0
      or (g.phase='question_open' and g.phase_ends_at - make_interval(secs => q.duration_seconds - q.image_seconds) > statement_timestamp()) then q.image_path end,
    'audio', case when g.phase='question_open' and g.audio_on
      and g.phase_ends_at - make_interval(secs => q.duration_seconds - least(q.duration_seconds,coalesce(nullif(q.audio_seconds,0),q.duration_seconds))) > statement_timestamp() then q.audio_path end)
  from concurso.games g join concurso.questions q on q.id=g.current_question_id and q.game_id=g.id
  where g.code=room_code and g.screen_key=navidad_tv_media.screen_key
    and g.phase in ('observation','question_open','reveal');
$$;

notify pgrst,'reload schema';
commit;
