-- Ejecutar después de 20261205000300_preview_room.sql.
with room as (
  insert into concurso.games (code, screen_key, preview_expires_at)
  values (
    upper(left(gen_random_uuid()::text, 6)),
    replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
    now() + interval '90 minutes'
  )
  returning code, screen_key, preview_expires_at
)
select code as codigo,
       'https://gran-concurso-de-navidad.byjim98.chatgpt.site/tv?sala=' || code || '#' || screen_key as enlace_tv,
       preview_expires_at as cierre_de_acceso
from room;
