begin;

create or replace function public.navidad_public_lobby()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('code', (
    select g.code
    from concurso.games g
    where g.phase = 'lobby' and g.owner_id is not null
    order by g.created_at desc, g.id desc
    limit 1
  ));
$$;

revoke all on function public.navidad_public_lobby() from public, anon, authenticated;
grant execute on function public.navidad_public_lobby() to anon;

commit;
