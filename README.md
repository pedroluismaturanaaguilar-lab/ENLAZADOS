# Plataforma de Citas — v7 (seguridad, juegos en solitario, temporadas)

Verificada antes de entregarla: **138 comprobaciones automáticas** del servidor (seguridad, producción, regresión, juegos,
en vivo) y **37 de la interfaz**, todas en verde, con 0 errores y 0 vulnerabilidades en las librerías.

## Qué hay de nuevo

1. **🔒 Seguridad automática** (detalle en `SEGURIDAD.md`): contraseñas fuertes obligatorias, bloqueo por intentos, sesiones que se
   invalidan al cambiar la contraseña, cédula cifrada, archivos verificados, comprobantes privados, https obligatorio en producción,
   límites contra abuso, el servidor no arranca con llaves débiles… y **`render.yaml`** para publicar en Render con todo activado.
2. **🤖 Juegos en modo solitario:** en 🎮 Juegos → "Jugar contra la máquina": Triqui, Dominó y Mayor carta, con niveles
   Fácil / Normal / Difícil (el Triqui difícil juega perfecto: no se le puede ganar). Sin apuestas ni monedas.
3. **🁫 Fichas de dominó con puntos**, como las de verdad (ya no muestran números).
4. **🎨 Temporadas:** Admin → 🎨 Temporada. Eliges Navidad, Año Nuevo, Halloween, Amor y Amistad, Día de la Madre, Día del Padre
   o 20 de Julio, y **todos los usuarios** (también en la pantalla de inicio de sesión) ven detalles decorativos al instante
   (nieve y luces, calabazas y murciélagos, corazoncitos…), sin cambiar el diseño. Hay modo **Automático** (según la fecha) y cada
   persona puede desactivarlo en Ajustes → Apariencia. Para agregar una celebración nueva basta añadirla en
   `src/services/temporadas.js` y `public/js/temporadas.js`.
5. **Correcciones que encontró la revisión:** al darle doble clic a "Iniciar transmisión" se creaban transmisiones duplicadas; los
   archivos con formato no permitido daban "error del servidor" en vez de un mensaje claro.

## Cómo actualizar (en tu computador)

```
docker compose down
docker compose build --no-cache
docker compose up
```

- Tus datos se conservan (la base se actualiza sola). Abre el sitio en incógnito o con Ctrl+F5.
- **Contraseñas:** ahora se exigen letras + números y se rechazan las comunes. Las cuentas que ya existían siguen entrando igual.
- Cambia `JWT_SECRET` y `DATA_ENCRYPTION_KEY` en tu `.env` por textos largos (el servidor avisa si siguen de ejemplo).
- Para publicar en Render, sigue los pasos de `SEGURIDAD.md`.

## (Versiones anteriores)
## Cómo actualizar (no pierdes datos)

```
docker compose down
docker compose build --no-cache
docker compose up
```

Abre el sitio en incógnito o con Ctrl+F5. Las tablas nuevas se crean solas al arrancar.

## 🔍 La falla que encontré en la revisión (y otras)

1. **Una sola petición con un identificador mal escrito (por ejemplo `/api/perfil/abc`) tumbaba TODO el servidor.**
   Cualquier usuario, o alguien curioseando, podía hacerlo. Al caerse se cortaban sesiones, videollamadas,
   chats en vivo y partidas. Ahora los errores se atrapan: responden "Identificador inválido" y el servidor sigue vivo.
   Lo probé con 33 rutas con id inválido y 240 eventos de socket con datos basura.
2. **La página no cargaba (o salía sin estilos) al abrirla desde otro celular por `http://192.168.x.x:3001`**:
   la política de seguridad forzaba `https`. Corregido.
3. **Quien olvidaba la contraseña no podía volver a entrar.** Ahora en Admin → Usuarios hay
   **🔑 Restablecer contraseña**: te da una temporal (se muestra una sola vez), la persona entra con ella y el sistema
   la obliga a elegir una nueva (el servidor no la deja usar nada más hasta cambiarla).
