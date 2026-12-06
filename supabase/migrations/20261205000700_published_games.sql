begin;

alter table concurso.games add column title text not null default 'El Gran Concurso de Navidad'
  check (char_length(btrim(title)) between 1 and 80);
alter table concurso.games add column published_at timestamptz;
alter table concurso.games add column countdown_seconds smallint not null default 5 check (countdown_seconds between 3 and 15);
alter table concurso.games add column reveal_seconds smallint not null default 9 check (reveal_seconds between 3 and 30);
alter table concurso.games add column ranking_seconds smallint not null default 3 check (ranking_seconds between 2 and 20);
alter table concurso.games add column podium_seconds smallint not null default 9 check (podium_seconds between 4 and 45);
update concurso.games set published_at = created_at where owner_id is not null;

alter table concurso.questions add column image_path text;
alter table concurso.questions add column audio_path text;
alter table concurso.questions add column image_seconds smallint not null default 0 check (image_seconds between 0 and 120);
alter table concurso.questions add column audio_seconds smallint not null default 0 check (audio_seconds between 0 and 120);
alter table concurso.questions add column audio_start smallint not null default 0 check (audio_start between 0 and 3600);

alter table concurso.players drop constraint players_avatar_check;
alter table concurso.players add constraint players_avatar_check check (avatar in (
  'duende','santa','galleta','reno','nieve','abuela','pinguino','cascanueces','petirrojo','arbol','oso','regalo','estrella','campana'
));
alter table concurso.players add column avatar_reserved boolean not null default false;
create unique index players_avatar_unique_new on concurso.players(game_id, avatar) where avatar_reserved;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('navidad-media','navidad-media',false,26214400,
  array['image/jpeg','image/png','image/webp','image/gif','image/avif','audio/mpeg','audio/mp4','audio/ogg','audio/wav','audio/x-wav','audio/webm','audio/aac']);

create function public.navidad_owns_media(object_name text, editing boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from concurso.games g join concurso.administrators a on a.user_id = g.owner_id
    where g.owner_id = auth.uid()
      and object_name ~ '^[0-9a-f-]{36}/[A-F0-9]{6}/[0-9a-f-]{36}\.[a-z0-9]+$'
      and split_part(object_name,'/',1) = g.owner_id::text and split_part(object_name,'/',2) = g.code
      and (not editing or g.phase = 'lobby')
  );
$$;
revoke all on function public.navidad_owns_media(text,boolean) from public, anon, authenticated;
grant execute on function public.navidad_owns_media(text,boolean) to authenticated;

create policy navidad_media_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'navidad-media' and public.navidad_owns_media(name,true));
create policy navidad_media_read on storage.objects for select to authenticated
  using (bucket_id = 'navidad-media' and public.navidad_owns_media(name,false));

create or replace function public.navidad_public_lobby()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('code', (
    select case when g.phase = 'lobby' then g.code end from concurso.games g
    where g.owner_id is not null and g.published_at is not null
    order by g.published_at desc, g.id desc limit 1
  ));
$$;

create function public.navidad_available_avatars(room_code text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(distinct p.avatar), '[]'::jsonb)
  from concurso.games g join concurso.players p on p.game_id = g.id
  where g.code=room_code and g.phase='lobby' and (g.published_at is not null or g.preview_expires_at > now());
$$;
revoke all on function public.navidad_available_avatars(text) from public, anon, authenticated;
grant execute on function public.navidad_available_avatars(text) to anon;

create or replace function public.navidad_live_rooms()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare subject uuid := concurso.require_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', g.code, 'screenKey', g.screen_key,
      'phase', g.phase, 'practice', g.practice, 'title', g.title, 'publishedAt', g.published_at,
      'players', concurso.game_display(g)->'players',
      'published', (select count(*) from concurso.questions q where q.game_id = g.id and q.published))
      order by g.created_at desc)
    from concurso.games g where g.owner_id = subject
  ), '[]'::jsonb);
end;
$$;

alter function public.navidad_game_control(text,text,jsonb) set schema concurso;
alter function concurso.navidad_game_control(text,text,jsonb) rename to control_game_base;
revoke all on function concurso.control_game_base(text,text,jsonb) from public, anon, authenticated;

