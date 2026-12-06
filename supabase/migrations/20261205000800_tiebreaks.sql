begin;

alter table concurso.games add column tie_group_id uuid;
alter table concurso.games add column tie_round_id uuid;
alter table concurso.games add column tie_observation_seconds smallint not null default 8 check (tie_observation_seconds between 3 and 30);
alter table concurso.games add column tie_answer_seconds smallint not null default 15 check (tie_answer_seconds between 5 and 45);
alter table concurso.games add column duel_seconds smallint not null default 8 check (duel_seconds between 3 and 30);

create table concurso.tie_groups (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references concurso.games(id) on delete cascade,
  category_id smallint not null references concurso.categories(id),
  ordinal integer not null,
  members uuid[] not null check (cardinality(members) >= 2),
  first_candidates uuid[],
  second_candidates uuid[],
  first_id uuid,
  second_id uuid,
  unique(game_id, category_id, ordinal)
);
create table concurso.tie_rounds (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references concurso.tie_groups(id) on delete cascade,
  mode text not null check (mode in ('differences','missing','duel')),
  eligible uuid[] not null,
  first_board text[] not null,
  second_board text[],
  labels text[] not null,
  correct smallint not null check (correct between 1 and 4)
);
create table concurso.tie_answers (
  round_id uuid not null references concurso.tie_rounds(id) on delete cascade,
  player_id uuid not null references concurso.players(id),
  choice smallint not null check (choice between 1 and 4),
  primary key(round_id, player_id)
);
alter table concurso.tie_groups enable row level security;
alter table concurso.tie_rounds enable row level security;
alter table concurso.tie_answers enable row level security;

create function concurso.tie_make_round(g concurso.games, mode text, eligible uuid[])
returns concurso.games language plpgsql set search_path = ''
as $$
declare
  symbols text[] := array['🎄','🎁','🧤','🦌','⛄','❄️','🔔','🍪','🕯️'];
  board_one text[];
  board_two text[];
  answer_labels text[] := array['1','2','3','4'];
  answer smallint := (1 + floor(random()*4))::smallint;
  offset_index integer;
  changes integer[];
  added_round uuid;
  next_phase text := 'tie_open';
  seconds integer := g.tie_answer_seconds;
begin
  if mode = 'differences' then
    select array_agg(symbols[1 + floor(random()*cardinality(symbols))::int]) into board_one from generate_series(1,9);
    board_two := board_one;
    select array(select i from generate_series(1,9) i order by random() limit answer) into changes;
    foreach offset_index in array changes loop
      board_two[offset_index] := symbols[1 + array_position(symbols,board_one[offset_index]) % cardinality(symbols)];
    end loop;
  elsif mode = 'missing' then
    select array(select x from unnest(symbols) x order by random()) into board_one;
    answer_labels := board_one[1:4];
    board_two := board_one;
    board_two[answer] := '·';
    next_phase := 'tie_observation';
    seconds := g.tie_observation_seconds;
  elsif mode = 'duel' then
    select array(select value from (
      select case when i <= answer then '⭐' else symbols[1 + floor(random()*cardinality(symbols))::int] end as value
      from generate_series(1,12) i
    ) icons order by random()) into board_one;
    next_phase := 'tie_duel';
    seconds := g.duel_seconds;
  else raise exception 'INVALID_ACTION';
  end if;
  insert into concurso.tie_rounds(group_id,mode,eligible,first_board,second_board,labels,correct)
  values(g.tie_group_id,mode,eligible,board_one,board_two,answer_labels,answer)
  returning id into added_round;
  update concurso.games set tie_round_id=added_round,phase=next_phase,
    phase_ends_at=clock_timestamp()+make_interval(secs=>seconds)
    where id=g.id returning * into g;
  return g;
end;
$$;

create function concurso.tie_next_award(g concurso.games)
returns concurso.games language plpgsql set search_path = ''
as $$
declare
  current_group concurso.tie_groups;
  candidates uuid[];