4. **Textos con HTML** (nombres, comentarios, descripciones) se insertaban sin proteger: ahora se muestran como texto.
5. **Versiones viejas pegadas en el navegador**: el sitio ahora siempre busca primero la versión nueva.
6. **Límite de intentos de inicio de sesión compartido:** detrás de un proxy/túnel todos los usuarios compartían el mismo
   contador; ahora cuenta por persona.
7. Mensajes claros cuando la cámara no está disponible (casi siempre por falta de `https`).

## ⚠️ Para que videollamadas y En vivo funcionen con otras personas

- **Cámara y micrófono solo funcionan en `https://` o en `localhost`.** Si otra persona abre la página por
  `http://192.168…`, la página carga pero el navegador le bloquea la cámara. Para probar con amigos fuera de tu casa
  necesitas publicarla con https (un túnel como Cloudflare Tunnel/ngrok, o subirla a Render).
- **Entre redes distintas (datos móviles ↔ WiFi) hace falta un servidor TURN.** Sin él, algunas llamadas no conectan.
  Cuando tengas uno, pon `TURN_URL`, `TURN_USER` y `TURN_PASS` en `.env` (ver `.env.example`).
- Cambia `JWT_SECRET` en `.env` por un texto largo y secreto (si no, el servidor lo avisa al arrancar).

## 🔴 En vivo

Menú **🔴 En vivo** → título (opcional) → **Iniciar transmisión**. Los espectadores pulsan **▶ Ver**.
- **❤️ Me gusta**: aparecen corazones flotando. Cada 50 corazones (con tope por persona) = 1 moneda para quien transmite,
  hasta 5 monedas por transmisión.
- **🎁 Regalos**: 🌹 Rosa (1), 🍫 Chocolate (2), 🧸 Peluche (3), 💍 Anillo (5), 💎 Diamante (10). Quien envía paga con sus monedas
  y quien transmite recibe el 100 % (configurable), con un límite diario de 200 monedas por regalos.
- Comentarios en vivo, **Seguir**, **Reportar** y **Salir**. Desde el admin (🔴 En vivo y juegos) puedes **finalizar** una transmisión.
- Regla hombre↔mujer: solo ven tu transmisión personas del sexo opuesto.
- **Límite honesto:** hasta **8 espectadores** a la vez (conexión directa con tu cámara). Para transmisiones grandes se necesita
  un servidor de video (se puede agregar después).

## 💰 Ganar dinero

Muestra seguidores, monedas ganadas por regalos / corazones / juegos y los regalos recibidos. La sección
**Recompensas por seguidores** aparece como **"Próximamente"** (pendiente, como pediste).

## 🎮 Juegos

Menú **🎮 Juegos** → elige juego → (apuesta) → **🎮 Invitar** a un amigo conectado. Le llega la invitación al instante.
- **❌⭕ Triqui** y **🁫 Dominó**: se puede apostar monedas.
- **🃏 Mayor carta**: es de **suerte**, por eso **no permite apuestas** (solo diversión).
- **Apuestas:** al empezar se **retiene** la apuesta de los dos; el ganador se lleva el pozo; en empate se devuelve.
  Máximo 5 monedas por apuesta (configurable). Si alguien abandona o se desconecta más de 45 s, pierde. Si el servidor se
  reinicia con partidas abiertas, **se devuelven las apuestas**. Todo queda registrado en el historial de monedas.
- Admin → Configuración: `apuestas_habilitadas` (1/0), `apuesta_maxima`, `comision_juegos_porcentaje`, `segundos_abandono_partida`.

## ⚖️ Importante antes de abrirlo al público

Como las monedas se **compran con dinero**, apostarlas entre usuarios y (más adelante) convertirlas en dinero puede estar
regulado como juego de azar o apuestas en Colombia (Coljuegos). Te recomiendo consultarlo con un abogado **antes** de habilitar el
retiro de dinero. Si quieres, puedes apagar las apuestas con `apuestas_habilitadas = 0` y dejar los juegos solo por diversión.

## (Versiones anteriores)
## Cómo actualizar (¡esta vez NO pierdes tus datos!)

