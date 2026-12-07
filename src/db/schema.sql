-- ============================================================
-- ESQUEMA COMPLETO Y CONSOLIDADO (Etapa 1 + Etapa 2)
-- Este es el UNICO archivo que crea tablas. Se ejecuta solo la
-- primera vez que el volumen de datos de Postgres esta vacio.
-- Todo esta escrito de forma idempotente (IF NOT EXISTS) para
-- que tambien se pueda volver a correr a mano sin romper nada:
--
--   docker compose exec db psql -U citas_user -d citas_db -f /docker-entrypoint-initdb.d/1-schema.sql
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS temas_plataforma (
    clave VARCHAR(40) PRIMARY KEY,
    nombre VARCHAR(50) NOT NULL,
    emoji VARCHAR(8) NOT NULL DEFAULT '✨',
    color VARCHAR(7) NOT NULL,
    acento VARCHAR(7) NOT NULL,
    decoracion VARCHAR(32) NOT NULL DEFAULT '✨',
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE temas_plataforma ALTER COLUMN decoracion TYPE VARCHAR(32);

CREATE TABLE IF NOT EXISTS temporadas_fechas (
    tema_clave VARCHAR(40) NOT NULL,
    inicio DATE NOT NULL,
    fin DATE NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tema_clave, inicio),
    CONSTRAINT temporadas_fechas_rango CHECK (fin >= inicio)
);
CREATE INDEX IF NOT EXISTS idx_temporadas_fechas_rango ON temporadas_fechas (inicio, fin);

-- ---------- Usuarios ----------
CREATE TABLE IF NOT EXISTS usuarios (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre          VARCHAR(100) NOT NULL,
    correo          VARCHAR(150) UNIQUE,
    telefono        VARCHAR(30) UNIQUE,
    nombre_usuario  VARCHAR(50) UNIQUE,
    password_hash   TEXT NOT NULL,
    rol             VARCHAR(20) NOT NULL DEFAULT 'usuario', -- usuario | admin
    estado_cuenta   VARCHAR(20) NOT NULL DEFAULT 'activo',  -- activo | suspendido | bloqueado
    debe_cambiar_password BOOLEAN NOT NULL DEFAULT false,
    acepto_terminos BOOLEAN NOT NULL DEFAULT false,
    acepto_terminos_en TIMESTAMPTZ,
    version_terminos_aceptada VARCHAR(10) DEFAULT 'v1',
    saldo_monedas   INTEGER NOT NULL DEFAULT 0,
    llamadas_gratis_usadas SMALLINT NOT NULL DEFAULT 0,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    prueba_hasta    DATE, -- acceso gratis individual hasta las 00:00 (America/Bogota) de esta fecha
    prueba_desde    DATE,
    tiempo_activo_segundos BIGINT NOT NULL DEFAULT 0,
    conexion_iniciada_en TIMESTAMPTZ,
    ultima_conexion TIMESTAMPTZ,
    CONSTRAINT al_menos_un_identificador CHECK (
        correo IS NOT NULL OR telefono IS NOT NULL OR nombre_usuario IS NOT NULL
    )
);

CREATE TABLE IF NOT EXISTS perfiles (
    usuario_id      UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
    fecha_nacimiento DATE,
    cedula          VARCHAR(30),        -- dato privado: nunca se expone en el perfil publico
    sexo            VARCHAR(20),        -- hombre | mujer | otro
    busca_sexo      VARCHAR(20),        -- a quien quiere ver en "Conocer" (por defecto: el opuesto)
    estatura_cm     SMALLINT,
    color_piel      VARCHAR(30),
    descripcion     TEXT,
    intereses       TEXT,
    departamento    VARCHAR(100),
    ciudad          VARCHAR(100),
    municipio       VARCHAR(100),
    barrio          VARCHAR(100),
    corregimiento   VARCHAR(100),
    actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS felicitaciones_cumpleanos (
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    fecha DATE NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, fecha)
);