begin
  select * into current_group from concurso.tie_groups where id=g.tie_group_id;
  if current_group.first_id is null then
    candidates := current_group.first_candidates;
  elsif current_group.second_id is null then
    candidates := array_remove(current_group.second_candidates,current_group.first_id);
    if cardinality(candidates)=1 then
      update concurso.tie_groups set second_id=candidates[1] where id=current_group.id returning * into current_group;
    end if;
  end if;
  if current_group.first_id is not null and current_group.second_id is not null then
    insert into concurso.score_events(game_id,player_id,event_key,points)
    select g.id,member,'tie:' || current_group.id::text,
      case when member=current_group.first_id then 50 when member=current_group.second_id then 25 else 5 end
    from unnest(current_group.members) member on conflict do nothing;
    update concurso.games set phase='tie_result',phase_ends_at=clock_timestamp()+make_interval(secs=>g.reveal_seconds)
    where id=g.id returning * into g;
    return g;
  end if;
  return concurso.tie_make_round(g,'duel',candidates);
end;
$$;

create function concurso.tie_finish_main(g concurso.games)
returns concurso.games language plpgsql set search_path = ''
as $$
declare
  current_round concurso.tie_rounds;
  best uuid[];
  next_best uuid[];
begin
  select * into current_round from concurso.tie_rounds where id=g.tie_round_id;
  with by_player as (
    select member as id, case
      when a.choice is null then 100
      when current_round.mode='differences' then abs(a.choice-current_round.correct)
      when a.choice=current_round.correct then 0 else 1 end as distance
    from unnest(current_round.eligible) member
    left join concurso.tie_answers a on a.round_id=current_round.id and a.player_id=member
  ), ranked as (
    select id,dense_rank() over (order by distance) as tier from by_player
  )
  select array_agg(id order by id) filter (where tier=1),
         array_agg(id order by id) filter (where tier=2)
    into best,next_best from ranked;
  update concurso.tie_groups set first_candidates=best,
    second_candidates=case when cardinality(best)>1 then best else next_best end,
    first_id=case when cardinality(best)=1 then best[1] end
  where id=g.tie_group_id;
  return concurso.tie_next_award(g);
end;
$$;

alter function concurso.advance_game(uuid) rename to advance_quiz_base;

create function concurso.advance_game(room uuid)
returns concurso.games language plpgsql set search_path = ''
as $$
declare
  g concurso.games;
  category smallint;
  next_group uuid;
begin
  g := concurso.advance_quiz_base(room);
  if g.phase='tie_pending' and g.tie_group_id is null then
    select * into g from concurso.games where id=room for update;
    if g.phase <> 'tie_pending' or g.tie_group_id is not null then return g; end if;
    select q.category_id into category from concurso.questions q where q.id=g.current_question_id;
    insert into concurso.tie_groups (game_id,category_id,ordinal,members)
      select g.id,category,row_number() over(order by r.points desc), array_agg(r.player_id order by r.player_id)
      from concurso.game_ranking(g.id) r group by r.points having count(*)>1
      on conflict do nothing;
    select id into next_group from concurso.tie_groups where game_id=g.id and category_id=category order by ordinal limit 1;
    update concurso.games set tie_group_id=next_group,tie_round_id=null where id=g.id returning * into g;
    return g;
  end if;
  if g.phase not in ('tie_observation','tie_open','tie_duel','tie_result')
    or g.phase_ends_at is null or g.phase_ends_at>clock_timestamp() then return g; end if;
  select * into g from concurso.games where id=room for update;
  if g.phase_ends_at is null or g.phase_ends_at>clock_timestamp() then return g; end if;
  case g.phase
    when 'tie_observation' then
      update concurso.games set phase='tie_open',phase_ends_at=clock_timestamp()+make_interval(secs=>g.tie_answer_seconds)
      where id=g.id returning * into g;
    when 'tie_open' then
      g := concurso.tie_finish_main(g);
    when 'tie_duel' then
      g := concurso.tie_next_award(g);
    when 'tie_result' then
      select upcoming.id into next_group from concurso.tie_groups active
      join concurso.tie_groups upcoming on upcoming.game_id=active.game_id and upcoming.category_id=active.category_id
        and upcoming.ordinal=active.ordinal+1 where active.id=g.tie_group_id;
      update concurso.games set tie_group_id=next_group,tie_round_id=null,
        phase=case when next_group is null then 'category_podium' else 'tie_pending' end,
        phase_ends_at=case when next_group is null then clock_timestamp()+make_interval(secs=>g.podium_seconds) end
      where id=g.id returning * into g;
    else null;
  end case;
  return g;
