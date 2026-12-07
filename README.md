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

3. Abre el panel del presentador e inicia sesión con el nombre **Jimmy** y la contraseña. Crea y configura una sala. Al publicarla, la portada muestra su QR. También puedes compartir el QR o enlace de esa sala desde **Control de partida**.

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

## Preparar y presentar la partida

- **Preguntas.** El editor tiene diez posiciones por categoría de cultura general, familia, memoria visual y música ecuatoriana. Cada posición admite cuatro respuestas, la correcta y un tiempo de respuesta. Guarda cada pregunta y márcala como lista para incluirla. Para probar con otra sala, puedes cargar cuatro preguntas de ejemplo.
- **Fotos y audio.** Las preguntas admiten fotos y clips privados de hasta 25 MiB por archivo. La foto aparece junto a la pregunta y puede permanecer hasta el cierre u ocultarse antes. El audio arranca automáticamente tras cinco segundos de lectura, desde el punto del archivo que elijas. Se corta al cerrar la pregunta o al alcanzar el límite configurado. Al abrir la TV, pulsa **Activar sonido en esta TV** una vez.
- **Sala.** Publica la sala cuando esté lista. Pueden entrar hasta doce personas, cada una con un avatar distinto. Cuando todos estén conectados y hayan pulsado **Sí**, el presentador puede empezar. Cada jugador fija su respuesta con la primera pulsación registrada. Las salas archivadas conservan sus preguntas y resultados y se pueden recuperar desde el panel.
- **Clasificación y desempates.** La TV muestra los resultados y la clasificación, con podios por categoría y al final. Cuando una categoría acaba en empate, el presentador elige un minijuego por grupo. Si persiste el empate, el juego lanza automáticamente un duelo relámpago.
- **Backend.** Aplica las migraciones de `supabase/migrations` en orden en una instalación nueva. Despliega `navidad-tv-media` con su verificación de clave de TV y ajusta el origen de GitHub Pages si cambia el alojamiento. Esta función accede a los archivos privados de la pregunta activa mediante enlaces temporales.

En **Control de partida**, la vista previa de TV refleja el formulario según escribes. Puedes elegir un momento de la partida o ensayar la secuencia con los tiempos de la configuración actual. Desde el panel puedes borrar un borrador, una sala archivada o una partida terminada tras confirmar su nombre y código. El borrado cierra los enlaces y oculta la sala y sus datos en el juego. La base conserva el registro para soporte.

**Publicar prueba** crea otra sala con las preguntas guardadas y marcadas como listas, a partir de una. Tiene su propio enlace y QR. **STOP · Detener prueba** para la sesión. **Volver al inicio** regresa a la sala de espera con el mismo QR y un marcador nuevo. **Configurar prueba** despublica esa sala para editarla. Pulsa **Publicar sala** para volver a abrir el acceso. Los jugadores conectados vuelven a marcar que están listos.

En cada pregunta, **Ensayar aquí** abre la simulación privada desde esa pantalla. **Publicar prueba desde aquí** crea una sala con QR propio e incluye las preguntas listas desde la seleccionada. La **Revisión antes de publicar** enlaza las preguntas pendientes y señala posibles archivos multimedia que faltan.