CREATE TABLE IF NOT EXISTS ubicaciones (
    usuario_id      UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
    latitud         DOUBLE PRECISION,
    longitud        DOUBLE PRECISION,
    visible_en_cercanos BOOLEAN NOT NULL DEFAULT true,
    actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fotos (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    ruta_archivo    TEXT NOT NULL,
    es_principal    BOOLEAN NOT NULL DEFAULT false,
    orden           SMALLINT NOT NULL DEFAULT 0,
    estado_moderacion VARCHAR(20) NOT NULL DEFAULT 'pendiente', -- pendiente | aprobada | rechazada
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Las fotos de identidad no consumen el cupo de fotografías de galería.
CREATE TABLE IF NOT EXISTS fotos_identidad (
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    tipo VARCHAR(12) NOT NULL CHECK (tipo IN ('perfil','portada')),
    ruta_archivo TEXT NOT NULL,
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, tipo)
);
INSERT INTO fotos_identidad(usuario_id,tipo,ruta_archivo)
SELECT usuario_id,'perfil',ruta_archivo FROM fotos
WHERE es_principal=true AND estado_moderacion<>'rechazada'
ON CONFLICT(usuario_id,tipo) DO NOTHING;

CREATE TABLE IF NOT EXISTS recuperacion_password (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    codigo_hash     TEXT NOT NULL,
    usado           BOOLEAN NOT NULL DEFAULT false,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    expira_en       TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS acciones_admin (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id        UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    usuario_afectado_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    usuario_afectado_nombre VARCHAR(100), -- copia del nombre, para que el historial sobreviva aunque se elimine la cuenta
    accion          VARCHAR(50) NOT NULL,
    motivo          TEXT,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Amigos ----------
CREATE TABLE IF NOT EXISTS solicitudes_amistad (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    solicitante_id  UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    receptor_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    estado          VARCHAR(20) NOT NULL DEFAULT 'pendiente', -- pendiente | aceptada | rechazada
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    resuelta_en     TIMESTAMPTZ,
    UNIQUE (solicitante_id, receptor_id)
);

CREATE TABLE IF NOT EXISTS amistades (
    usuario1_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    usuario2_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario1_id, usuario2_id)
);

CREATE TABLE IF NOT EXISTS bloqueos (
    usuario_id      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    bloqueado_id    UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, bloqueado_id)
);

-- ---------- Reportes ----------
CREATE TABLE IF NOT EXISTS reportes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reportante_id   UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    reportado_id    UUID REFERENCES usuarios(id) ON DELETE CASCADE,
    motivo          VARCHAR(50) NOT NULL,
    descripcion     TEXT,
    estado          VARCHAR(20) NOT NULL DEFAULT 'pendiente', -- pendiente | en_revision | resuelto | descartado
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS historial_reportes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporte_id      UUID NOT NULL REFERENCES reportes(id) ON DELETE CASCADE,
    nota            TEXT NOT NULL,
    admin_id        UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Chat ----------
CREATE TABLE IF NOT EXISTS conversaciones (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario1_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    usuario2_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    iniciada_por    UUID NOT NULL REFERENCES usuarios(id),
    estado_solicitud VARCHAR(20) NOT NULL DEFAULT 'pendiente', -- pendiente | aceptada
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (usuario1_id, usuario2_id)
);

CREATE TABLE IF NOT EXISTS mensajes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversacion_id UUID NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
    remitente_id    UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    tipo            VARCHAR(20) NOT NULL DEFAULT 'texto', -- texto | foto | video | archivo
    contenido       TEXT,
    ruta_archivo    TEXT,
    leido           BOOLEAN NOT NULL DEFAULT false,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mensajes_conversacion ON mensajes (conversacion_id, creado_en);

-- ---------- Llamadas ----------
CREATE TABLE IF NOT EXISTS llamadas (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario1_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    usuario2_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    tipo            VARCHAR(10) NOT NULL DEFAULT 'video',
    gratuita        BOOLEAN NOT NULL DEFAULT false,
    estado          VARCHAR(20) NOT NULL DEFAULT 'iniciada', -- iniciada | aceptada | rechazada | finalizada
    duracion_segundos INTEGER,
    iniciada_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
    finalizada_en   TIMESTAMPTZ
);

-- ---------- Monedas ----------
CREATE TABLE IF NOT EXISTS movimientos_monedas (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    cantidad        INTEGER NOT NULL, -- positivo = entrada, negativo = consumo
    tipo            VARCHAR(30) NOT NULL,
    admin_id        UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    motivo          TEXT,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS solicitudes_monedas (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    cantidad_solicitada INTEGER NOT NULL,
    mensaje         TEXT,
    estado          VARCHAR(20) NOT NULL DEFAULT 'pendiente', -- pendiente | aprobada | rechazada
    admin_id        UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    resuelta_en     TIMESTAMPTZ
);

-- ---------- Compras de monedas (Wompi / Nequi con comprobante) ----------
CREATE TABLE IF NOT EXISTS compras_monedas (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id          UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    metodo              VARCHAR(20) NOT NULL, -- wompi | nequi
    cantidad_solicitada INTEGER NOT NULL,
    monto_declarado     INTEGER, -- COP, lo que el usuario dice que pago
    comprobante_ruta    TEXT,    -- pantallazo del comprobante (nequi) o referencia (wompi)
    cantidad_aprobada   INTEGER,
    estado              VARCHAR(20) NOT NULL DEFAULT 'pendiente', -- pendiente | aprobada | rechazada
    admin_id            UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    creado_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
    resuelta_en         TIMESTAMPTZ
);

-- ---------- Identificadores bloqueados (de cuentas eliminadas por el admin) ----------
-- Al eliminar una cuenta, su correo/telefono quedan aqui para que no se
-- puedan volver a usar en un registro nuevo.
CREATE TABLE IF NOT EXISTS identificadores_bloqueados (
    valor       VARCHAR(150) PRIMARY KEY,
    tipo        VARCHAR(20) NOT NULL, -- correo | telefono
    motivo      TEXT,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Notificaciones (campanita) ----------
-- usuario_id NULL = aviso general para todos los usuarios
CREATE TABLE IF NOT EXISTS notificaciones (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id  UUID REFERENCES usuarios(id) ON DELETE CASCADE,
    mensaje     TEXT NOT NULL,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario ON notificaciones (usuario_id, creado_en DESC);

CREATE TABLE IF NOT EXISTS notificaciones_leidas (
    usuario_id      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    notificacion_id UUID NOT NULL REFERENCES notificaciones(id) ON DELETE CASCADE,
    PRIMARY KEY (usuario_id, notificacion_id)
);

-- ---------- Configuracion editable desde el admin ----------
CREATE TABLE IF NOT EXISTS configuracion_plataforma (
    clave           VARCHAR(50) PRIMARY KEY,
    valor           TEXT NOT NULL,
    descripcion     TEXT,
    actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO configuracion_plataforma (clave, valor, descripcion) VALUES
    ('llamadas_gratis', '2', 'Videollamadas gratuitas por usuario nuevo'),
    ('duracion_llamada_gratis_segundos', '300', 'Duracion de cada llamada gratuita'),
    ('mensajes_gratis_por_conversacion', '10', 'Mensajes gratis antes de empezar a cobrar monedas, por conversacion'),
    ('mensajes_por_moneda', '10', 'Cuantos mensajes adicionales cuesta 1 moneda, despues de los gratis'),
    ('monedas_iniciales', '0', 'Monedas de regalo al registrarse'),
    ('edad_minima', '18', 'Edad minima para registrarse'),
    ('precio_monedas_5', '3000', 'Precio en COP de 5 monedas'),
    ('precio_monedas_10', '6000', 'Precio en COP de 10 monedas'),
    ('precio_monedas_15', '9000', 'Precio en COP de 15 monedas'),
    ('precio_monedas_20', '12000', 'Precio en COP de 20 monedas'),
    ('minutos_por_5_monedas', '3', 'Minutos de videollamada que da cada bloque de 5 monedas'),
    ('wompi_link', 'https://checkout.wompi.co/l/VPOS_HcaoVa', 'Link de pago Wompi para comprar monedas'),
    ('nequi_numero', '3159392709', 'Numero de Nequi para pagos alternativos'),
    ('informacion_plataforma', 'COMO FUNCIONA ENLAZADOS

1) Conocer: encuentra personas cerca de ti, agregalas como amigas y chatea.
2) Chat: cada conversacion incluye 10 mensajes gratis. Despues, cada 10 mensajes cuestan 1 moneda.
3) Videollamada aleatoria: cada usuario nuevo tiene 2 llamadas gratis de hasta 5 minutos. Despues se usan monedas: 5 monedas = 3 minutos.
4) Monedas: empiezas con 10 monedas de regalo. Puedes comprar mas en la seccion Recargar monedas (Wompi o Nequi) y subir tu comprobante; el administrador acredita las monedas.
5) Reglas: se respetuoso. Esta prohibido el acoso, las estafas, la suplantacion y el contenido ilegal. Puedes bloquear y reportar a cualquier persona.

El administrador puede cambiar este texto cuando lo necesite.', 'Texto de la seccion Informacion (editable desde el admin)')
ON CONFLICT (clave) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_perfiles_ciudad ON perfiles (ciudad);
CREATE INDEX IF NOT EXISTS idx_perfiles_sexo ON perfiles (sexo);
CREATE INDEX IF NOT EXISTS idx_fotos_usuario ON fotos (usuario_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_estado ON usuarios (estado_cuenta);
CREATE INDEX IF NOT EXISTS idx_solicitudes_amistad_receptor ON solicitudes_amistad (receptor_id, estado);
CREATE INDEX IF NOT EXISTS idx_reportes_estado ON reportes (estado);

-- ============================================================
-- v5: MURAL DE PUBLICACIONES (fotos / videos cortos de 24 h)
-- ============================================================
CREATE TABLE IF NOT EXISTS publicaciones (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id   UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    tipo         VARCHAR(10) NOT NULL,            -- foto | video
    ruta_archivo TEXT NOT NULL,
    texto        TEXT,
    recompensada BOOLEAN NOT NULL DEFAULT false,  -- ya pago la recompensa por me gusta
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    expira_en    TIMESTAMPTZ NOT NULL
);

-- El mural es un historial permanente. Se mantiene expira_en por compatibilidad
-- con versiones anteriores del cliente, pero toda publicación nueva y existente
-- queda sin vencimiento para que los listados antiguos también la incluyan.
ALTER TABLE publicaciones ALTER COLUMN expira_en DROP NOT NULL;
ALTER TABLE publicaciones ALTER COLUMN expira_en SET DEFAULT 'infinity';
UPDATE publicaciones SET expira_en='infinity' WHERE expira_en IS DISTINCT FROM 'infinity'::timestamptz;
CREATE OR REPLACE FUNCTION mantener_publicaciones_permanentes() RETURNS trigger AS $$
BEGIN
  NEW.expira_en := 'infinity'::timestamptz;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS publicaciones_sin_vencimiento ON publicaciones;
CREATE TRIGGER publicaciones_sin_vencimiento BEFORE INSERT OR UPDATE ON publicaciones
FOR EACH ROW EXECUTE FUNCTION mantener_publicaciones_permanentes();
CREATE INDEX IF NOT EXISTS idx_publicaciones_expira ON publicaciones (expira_en);

CREATE TABLE IF NOT EXISTS publicaciones_likes (
    publicacion_id UUID NOT NULL REFERENCES publicaciones(id) ON DELETE CASCADE,
    usuario_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (publicacion_id, usuario_id)
);

CREATE TABLE IF NOT EXISTS publicaciones_comentarios (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    publicacion_id UUID NOT NULL REFERENCES publicaciones(id) ON DELETE CASCADE,
    usuario_id     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    texto          TEXT NOT NULL,
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pub_comentarios ON publicaciones_comentarios (publicacion_id, creado_en);

INSERT INTO configuracion_plataforma (clave, valor, descripcion) VALUES
    ('likes_para_recompensa', '6', 'Me gusta que necesita una publicacion para ganar la recompensa'),
    ('monedas_recompensa_likes', '3', 'Monedas que gana el autor al llegar a los me gusta indicados'),
    ('max_video_segundos', '60', 'Duracion maxima de los videos del mural (segundos)')
ON CONFLICT (clave) DO NOTHING;

-- ============================================================
-- v6: EN VIVO (corazones, regalos, seguidores) y JUEGOS
-- ============================================================
CREATE TABLE IF NOT EXISTS lives (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    anfitrion_id     UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    titulo           VARCHAR(100),
    iniciado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finalizado_en    TIMESTAMPTZ,
    max_espectadores INTEGER NOT NULL DEFAULT 0,
    corazones        INTEGER NOT NULL DEFAULT 0,
    monedas_corazones INTEGER NOT NULL DEFAULT 0,
    monedas_regalos  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS live_comentarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    live_id UUID NOT NULL REFERENCES lives(id) ON DELETE CASCADE,
    autor_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    texto VARCHAR(200) NOT NULL,
    fijado BOOLEAN NOT NULL DEFAULT false,
    eliminado BOOLEAN NOT NULL DEFAULT false,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_live_comentarios_live_fecha ON live_comentarios(live_id, creado_en);

CREATE TABLE IF NOT EXISTS live_usuarios_control (
    live_id UUID NOT NULL REFERENCES lives(id) ON DELETE CASCADE,
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    estado VARCHAR(12) NOT NULL CHECK (estado IN ('silenciado','bloqueado')),
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (live_id, usuario_id)
);

CREATE TABLE IF NOT EXISTS live_videos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    ruta_archivo TEXT NOT NULL,
    ruta_disco TEXT NOT NULL,
    descripcion VARCHAR(240),
    duracion_segundos NUMERIC(6,2) NOT NULL CHECK (duracion_segundos > 0 AND duracion_segundos <= 60),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    eliminado BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_live_videos_autor_fecha ON live_videos(usuario_id, creado_en DESC) WHERE eliminado=false;
CREATE TABLE IF NOT EXISTS live_videos_reportes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id UUID NOT NULL REFERENCES live_videos(id) ON DELETE CASCADE,
    reportante_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    motivo VARCHAR(200) NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(video_id, reportante_id)
);

CREATE TABLE IF NOT EXISTS regalos_catalogo (
    clave          VARCHAR(30) PRIMARY KEY,
    nombre         VARCHAR(50) NOT NULL,
    emoji          VARCHAR(10) NOT NULL,
    costo_monedas  INTEGER NOT NULL CHECK (costo_monedas > 0),
    activo         BOOLEAN NOT NULL DEFAULT true,
    orden          SMALLINT NOT NULL DEFAULT 0
);
INSERT INTO regalos_catalogo (clave, nombre, emoji, costo_monedas, orden) VALUES
    ('rosa',      'Rosa',      '🌹', 1, 1),
    ('chocolate', 'Chocolate', '🍫', 2, 2),
    ('peluche',   'Peluche',   '🧸', 3, 3),
    ('anillo',    'Anillo',    '💍', 5, 4),
    ('diamante',  'Diamante',  '💎', 10, 5)
ON CONFLICT (clave) DO NOTHING;

CREATE TABLE IF NOT EXISTS regalos_enviados (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    live_id      UUID REFERENCES lives(id) ON DELETE SET NULL,
    emisor_id    UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    receptor_id  UUID REFERENCES usuarios(id) ON DELETE CASCADE,
    regalo_clave VARCHAR(30) NOT NULL,
    costo        INTEGER NOT NULL,
    ganancia     INTEGER NOT NULL,
    solicitud_id UUID,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE regalos_enviados ADD COLUMN IF NOT EXISTS solicitud_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_regalo_solicitud ON regalos_enviados(emisor_id, solicitud_id) WHERE solicitud_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_regalos_receptor ON regalos_enviados (receptor_id, creado_en);

CREATE TABLE IF NOT EXISTS seguidores (
    seguidor_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    seguido_id  UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (seguidor_id, seguido_id)
);

CREATE TABLE IF NOT EXISTS partidas (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    juego         VARCHAR(20) NOT NULL,            -- triqui | domino | cartas
    jugador1_id   UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    jugador2_id   UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    apuesta       INTEGER NOT NULL DEFAULT 0,
    estado        VARCHAR(20) NOT NULL DEFAULT 'en_curso', -- en_curso | finalizada | cancelada
    ganador_id    UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    motivo_fin    VARCHAR(30),                     -- normal | abandono | empate | reinicio_servidor
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
    finalizada_en TIMESTAMPTZ
);

INSERT INTO configuracion_plataforma (clave, valor, descripcion) VALUES
    ('lives_max_espectadores', '8', 'Maximo de espectadores por transmision en vivo (conexion directa; para mas se necesita un servidor de medios)'),
    ('porcentaje_regalo_anfitrion', '100', 'Porcentaje del valor de un regalo que recibe quien transmite'),
    ('limite_diario_monedas_regalos', '200', 'Maximo de monedas por regalos que una persona puede recibir por dia'),
    ('corazones_por_moneda', '50', 'Corazones recibidos en un en vivo para ganar 1 moneda'),
    ('max_monedas_corazones_por_live', '5', 'Maximo de monedas que se ganan por corazones en cada transmision'),
    ('max_corazones_por_espectador', '25', 'Corazones que cuentan por espectador en cada transmision (evita abusos)'),
    ('apuestas_habilitadas', '1', 'Permitir apostar monedas en los juegos de habilidad (1 = si, 0 = no)'),
    ('apuesta_maxima', '5', 'Maximo de monedas por apuesta en una partida'),
    ('comision_juegos_porcentaje', '0', 'Porcentaje del pozo que se queda la plataforma en las partidas con apuesta'),
    ('segundos_abandono_partida', '45', 'Segundos sin conexion antes de perder la partida por abandono')
ON CONFLICT (clave) DO NOTHING;

-- ============================================================
-- v7: SEGURIDAD (invalidar sesiones, bloqueo por intentos, datos cifrados)
-- ============================================================
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS token_version     INTEGER NOT NULL DEFAULT 0;   -- al subir, todas las sesiones anteriores dejan de servir
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS intentos_fallidos INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS bloqueo_hasta     TIMESTAMPTZ;
ALTER TABLE perfiles ALTER COLUMN cedula TYPE TEXT;  -- la cedula se guarda cifrada (AES-256-GCM)
ALTER TABLE perfiles ADD COLUMN IF NOT EXISTS corregimiento VARCHAR(100);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS prueba_hasta DATE;
ALTER TABLE usuarios ALTER COLUMN saldo_monedas SET DEFAULT 0;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS prueba_desde DATE;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tiempo_activo_segundos BIGINT NOT NULL DEFAULT 0;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS conexion_iniciada_en TIMESTAMPTZ;
UPDATE usuarios SET prueba_desde = (creado_en AT TIME ZONE 'America/Bogota')::date,
  prueba_hasta = ((creado_en AT TIME ZONE 'America/Bogota')::date + interval '2 months')::date
WHERE prueba_desde IS NULL AND rol <> 'admin';

CREATE TABLE IF NOT EXISTS recordatorios_prueba (
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    dias_antes SMALLINT NOT NULL,
    enviado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, dias_antes)
);
CREATE TABLE IF NOT EXISTS promociones_admin (
    idempotencia UUID PRIMARY KEY,
    tipo VARCHAR(30) NOT NULL,
    usuario_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    cantidad INTEGER NOT NULL,
    mensaje TEXT NOT NULL,
    tipo_destinatario VARCHAR(12) NOT NULL DEFAULT 'todos',
    programada_para TIMESTAMPTZ,
    aplicada_en TIMESTAMPTZ,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE promociones_admin ADD COLUMN IF NOT EXISTS tipo_destinatario VARCHAR(12) NOT NULL DEFAULT 'todos';
ALTER TABLE promociones_admin ADD COLUMN IF NOT EXISTS programada_para TIMESTAMPTZ;
ALTER TABLE promociones_admin ADD COLUMN IF NOT EXISTS aplicada_en TIMESTAMPTZ;

-- Migración única: aplica los datos solicitados a las instalaciones existentes, y luego permite cambios administrativos.
CREATE TABLE IF NOT EXISTS migraciones_plataforma (
    version VARCHAR(80) PRIMARY KEY,
    aplicada_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migraciones_plataforma WHERE version = 'enlazados-regalos-live-v2') THEN
    INSERT INTO regalos_catalogo (clave,nombre,emoji,costo_monedas,orden) VALUES
      ('corazon','Corazón','❤️',1,1), ('regalo','Regalo','🎁',10,3),
      ('corona','Corona','👑',50,5), ('carro','Carro','🚗',35,6),
      ('mariposa','Mariposa','🦋',15,7)
      ON CONFLICT (clave) DO NOTHING;
    UPDATE regalos_catalogo SET nombre='Rosa', emoji='🌹', costo_monedas=5 WHERE clave='rosa';
    UPDATE regalos_catalogo SET nombre='Diamante', emoji='💎', costo_monedas=20 WHERE clave='diamante';
    INSERT INTO migraciones_plataforma(version) VALUES ('enlazados-regalos-live-v2');
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migraciones_plataforma WHERE version = 'enlazados-sin-monedas-iniciales-2026-12') THEN
    UPDATE configuracion_plataforma SET valor='0', descripcion='Monedas iniciales al registrarse (desactivadas)', actualizado_en=now()
      WHERE clave='monedas_iniciales';
    UPDATE usuarios u SET saldo_monedas=0
      WHERE u.rol='usuario' AND u.saldo_monedas=10
        AND NOT EXISTS (SELECT 1 FROM movimientos_monedas m WHERE m.usuario_id=u.id);
    INSERT INTO migraciones_plataforma(version) VALUES ('enlazados-sin-monedas-iniciales-2026-12');
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migraciones_plataforma WHERE version = 'enlazados-pagos-permanencia-2026-12') THEN
    INSERT INTO configuracion_plataforma (clave, valor, descripcion) VALUES
      ('wompi_link', 'https://checkout.wompi.co/l/VPOS_HcaoVa', 'Link de pago Wompi para comprar monedas'),
      ('nequi_numero', '3159392709', 'Numero de Nequi para pagos alternativos')
    ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, descripcion = EXCLUDED.descripcion, actualizado_en = now();
    UPDATE configuracion_plataforma SET valor = replace(valor, 'CONECTA', 'ENLAZADOS'), actualizado_en = now()
      WHERE clave = 'informacion_plataforma' AND valor ILIKE '%CONECTA%';
    DELETE FROM configuracion_plataforma WHERE clave = 'horas_duracion_publicacion';
    INSERT INTO migraciones_plataforma(version) VALUES ('enlazados-pagos-permanencia-2026-12');
  END IF;
END $$;

INSERT INTO configuracion_plataforma (clave, valor, descripcion) VALUES
    ('tema_temporada', 'ninguno', 'Decoracion de temporada para toda la plataforma (ninguno, automatico, navidad, halloween...)')
ON CONFLICT (clave) DO NOTHING;