end;
$$;

create function concurso.tie_display(g concurso.games)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'group', t.ordinal, 'mode',r.mode,
    'board', case when g.phase='tie_observation' or r.mode in ('duel','differences') then r.first_board
      when r.mode='missing' and g.phase='tie_open' then r.second_board end,
    'board2', case when r.mode='differences' then r.second_board end,
    'labels', case when g.phase in ('tie_open','tie_duel') then r.labels end,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('name',p.name,'avatar',p.avatar,
        'award',case when g.phase='tie_result' then case when p.id=t.first_id then 50 when p.id=t.second_id then 25 else 5 end end)
        order by case when p.id=t.first_id then 1 when p.id=t.second_id then 2 else 3 end,p.name)
      from concurso.players p where p.id=any(coalesce(r.eligible,t.members)) or (g.phase='tie_result' and p.id=any(t.members))
    ),'[]'::jsonb)
  )
  from concurso.tie_groups t left join concurso.tie_rounds r on r.id=g.tie_round_id
  where t.id=g.tie_group_id;
$$;

alter function concurso.game_display(concurso.games) rename to quiz_display_base;
create function concurso.game_display(g concurso.games)
returns jsonb language sql set search_path = ''
as $$
  select concurso.quiz_display_base(g) || jsonb_build_object('tie',concurso.tie_display(g));
$$;

alter function public.navidad_game_control(text,text,jsonb) set schema concurso;
alter function concurso.navidad_game_control(text,text,jsonb) rename to control_published_game;
revoke all on function concurso.control_published_game(text,text,jsonb) from public, anon, authenticated;

