# El Gran Concurso de Navidad

Concurso familiar con GitHub Pages para la interfaz y Supabase para las salas y los jugadores.

## Publicar en GitHub Pages

1. En **Settings → Pages**, elige **Deploy from a branch** y selecciona `main` y `/docs`. La dirección es `https://jimmy-98-1.github.io/juego_navidad/`.
2. Usa la cuenta existente de Supabase Auth del presentador. Registra su UUID en `concurso.administrators` si todavía no figura. La función `navidad-presenter-login` vincula **Jimmy** con el correo y UUID de esa cuenta mediante la configuración del servidor. Para otro despliegue, define `NAVIDAD_PRESENTER_UID` y `NAVIDAD_PRESENTER_EMAIL` en los secretos de la función. El correo personal queda fuera del repositorio y de la interfaz.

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

- **Partida en directo.** Aplica `20261205000600_live_game.sql` después de la migración de la sala pública. Abre **Control de partida** para preparar las preguntas o cárgala con cuatro preguntas de prueba. En cada móvil responde a **¿Estás listo?**. Cuando todos estén conectados y hayan pulsado **Sí**, el presentador puede empezar.
- **Prueba y concurso.** La prueba usa cuatro preguntas de cultura general, con puntos 100, 75, 50 y 25. Para el concurso se necesitan las 40 preguntas. Cada categoría reparte 675 puntos. Se puede guardar un borrador de texto y publicar la pregunta cuando esté completa.
- **Sincronización.** La TV, los móviles y el panel consultan el estado de Supabase periódicamente. El reloj, los plazos, la puntuación y los cambios de fase son responsabilidad de Postgres. Para que la cuenta atrás se oiga, pulsa **Activar sonido en esta TV** en ese navegador.
- **Pendientes.** Integrar Realtime, subir fotos y audio privados, implementar la selección y ejecución de desempates, y acordar reglas de saltos, correcciones y edición en directo. En el concurso oficial, un empate al cerrar una categoría deja la partida en espera del desempate.
