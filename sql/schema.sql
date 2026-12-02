-- ATSS personal · Esquema de base de datos (SQLite, también en WebAssembly)
-- Versión 0.1 · 30/11/2026
--
-- Tres grupos de tablas:
--   1. Conocimiento: normas, documentos técnicos, facetas, riesgos, medidas y sus fuentes.
--   2. Obras: ficha mínima, documentos (PSS y modificaciones) y fragmentos buscables.
--   3. Campo: visitas, actividades observadas, medidas incluidas, comprobaciones,
--      recomendaciones, fotos y acta preparada para pegar.
--
-- Reglas que el esquema hace cumplir:
--   * Una medida solo puede pasar a 'activa' si tiene al menos una fuente y todas
--     sus fuentes están verificadas (cita literal comprobada) o son criterio del autor.
--   * Una fuente apunta a UNA sola cosa: un bloque de norma, un apartado de documento
--     técnico o el criterio del autor.
--   * Un acta emitida no se modifica; para corregirla se emite una revisión nueva.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- 1. CONOCIMIENTO
-- ---------------------------------------------------------------------------

CREATE TABLE norma (
    id              INTEGER PRIMARY KEY,
    boe_id          TEXT UNIQUE,              -- p. ej. 'BOE-A-1997-22614'
    rango           TEXT NOT NULL,            -- 'Ley', 'Real Decreto', 'Convenio'...
    numero          TEXT NOT NULL,            -- '1627/1997'
    titulo          TEXT NOT NULL,
    cita_corta      TEXT NOT NULL,            -- como sale en el acta: 'R.D. 1627/1997'
    ambito          TEXT NOT NULL DEFAULT 'estatal' CHECK (ambito IN ('estatal','autonomico','convenio')),
    cargada_en      TEXT                      -- fecha de la última carga desde el BOE
);

-- Artículo, anexo, parte o apartado. Cada redacción es una fila con su vigencia.
CREATE TABLE bloque_norma (
    id              INTEGER PRIMARY KEY,
    norma_id        INTEGER NOT NULL REFERENCES norma(id),
    codigo          TEXT NOT NULL,            -- 'anexo IV.C.3', 'art. 15', 'art. 32 bis'
    cita_corta      TEXT NOT NULL,            -- 'Anexo IV, Parte C, 3'
    titulo          TEXT,                     -- 'Caídas de altura'
    boe_bloque_id   TEXT,                     -- id del bloque en la API del BOE, al cargar
    texto           TEXT,                     -- NULL hasta que se carga del BOE
    vigente_desde   TEXT,
    vigente_hasta   TEXT,                     -- NULL = vigente
    modificada_por  TEXT,                     -- BOE id de la norma que dio esta redacción
    modificada_por_cita TEXT,                 -- 'R.D. 2177/2004', si el BOE lo indica
    UNIQUE (norma_id, codigo, vigente_desde)
);

CREATE TABLE documento_tecnico (
    id              INTEGER PRIMARY KEY,
    tipo            TEXT NOT NULL CHECK (tipo IN ('NTP','guia_tecnica','criterio_itss','nota_informativa','otro')),
    codigo          TEXT NOT NULL,            -- 'NTP 1186', 'GT obras de construcción'
    titulo          TEXT NOT NULL,
    cita_corta      TEXT NOT NULL,
    fecha_publicacion TEXT,
    archivo         TEXT
);

CREATE TABLE apartado_tecnico (
    id              INTEGER PRIMARY KEY,
    documento_id    INTEGER NOT NULL REFERENCES documento_tecnico(id),
    codigo          TEXT NOT NULL,
    titulo          TEXT,
    texto           TEXT,
    pagina          INTEGER
);