El esquema de la base de datos ahora se actualiza **solo** al arrancar, así que no hace falta `down -v`:

```
docker compose down
docker compose build --no-cache
docker compose up
```

(Tus usuarios, amigos y mensajes se conservan. Si prefieres empezar de cero, usa `docker compose down -v`.)
Después abre el sitio en una ventana de incógnito o con Ctrl+F5 para no ver archivos viejos.

## Lo nuevo en esta versión

1. **Chat con tus amigos a la izquierda, automático.** En Chat aparecen todos tus amigos (aunque aún no hayan
   escrito), con punto 🟢/⚪ de conexión. Cuando alguien te agrega, o tú agregas a alguien, aparece en esa lista
   **al instante** ("Quiere ser tu amigo" / "Solicitud enviada"), y pasa a "Amigo" apenas se acepta. Sin recargar.
2. **Notificaciones de mensajes.** Cuando te escriben:
   - sale un **aviso emergente** con el nombre y el mensaje (con sonido suave; si tienes la pestaña en segundo
     plano y aceptas el permiso del navegador, también aviso del sistema),
   - el botón **Chat** del menú muestra un **contador rojo** de mensajes sin leer (y el título de la pestaña),
   - la persona aparece **arriba en la lista** con su contador.
   También llega aviso emergente cuando te envían una solicitud de amistad o te la aceptan; el botón **Amigos**
   muestra cuántas solicitudes tienes pendientes.
3. **Regla hombre ↔ mujer estricta en TODO.** Un hombre solo ve mujeres y una mujer solo ve hombres en: Conocer,
   Sugerencias, Personas conectadas, perfiles, mural, solicitudes de amistad, chat y videollamada aleatoria
   (dos hombres buscando llamada nunca se conectan). Quien eligió "Otro" solo coincide con "Otro". El sexo ya
   **no se puede cambiar desde Ajustes** (si no, se podría esquivar la regla).
4. **Fotos opcionales en el registro** (hasta 3). Si no las subes, las agregas luego en Ajustes.
5. **📰 Mural de publicaciones (en Inicio, arriba).** Ahí se suben **fotos y videos cortos** (hasta 1 minuto)
   con un texto opcional. Duran **24 horas** y se borran solos. Cada publicación admite **me gusta** y
   **comentarios**. **Recompensa:** al llegar a 6 me gusta el autor gana 3 monedas (una sola vez por publicación;
   no se puede dar me gusta a la propia). En el admin hay una sección **📰 Publicaciones** para eliminar las que
   incumplan las reglas, y los números (me gusta necesarios, monedas, horas, duración del video) se cambian en
   Configuración sin tocar código.

## Dónde subir publicaciones

Inicio → arriba, cuadro **"📰 Mural"** → escribe un texto (opcional) → **📷 Elegir foto o video** → **Publicar**.

## Notas honestas

- El límite de 1 minuto para videos se revisa en el navegador (y hay un tope de 40 MB por archivo en el servidor).
- La recompensa es **por publicación** (6 me gusta en una misma publicación = 3 monedas). Si prefieres que cuenten
  los me gusta acumulados entre todas tus publicaciones, dímelo y lo cambio.
- Siguen pendientes: promociones, temporadas (Navidad/Halloween), Lugares con Google Maps (necesita API key) y
  pago automático con Wompi.

## (Versión anterior) Lo que se corrigió

1. **"Pedro se ve a sí mismo" (Inicio/Amigos/Sugerencias)**: las consultas del servidor ya excluían a la
   propia persona; el problema era que el navegador guardaba **una sola sesión para todas las pestañas**, y al
   entrar Maribel en otra pestaña, la de Pedro seguía mostrando "Pedro" pero pidiendo datos como Maribel.
   Ahora **cada pestaña tiene su propia sesión**: puedes probar Pedro y Maribel en dos pestañas del mismo navegador.
2. **Estado "en línea" real**: antes se calculaba por la última conexión (5 min), así que alguien conectado
   más de 5 min aparecía como desconectado. Ahora se basa en la conexión real (Socket.IO).