create function public.navidad_game_control(room_code text, operation text, question_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  subject uuid := concurso.require_admin();
  g concurso.games;
  detail jsonb;
  selected_mode text := question_data->>'mode';
  setup record;
begin
  if operation in ('tie_start','settings') then
    select * into g from concurso.games where code=room_code and owner_id=subject for update;
    if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  end if;
  if operation='tie_start' then
    g := concurso.advance_game(g.id);
    if g.phase<>'tie_pending' or g.tie_group_id is null or selected_mode is null
      or selected_mode not in ('differences','missing') then raise exception 'INVALID_ACTION'; end if;
    g := concurso.tie_make_round(g,selected_mode,(select members from concurso.tie_groups where id=g.tie_group_id));
    insert into concurso.admin_events(game_id,actor_id,kind) values(g.id,subject,'tie_start');
    detail := concurso.control_published_game(room_code,'state',null);
  else
    detail := concurso.control_published_game(room_code,operation,question_data);
    if operation='settings' then
      select * into setup from jsonb_to_record(question_data) as form(tie_observation integer,tie_answer integer,duel integer);
      if coalesce(setup.tie_observation,g.tie_observation_seconds) not between 3 and 30
         or coalesce(setup.tie_answer,g.tie_answer_seconds) not between 5 and 45
         or coalesce(setup.duel,g.duel_seconds) not between 3 and 30 then raise exception 'INVALID_SETTINGS'; end if;
      update concurso.games set tie_observation_seconds=coalesce(setup.tie_observation,tie_observation_seconds),
        tie_answer_seconds=coalesce(setup.tie_answer,tie_answer_seconds),duel_seconds=coalesce(setup.duel,duel_seconds) where id=g.id;
    end if;
  end if;
  select * into g from concurso.games where code=room_code and owner_id=subject;
  return detail || jsonb_build_object('tie',concurso.tie_display(g),'tieObservation',g.tie_observation_seconds,
    'tieAnswer',g.tie_answer_seconds,'duel',g.duel_seconds);
end;
$$;
revoke all on function public.navidad_game_control(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.navidad_game_control(text,text,jsonb) to authenticated;

alter function public.navidad_live_player(text,text,text,boolean,text,uuid) set schema concurso;
alter function concurso.navidad_live_player(text,text,text,boolean,text,uuid) rename to live_quiz_player;
revoke all on function concurso.live_quiz_player(text,text,text,boolean,text,uuid) from public, anon, authenticated;

create function public.navidad_live_player(room_code text,player_key text,operation text,ready_value boolean,
  answer_choice text,question_key uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  g concurso.games;
  contestant uuid;
  current_round concurso.tie_rounds;
  moved jsonb;
  chosen smallint;
  previous_choice smallint;
  eligible boolean;
begin
  if operation = 'tie_answer' then
    select * into g from concurso.games where code=room_code for update;
    if not found then raise exception 'ROOM_NOT_FOUND'; end if;
    g := concurso.advance_game(g.id);
    select p.id into contestant from concurso.players p
      where p.game_id=g.id and p.token_hash=sha256(convert_to(player_key,'UTF8'));
    if contestant is null then raise exception 'NOT_JOINED'; end if;
    select * into current_round from concurso.tie_rounds where id=g.tie_round_id;
    if g.phase not in ('tie_open','tie_duel') or g.phase_ends_at<=clock_timestamp()
      or question_key is distinct from g.tie_round_id or not (contestant=any(current_round.eligible)) then
      raise exception 'ANSWER_CLOSED';
    end if;
    chosen := array_position(array['A','B','C','D'],answer_choice);
    if chosen is null then raise exception 'INVALID_ANSWER'; end if;
    insert into concurso.tie_answers values(current_round.id,contestant,chosen) on conflict do nothing;
    if not found then
      select choice into previous_choice from concurso.tie_answers where round_id=current_round.id and player_id=contestant;
      if previous_choice<>chosen then raise exception 'ANSWER_LOCKED'; end if;
    elsif g.phase='tie_duel' and chosen=current_round.correct then
      update concurso.tie_groups set first_id=coalesce(first_id,contestant),
        second_id=case when first_id is not null then contestant else second_id end where id=g.tie_group_id;
      g := concurso.tie_next_award(g);
    end if;
    moved := concurso.live_quiz_player(room_code,player_key,'state',null,null,null);
  else
    moved := concurso.live_quiz_player(room_code,player_key,operation,ready_value,answer_choice,question_key);
  end if;
  select * into g from concurso.games where code=room_code;
  if g.tie_round_id is null or g.phase not in ('tie_observation','tie_open','tie_duel') then return moved; end if;
  select p.id into contestant from concurso.players p
    where p.game_id=g.id and p.token_hash=sha256(convert_to(player_key,'UTF8'));
  select * into current_round from concurso.tie_rounds where id=g.tie_round_id;
  eligible := contestant=any(current_round.eligible);
  select choice into previous_choice from concurso.tie_answers where round_id=g.tie_round_id and player_id=contestant;
  return moved || jsonb_build_object('tieRoundId',g.tie_round_id,'tieEligible',eligible,
    'selected',(array['A','B','C','D'])[previous_choice]);
end;
$$;
revoke all on function public.navidad_live_player(text,text,text,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.navidad_live_player(text,text,text,boolean,text,uuid) to anon;

notify pgrst,'reload schema';
commit;
