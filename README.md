# El Gran Concurso de Navidad

Concurso familiar con GitHub Pages para la interfaz y Supabase para las salas y los jugadores.

## Publicar en GitHub Pages

1. En **Settings → Pages**, elige **Deploy from a branch** y selecciona `main` y `/docs`. La dirección es `https://jimmy-98-1.github.io/juego_navidad/`.
2. En Supabase, aplica la migración `20261205000500_public_lobby.sql` después del esquema de salas ya instalado. En **Authentication → Users**, crea y confirma la cuenta con el identificador técnico `jimmy-juego-navidad@example.com` y la contraseña que elija el presentador. Copia el UUID de esa cuenta y habilítala en el SQL Editor.

   ```sql
   insert into concurso.administrators (user_id)
   values ('UUID_DEL_PRESENTADOR'::uuid)
   on conflict do nothing;
   ```

3. Abre el panel del presentador desde la portada e inicia sesión con el nombre **Jimmy** y la contraseña. Al crear la sala, la portada muestra el QR. Los invitados pueden entrar por QR o código.

## Rutas del juego

| Ruta | Uso |
|---|---|
| `/` | QR y código de la sala abierta |
| `?vista=admin` | Acceso del presentador, creación de salas y lista de participantes |
| `?vista=tv&sala=…` | Pantalla de espera con código, dirección y participantes conectados |
| `?sala=…` | Entrada directa por QR, nombre, avatar y recuperación de sesión |

En GitHub Pages el navegador conserva el token de jugador en su almacenamiento local y Postgres guarda su huella. La TV usa el enlace completo generado por el panel, con una clave de lectura en el fragmento. El QR comparte solo el código de sala.

Consulta la documentación de Supabase sobre [claves públicas y privadas](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) y [seguridad de la API](https://supabase.com/docs/guides/database/secure-data).

## Verificación

- `npm.cmd test` ejecuta pruebas HTTP con un servicio simulado. Cubre rutas, una sala con 12 jugadores simultáneos, el presentador, la TV, un invitado adicional, nombres duplicados y recuperación al recargar.
- En una TV con una ventana de al menos 1.000 píxeles de ancho, la lista usa cuatro columnas para que 12 nombres ocupen tres filas. Los navegadores escalonan las consultas periódicas y espacian los reintentos si hay un corte de red.
- `test/supabase.sql` comprueba permisos, persistencia, duplicados, acceso a sala cerrada y reconexión directamente en Supabase. Requiere las migraciones y un presentador registrado. La prueba revierte sus cambios.
- Para la prueba entre dispositivos, usa una ventana nueva o un móvil distinto por participante. Varias pestañas en el mismo navegador comparten la sesión.

## Pendientes por fase

- **Sala y QR.** Validar el flujo en Supabase con dispositivos reales e integrar Supabase Realtime. La TV y el panel se actualizan mediante consultas periódicas.
- **Concurso.** Editor, validación de las 40 preguntas, cuenta atrás, puntuación, transiciones, podios y desempates. Las tablas de preguntas, respuestas y movimientos de puntuación dejan preparada esta extensión. Fotos, música, reglas pendientes del duelo y política de correcciones quedan para las fases correspondientes.
