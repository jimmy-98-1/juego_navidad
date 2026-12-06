-- Ejecutar desde SQL Editor después de registrar al presentador.
-- Todo lo que crea esta prueba se revierte al terminar.
begin;

do $$
declare
  host_id uuid := (select user_id from concurso.administrators limit 1);
  room jsonb;
  room_code text;
  screen_key text;
  participant_key text;
  result jsonb;
begin
  if host_id is null then raise exception 'Registra primero al presentador'; end if;
  if has_schema_privilege('anon', 'concurso', 'USAGE') or
     has_schema_privilege('authenticated', 'concurso', 'USAGE') or
     has_function_privilege('anon', 'public.navidad_create_game()', 'EXECUTE') or
     not has_function_privilege('authenticated', 'public.navidad_create_game()', 'EXECUTE') or
     not has_function_privilege('anon', 'public.navidad_join(text,text,text,text)', 'EXECUTE') then
    raise exception 'Permisos RPC incorrectos';
  end if;

  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin
    perform public.navidad_create_game();
    raise exception 'Un usuario no autorizado pudo crear una sala';
  exception when raise_exception then
    if sqlerrm <> 'ADMIN_REQUIRED' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub', host_id::text, true);
  room := public.navidad_create_game();
  room_code := room->>'code';
  screen_key := room->>'screenKey';

  begin
    perform public.navidad_tv_state(room_code, repeat('x', 64));
    raise exception 'TV accesible sin autorización';
  exception when raise_exception then
    if sqlerrm <> 'ROOM_NOT_FOUND' then raise; end if;
  end;

  for i in 1..12 loop
    participant_key := lpad(to_hex(i), 64, '0');
    perform public.navidad_join(room_code, participant_key, 'Familiar ' || i, 'reno');
  end loop;
  result := public.navidad_tv_state(room_code, screen_key);
  if jsonb_array_length(result->'players') is distinct from 12 then
    raise exception 'La TV no ve a los 12 participantes';
  end if;
  result := public.navidad_player_state(room_code, lpad('1', 64, '0'));
  if result->>'name' is distinct from 'Familiar 1' then raise exception 'Falló la reconexión'; end if;

  begin
    perform public.navidad_join(room_code, repeat('a', 64), ' FAMILIAR   1 ', 'reno');
    raise exception 'Se aceptó un nombre duplicado';
  exception when raise_exception then
    if sqlerrm <> 'NAME_TAKEN' then raise; end if;
  end;

  update concurso.games set phase = 'closed' where code = room_code;
  begin
    perform public.navidad_join(room_code, repeat('a', 64), 'Invitado', 'reno');
    raise exception 'Se permitió un nuevo participante con la sala cerrada';
  exception when raise_exception then
    if sqlerrm <> 'ROOM_CLOSED' then raise; end if;
  end;
  result := public.navidad_player_state(room_code, lpad('1', 64, '0'));
  if result->>'name' is distinct from 'Familiar 1' then raise exception 'La sala cerrada perdió la sesión'; end if;
end;
$$;

rollback;
select 'OK · permisos, sala, 12 participantes, TV y reconexión' as resultado;