create function public.navidad_game_control(room_code text, operation text, question_data jsonb)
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
       <> (case when g.practice then 4 else 40 end) then raise exception 'QUESTIONS_INCOMPLETE'; end if;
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
    if img is not null and (left(img,length(media_prefix)) <> media_prefix or not exists (
      select 1 from storage.objects f where f.bucket_id='navidad-media' and f.name=img and f.metadata->>'mimetype' like 'image/%'
    )) then raise exception 'INVALID_MEDIA'; end if;
    if sound is not null and (left(sound,length(media_prefix)) <> media_prefix or not exists (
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
revoke all on function public.navidad_game_control(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.navidad_game_control(text,text,jsonb) to authenticated;

create function public.navidad_tv_media(room_code text, screen_key text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('image', case when g.phase='observation' or q.image_seconds=0 then q.image_path end,
    'audio', case when g.phase='question_open' and g.audio_on then q.audio_path end)
  from concurso.games g join concurso.questions q on q.id=g.current_question_id and q.game_id=g.id
  where g.code=room_code and g.screen_key=navidad_tv_media.screen_key
    and g.phase in ('observation','question_open','reveal');
$$;
revoke all on function public.navidad_tv_media(text,text) from public, anon, authenticated;
grant execute on function public.navidad_tv_media(text,text) to anon;

create or replace function public.navidad_join(room_code text, player_key text, display_name text, avatar_choice text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  game concurso.games;
  player concurso.players;
  clean_name text;
  clean_key text;
  key_hash bytea;
begin
  if player_key is null or player_key !~ '^[a-f0-9]{64}$' then raise exception 'NOT_JOINED'; end if;
  key_hash := sha256(convert_to(player_key, 'UTF8'));
  select * into game from concurso.games g where g.code = room_code for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  update concurso.players p set last_seen_at = now()
  where p.game_id = game.id and p.token_hash = key_hash returning * into player;
  if not found then
    if game.phase <> 'lobby' then raise exception 'ROOM_CLOSED'; end if;
    if game.published_at is null and (game.preview_expires_at is null or game.preview_expires_at <= now()) then
      raise exception 'ROOM_NOT_PUBLISHED';
    end if;
    clean_name := btrim(regexp_replace(normalize(display_name, NFC), '[[:space:]]+', ' ', 'g'));
    if clean_name is null or char_length(clean_name) not between 2 and 24 or clean_name ~ '[[:cntrl:]]' then
      raise exception 'INVALID_NAME';
    end if;
    if avatar_choice is null or avatar_choice not in ('duende','santa','galleta','reno','nieve','abuela','pinguino','cascanueces','petirrojo','arbol','oso','regalo') then
      raise exception 'INVALID_AVATAR';
    end if;
    clean_key := lower(normalize(clean_name, NFKC));
    if exists (select 1 from concurso.players p where p.game_id = game.id and p.name_key = clean_key) then
      raise exception 'NAME_TAKEN';
    end if;
    if exists (select 1 from concurso.players p where p.game_id = game.id and p.avatar = avatar_choice) then
      raise exception 'AVATAR_TAKEN';
    end if;
    insert into concurso.players (game_id, token_hash, name, name_key, avatar, avatar_reserved)
    values (game.id, key_hash, clean_name, clean_key, avatar_choice, true) returning * into player;
  end if;
  return jsonb_build_object('name', player.name, 'avatar', player.avatar, 'phase', game.phase);
end;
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
      next_phase := case when following.image_path is not null and following.image_seconds > 0 then 'observation' else 'question_open' end;
      current_id := following.id;
      deadline := server_time + make_interval(secs => case when next_phase='observation' then following.image_seconds else following.duration_seconds end);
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
        next_phase := case when following.image_path is not null and following.image_seconds > 0 then 'observation' else 'question_open' end;
        current_id := following.id;
        deadline := server_time + make_interval(secs => case when next_phase='observation' then following.image_seconds else following.duration_seconds end);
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
        next_phase := case when following.image_path is not null and following.image_seconds > 0 then 'observation' else 'question_open' end;
        current_id := following.id;
        deadline := server_time + make_interval(secs => case when next_phase='observation' then following.image_seconds else following.duration_seconds end);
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
    'practice', g.practice, 'audioOn', g.audio_on, 'title', g.title, 'publishedAt', g.published_at);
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
        'hasImage', q.image_path is not null and q.image_seconds = 0,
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
  return concurso.game_clock(g) || jsonb_build_object(
    'name', p.name, 'avatar', p.avatar, 'ready', p.ready, 'selected', selected);
end;
$$;

notify pgrst, 'reload schema';
commit;