-- Facetas: tipo de obra, fase, actividad, equipo, condición.
CREATE TABLE valor_faceta (
    id              INTEGER PRIMARY KEY,
    faceta          TEXT NOT NULL CHECK (faceta IN ('tipo_obra','fase','actividad','equipo','condicion')),
    codigo          TEXT NOT NULL UNIQUE,     -- 'ACT-IZA-CAMGRUA'
    nombre          TEXT NOT NULL,            -- como sale en el acta
    grupo           TEXT,                     -- agrupación para la búsqueda: 'Izados', 'Movimiento de tierras'...
    referencia      TEXT,                     -- p. ej. 'RD 1627/1997 Anexo I e)' o 'Anexo II.4'
    activo          INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE riesgo (
    id              INTEGER PRIMARY KEY,
    codigo          TEXT NOT NULL UNIQUE,
    nombre          TEXT NOT NULL,
    activo          INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE catalogo_version (
    id              INTEGER PRIMARY KEY,
    etiqueta        TEXT NOT NULL UNIQUE,     -- '2026.1'
    publicada_en    TEXT NOT NULL,
    notas           TEXT
);

CREATE TABLE medida (
    id              INTEGER PRIMARY KEY,
    codigo          TEXT NOT NULL UNIQUE,     -- 'MED-ALT-001'
    texto           TEXT NOT NULL,            -- redactado como va en el acta, sin la fuente
    tipo            TEXT NOT NULL CHECK (tipo IN ('colectiva','epi','organizativa','formacion','senalizacion','equipo_trabajo')),
    caracter        TEXT NOT NULL CHECK (caracter IN ('obligatoria','recomendada','criterio_propio')),
    comprobacion    TEXT,                     -- qué mirar en obra
    estado          TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','activa','retirada','revisar')),
    version_id      INTEGER REFERENCES catalogo_version(id),
    creada_en       TEXT NOT NULL DEFAULT (datetime('now')),
    modificada_en   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Fuente de una medida: exactamente una de las tres opciones.
CREATE TABLE fuente_medida (
    id              INTEGER PRIMARY KEY,
    medida_id       INTEGER NOT NULL REFERENCES medida(id) ON DELETE CASCADE,
    bloque_norma_id INTEGER REFERENCES bloque_norma(id),
    apartado_tecnico_id INTEGER REFERENCES apartado_tecnico(id),
    criterio_autor  INTEGER NOT NULL DEFAULT 0 CHECK (criterio_autor IN (0,1)),
    cita_literal    TEXT,                     -- texto exacto del bloque que la sostiene
    verificada      INTEGER NOT NULL DEFAULT 0 CHECK (verificada IN (0,1)),
    orden           INTEGER NOT NULL DEFAULT 1,
    CHECK ( (bloque_norma_id IS NOT NULL) + (apartado_tecnico_id IS NOT NULL) + (criterio_autor = 1) = 1 ),
    CHECK ( criterio_autor = 1 OR verificada = 0 OR cita_literal IS NOT NULL )
);

-- La cita verificada tiene que estar literalmente en el texto del bloque.
CREATE TRIGGER fuente_cita_literal_ins
BEFORE INSERT ON fuente_medida
WHEN NEW.verificada = 1 AND NEW.bloque_norma_id IS NOT NULL
 AND coalesce(instr((SELECT texto FROM bloque_norma WHERE id = NEW.bloque_norma_id), NEW.cita_literal), 0) = 0
BEGIN
    SELECT RAISE(ABORT, 'La cita no aparece literalmente en el bloque de norma');
END;

CREATE TRIGGER fuente_cita_literal_upd
BEFORE UPDATE OF verificada, cita_literal, bloque_norma_id ON fuente_medida
WHEN NEW.verificada = 1 AND NEW.bloque_norma_id IS NOT NULL
 AND coalesce(instr((SELECT texto FROM bloque_norma WHERE id = NEW.bloque_norma_id), NEW.cita_literal), 0) = 0
BEGIN
    SELECT RAISE(ABORT, 'La cita no aparece literalmente en el bloque de norma');
END;

CREATE TRIGGER fuente_cita_tecnica_ins
BEFORE INSERT ON fuente_medida
WHEN NEW.verificada = 1 AND NEW.apartado_tecnico_id IS NOT NULL
 AND coalesce(instr((SELECT texto FROM apartado_tecnico WHERE id = NEW.apartado_tecnico_id), NEW.cita_literal), 0) = 0
BEGIN
    SELECT RAISE(ABORT, 'La cita no aparece literalmente en el apartado técnico');
END;

-- Ninguna medida activa sin fuente, ni con fuentes sin verificar.
CREATE TRIGGER medida_activa_requiere_fuente
BEFORE UPDATE OF estado ON medida
WHEN NEW.estado = 'activa' AND (
       NOT EXISTS (SELECT 1 FROM fuente_medida WHERE medida_id = NEW.id)
    OR EXISTS (SELECT 1 FROM fuente_medida
               WHERE medida_id = NEW.id AND criterio_autor = 0 AND verificada = 0))
BEGIN
    SELECT RAISE(ABORT, 'Una medida activa necesita al menos una fuente y todas verificadas');
END;

CREATE TRIGGER medida_insert_activa_prohibido
BEFORE INSERT ON medida
WHEN NEW.estado = 'activa'
BEGIN
    SELECT RAISE(ABORT, 'Una medida se crea en borrador y se activa cuando tiene fuentes verificadas');
END;

-- Si cambia la redacción de un bloque, sus medidas pasan a 'revisar'.
CREATE TRIGGER bloque_cambiado_marca_medidas
AFTER UPDATE OF texto ON bloque_norma
WHEN OLD.texto IS NOT NULL AND NEW.texto IS NOT OLD.texto
BEGIN
    UPDATE medida SET estado = 'revisar', modificada_en = datetime('now')
    WHERE estado = 'activa'
      AND id IN (SELECT medida_id FROM fuente_medida WHERE bloque_norma_id = NEW.id);
    UPDATE fuente_medida SET verificada = 0 WHERE bloque_norma_id = NEW.id AND criterio_autor = 0;
END;

-- Regla de aplicación: la medida se propone cuando la actividad observada
-- tiene TODOS los valores de faceta de la regla. El riesgo es informativo.
CREATE TABLE regla_aplicacion (
    id              INTEGER PRIMARY KEY,
    medida_id       INTEGER NOT NULL REFERENCES medida(id) ON DELETE CASCADE,
    riesgo_id       INTEGER NOT NULL REFERENCES riesgo(id)
);

CREATE TABLE regla_faceta (
    regla_id        INTEGER NOT NULL REFERENCES regla_aplicacion(id) ON DELETE CASCADE,
    valor_faceta_id INTEGER NOT NULL REFERENCES valor_faceta(id),
    PRIMARY KEY (regla_id, valor_faceta_id)
);

-- Textos tipo para el apartado de gestión documental del acta.
CREATE TABLE texto_documental_tipo (
    id              INTEGER PRIMARY KEY,
    codigo          TEXT NOT NULL UNIQUE,
    titulo          TEXT NOT NULL,            -- etiqueta corta para elegirlo en el móvil
    texto           TEXT NOT NULL,            -- redacción para el acta
    activo          INTEGER NOT NULL DEFAULT 1
);

-- ---------------------------------------------------------------------------
-- 2. OBRAS Y SU DOCUMENTACIÓN
-- ---------------------------------------------------------------------------

CREATE TABLE obra (
    id              INTEGER PRIMARY KEY,
    nombre          TEXT NOT NULL,            -- 'L400 kV Minglanilla - Requena'
    ubicacion       TEXT,
    promotor        TEXT,                     -- texto libre, sin directorio de empresas
    tipo_obra_id    INTEGER REFERENCES valor_faceta(id),
    fecha_inicio    TEXT,
    fecha_fin       TEXT,
    activa          INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE documento_obra (
    id              INTEGER PRIMARY KEY,
    obra_id         INTEGER NOT NULL REFERENCES obra(id),
    tipo            TEXT NOT NULL CHECK (tipo IN ('PSS','modificacion_PSS','procedimiento','evaluacion','plan_emergencia','otro')),
    titulo          TEXT NOT NULL,
    version         TEXT,
    fecha_aprobacion TEXT,
    vigente_desde   TEXT NOT NULL,
    vigente_hasta   TEXT,                     -- NULL = vigente
    archivo         TEXT NOT NULL,            -- nombre del PDF original
    huella_sha256   TEXT NOT NULL,
    cargado_en      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE fragmento_documento (
    id              INTEGER PRIMARY KEY,
    documento_id    INTEGER NOT NULL REFERENCES documento_obra(id) ON DELETE CASCADE,
    apartado_codigo TEXT,                     -- '6.3.2'
    apartado_titulo TEXT,                     -- 'Procedimiento de estrobado e izado'
    pagina_inicio   INTEGER,
    pagina_fin      INTEGER,
    texto           TEXT NOT NULL,
    origen          TEXT NOT NULL DEFAULT 'nativo' CHECK (origen IN ('nativo','ocr')),
    excluido        INTEGER NOT NULL DEFAULT 0 CHECK (excluido IN (0,1)),  -- datos de trabajadores
    orden           INTEGER NOT NULL
);

-- Búsqueda de texto completo (sin conexión, en el móvil y en el portátil).
CREATE VIRTUAL TABLE fragmento_fts USING fts5(
    texto, apartado_titulo,
    content='fragmento_documento', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER fragmento_ai AFTER INSERT ON fragmento_documento WHEN NEW.excluido = 0 BEGIN
    INSERT INTO fragmento_fts(rowid, texto, apartado_titulo) VALUES (NEW.id, NEW.texto, NEW.apartado_titulo);
END;
CREATE TRIGGER fragmento_ad AFTER DELETE ON fragmento_documento WHEN OLD.excluido = 0 BEGIN
    INSERT INTO fragmento_fts(fragmento_fts, rowid, texto, apartado_titulo) VALUES ('delete', OLD.id, OLD.texto, OLD.apartado_titulo);
END;
CREATE TRIGGER fragmento_excluir AFTER UPDATE OF excluido ON fragmento_documento
WHEN OLD.excluido = 0 AND NEW.excluido = 1 BEGIN
    INSERT INTO fragmento_fts(fragmento_fts, rowid, texto, apartado_titulo) VALUES ('delete', OLD.id, OLD.texto, OLD.apartado_titulo);
END;

CREATE VIRTUAL TABLE bloque_norma_fts USING fts5(
    texto, titulo,
    content='bloque_norma', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER bloque_norma_fts_ai AFTER INSERT ON bloque_norma WHEN NEW.texto IS NOT NULL BEGIN
    INSERT INTO bloque_norma_fts(rowid, texto, titulo) VALUES (NEW.id, NEW.texto, NEW.titulo);
END;

CREATE TRIGGER bloque_norma_fts_au AFTER UPDATE OF texto ON bloque_norma WHEN NEW.texto IS NOT NULL BEGIN
    INSERT INTO bloque_norma_fts(bloque_norma_fts, rowid, texto, titulo)
        SELECT 'delete', OLD.id, OLD.texto, OLD.titulo WHERE OLD.texto IS NOT NULL;
    INSERT INTO bloque_norma_fts(rowid, texto, titulo) VALUES (NEW.id, NEW.texto, NEW.titulo);
END;

-- Apartado del PSS que recoge cada medida en cada obra. Se asigna la primera vez.
CREATE TABLE apartado_pss_medida (
    obra_id         INTEGER NOT NULL REFERENCES obra(id),
    medida_id       INTEGER NOT NULL REFERENCES medida(id),
    fragmento_id    INTEGER REFERENCES fragmento_documento(id),
    cita_corta      TEXT NOT NULL,            -- como sale en el acta: 'Procedimiento de estrobado e izado PSS'
    asignado_en     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (obra_id, medida_id)
);

-- ---------------------------------------------------------------------------
-- 3. TRABAJO DE CAMPO
-- ---------------------------------------------------------------------------

CREATE TABLE visita (
    id              INTEGER PRIMARY KEY,
    obra_id         INTEGER NOT NULL REFERENCES obra(id),
    fecha           TEXT NOT NULL,            -- 'YYYY-MM-DD'
    hora            TEXT NOT NULL,            -- 'HH:MM'
    meteorologia    TEXT,
    estado          TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta','cerrada','emitida')),
    uuid            TEXT NOT NULL UNIQUE,     -- para el intercambio por archivo entre móvil y portátil
    creada_en       TEXT NOT NULL DEFAULT (datetime('now')),
    exportada_en    TEXT                      -- última exportación desde el móvil
);

CREATE TABLE actividad_observada (
    id              INTEGER PRIMARY KEY,
    visita_id       INTEGER NOT NULL REFERENCES visita(id) ON DELETE CASCADE,
    titulo          TEXT NOT NULL,            -- como sale en el acta: 'Izado con camión grúa'
    empresa         TEXT NOT NULL,            -- texto libre
    orden           INTEGER NOT NULL
);

CREATE TABLE actividad_observada_faceta (
    actividad_observada_id INTEGER NOT NULL REFERENCES actividad_observada(id) ON DELETE CASCADE,
    valor_faceta_id INTEGER NOT NULL REFERENCES valor_faceta(id),
    PRIMARY KEY (actividad_observada_id, valor_faceta_id)
);

CREATE TABLE medida_visita (
    id              INTEGER PRIMARY KEY,
    actividad_observada_id INTEGER NOT NULL REFERENCES actividad_observada(id) ON DELETE CASCADE,
    medida_id       INTEGER REFERENCES medida(id),   -- NULL = medida nueva por criterio del autor
    texto_final     TEXT NOT NULL,            -- medida + fuente legal + apartado PSS, como se pega
    criterio_autor  INTEGER NOT NULL DEFAULT 0 CHECK (criterio_autor IN (0,1)),
    orden           INTEGER NOT NULL,
    CHECK (medida_id IS NOT NULL OR criterio_autor = 1)
);

CREATE TABLE comprobacion_documental (
    id              INTEGER PRIMARY KEY,
    visita_id       INTEGER NOT NULL REFERENCES visita(id) ON DELETE CASCADE,
    texto_tipo_id   INTEGER REFERENCES texto_documental_tipo(id),
    texto_final     TEXT NOT NULL,
    orden           INTEGER NOT NULL
);

CREATE TABLE recomendacion (
    id              INTEGER PRIMARY KEY,
    visita_id       INTEGER NOT NULL REFERENCES visita(id) ON DELETE CASCADE,
    empresa         TEXT NOT NULL,
    texto           TEXT NOT NULL,
    atendida_en_visita_id INTEGER REFERENCES visita(id),  -- se marca en la visita siguiente
    orden           INTEGER NOT NULL
);

CREATE TABLE foto (
    id              INTEGER PRIMARY KEY,
    visita_id       INTEGER NOT NULL REFERENCES visita(id) ON DELETE CASCADE,
    actividad_observada_id INTEGER REFERENCES actividad_observada(id) ON DELETE CASCADE,
    comprobacion_id INTEGER REFERENCES comprobacion_documental(id) ON DELETE CASCADE,
    recomendacion_id INTEGER REFERENCES recomendacion(id) ON DELETE CASCADE,
    archivo         TEXT NOT NULL,            -- nombre del archivo exportado
    tomada_en       TEXT NOT NULL,
    comentario      TEXT,
    CHECK ( (actividad_observada_id IS NOT NULL) + (comprobacion_id IS NOT NULL) + (recomendacion_id IS NOT NULL) <= 1 )
);

-- Imagen de cada foto, reducida, dentro de la base cifrada.
CREATE TABLE foto_contenido (
    foto_id         INTEGER PRIMARY KEY REFERENCES foto(id) ON DELETE CASCADE,
    tipo            TEXT NOT NULL,            -- 'image/jpeg'
    datos           BLOB NOT NULL
);

CREATE TABLE acta_preparada (
    id              INTEGER PRIMARY KEY,
    visita_id       INTEGER NOT NULL REFERENCES visita(id),
    revision        INTEGER NOT NULL DEFAULT 0,
    texto_actividades   TEXT NOT NULL,        -- apartado 1, tal como se pegó
    texto_documental    TEXT NOT NULL,        -- apartado 2
    texto_recomendaciones TEXT NOT NULL,      -- apartado 3
    catalogo_version_id INTEGER REFERENCES catalogo_version(id),
    versiones_usadas    TEXT NOT NULL,        -- JSON: bloques de norma y documentos de obra con su vigencia
    emitida_en      TEXT,                     -- NULL mientras es borrador
    huella_sha256   TEXT,
    UNIQUE (visita_id, revision)
);

CREATE TRIGGER acta_emitida_inmutable
BEFORE UPDATE ON acta_preparada
WHEN OLD.emitida_en IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'Un acta emitida no se modifica; emite una revisión nueva');
END;

CREATE TRIGGER acta_emitida_no_borrable
BEFORE DELETE ON acta_preparada
WHEN OLD.emitida_en IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'Un acta emitida no se borra');
END;

-- ---------------------------------------------------------------------------
-- VISTAS DE TRABAJO
-- ---------------------------------------------------------------------------

-- Medidas activas que aplican a una actividad observada (todas las facetas de la regla presentes).
CREATE VIEW medida_propuesta AS
SELECT ao.id AS actividad_observada_id, m.id AS medida_id, r.id AS riesgo_id, m.texto, m.tipo, m.caracter
FROM actividad_observada ao
JOIN regla_aplicacion ra
JOIN medida m ON m.id = ra.medida_id AND m.estado = 'activa'
JOIN riesgo r ON r.id = ra.riesgo_id
WHERE NOT EXISTS (
    SELECT 1 FROM regla_faceta rf
    WHERE rf.regla_id = ra.id
      AND rf.valor_faceta_id NOT IN (
          SELECT valor_faceta_id FROM actividad_observada_faceta WHERE actividad_observada_id = ao.id)
);

-- Fuente legal de cada medida en formato de acta: 'Anexo IV R.D. 1627/1997'.
CREATE VIEW fuente_legal_texto AS
SELECT fm.medida_id,
       group_concat(
           CASE
               WHEN fm.criterio_autor = 1 THEN 'Criterio técnico'
               WHEN fm.bloque_norma_id IS NOT NULL THEN bn.cita_corta || ' ' || n.cita_corta
               ELSE dt.cita_corta || ', ' || at.codigo
           END, '. ') AS texto
FROM fuente_medida fm
LEFT JOIN bloque_norma bn ON bn.id = fm.bloque_norma_id
LEFT JOIN norma n ON n.id = bn.norma_id
LEFT JOIN apartado_tecnico at ON at.id = fm.apartado_tecnico_id
LEFT JOIN documento_tecnico dt ON dt.id = at.documento_id
GROUP BY fm.medida_id;

CREATE INDEX ix_bloque_norma_norma ON bloque_norma(norma_id, codigo);
CREATE INDEX ix_fuente_medida ON fuente_medida(medida_id);
CREATE INDEX ix_fuente_bloque ON fuente_medida(bloque_norma_id);
CREATE INDEX ix_regla_medida ON regla_aplicacion(medida_id);
CREATE INDEX ix_regla_faceta_valor ON regla_faceta(valor_faceta_id);
CREATE INDEX ix_documento_obra ON documento_obra(obra_id, tipo, vigente_desde);
CREATE INDEX ix_fragmento_documento ON fragmento_documento(documento_id, orden);
CREATE INDEX ix_visita_obra ON visita(obra_id, fecha);
CREATE INDEX ix_actividad_visita ON actividad_observada(visita_id, orden);
CREATE INDEX ix_actividad_empresa ON actividad_observada(empresa);