3. **Inicio**: nueva sección "Personas conectadas ahora" (todas, no solo amigos).
4. **Texto invisible** en Monedas/Ajustes: arreglado (texto oscuro sobre fondo claro).
5. **Ajustes** muestra y guarda: nombre, cédula (privada, nadie más la ve), sexo, departamento, ciudad, municipio, barrio.
6. **Suspender / bloquear / eliminar** ahora tienen efecto **inmediato** (antes la persona podía seguir usando la
   sesión abierta). Al eliminar, su correo y teléfono quedan inutilizados para registrarse de nuevo.
7. **Cambiar contraseña** cierra la sesión y pide entrar de nuevo.

## Lo nuevo

- **Fotos**: hasta 3 por persona desde Ajustes (subir, reemplazar, eliminar, hacer principal). Se ven en Conocer,
  Amigos y en "Ver perfil". Se publican al instante y el admin puede rechazarlas desde Moderación.
- **Conocer / Amigos**: botón "Ver perfil" con fotos, además de Agregar, Chat y Reportar.
- **Monedas iniciales**: 10 de regalo al registrarse.
- **Chat**: 10 mensajes gratis por conversación; después 1 moneda por cada 10 mensajes. Contador visible.
- **Llamadas**: 2 gratis de hasta 5 min. Después, con monedas (5 monedas = 3 min). Si la otra persona cuelga,
  tú **sigues buscando** automáticamente; al terminar tu llamada también continúas buscando. Hay "Cancelar búsqueda".
- **Comprar monedas**: botón "Comprar monedas" (enlace Wompi), precios que salen del admin, y subida de
  comprobante (Wompi o Nequi 3116099906). El admin ve el comprobante, el valor pagado y **puede cambiar la cantidad**
  que se acredita.
- **Admin → Monedas**: pestañas separadas "solicitadas" y "compradas". Estadísticas con monedas por origen.
- **Solicitudes de monedas**: el usuario ve Pendiente → Aprobado. Las aprobadas se borran solas a las 24 h (las pendientes nunca).
- **Reportes**: Pendiente → "Revisar" → En revisión → decisión (sin acción, advertir, suspender, bloquear, eliminar) y
  "Escribir a quien reportó" (le llega solo a esa persona).
- **Notificaciones 🔔** (avisos del admin a todos, solicitud aprobada, reporte revisado, etc.).
- **Información**: botón para el usuario; el texto lo editas en Admin → "Avisos e información".
- **Modo claro/oscuro**: botón en el menú; se guarda.
- **Precios y reglas editables** en Admin → Configuración (precios de monedas, minutos por 5 monedas, llamadas gratis,
  duración, mensajes gratis, mensajes por moneda…). Los usuarios ven los cambios al instante.
- **Limpieza automática**: llamadas, actividad y notificaciones de más de 14 días se borran solas. (No toca los mensajes del chat.)

## Honesto: qué NO está todavía (para la siguiente entrega)

- **Mural de publicaciones** (fotos/videos 24 h, me gusta, comentarios y recompensa de 3 monedas por 6 "me gusta").
- **Promociones** (ej. compra 5 y recibe 5) y **temporadas** (Navidad/Halloween…).
- **Lugares para salir con Google Maps**: necesita una API key de Google (la sección sigue avisando que no hay proveedor).
- **Pago automático con Wompi**: el enlace que me diste no identifica al usuario ni confirma pagos solo; para
  acreditar automáticamente hay que crear las llaves de Wompi y un webhook. Mientras tanto funciona con comprobante.
- **Responder** a un mensaje del admin dentro del reporte (hoy el reportante recibe el mensaje en su campanita).
- La **cédula** se guarda como dato privado; si no es indispensable, considera no pedirla (es un dato sensible).

## Comandos útiles

```
docker compose build --no-cache    # úsalo cada vez que recibas archivos nuevos
docker compose up                  # levanta
docker compose down                # apaga
docker compose down -v             # apaga y BORRA los datos
docker compose logs -f app         # ver logs
```
