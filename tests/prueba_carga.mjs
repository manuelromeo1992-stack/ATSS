// Prueba de la carga de normas y de las reglas del catálogo con SQLite de Node.
// Uso: node --no-warnings tests/prueba_carga.mjs   (antes: node tests/prueba_parser.mjs)
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { cargarNorma } from '../js/cargar-norma.js';

const raiz = new URL('..', import.meta.url);
const leer = (f) => readFileSync(new URL(f, raiz), 'utf8');

// Mismo contrato que js/db.js, sobre SQLite de Node.
const s = new DatabaseSync(':memory:');
const db = {
  async all(sql, bind = []) { return s.prepare(sql).all(...bind).map(r => ({ ...r })); },
  async run(sql, bind = []) { const r = s.prepare(sql).run(...bind); return { changes: r.changes, lastInsertRowid: Number(r.lastInsertRowid) }; },
  async script(sql) { s.exec(sql); },
};
await db.script('PRAGMA foreign_keys = ON');
await db.script(leer('sql/schema.sql'));
await db.script(leer('sql/seed_catalogo.sql'));

const fallos = [];
const esperar = (cond, msg) => { if (!cond) fallos.push(msg); };
const uno = async (sql, bind) => (await db.all(sql, bind))[0];

const parsed = JSON.parse(leer('tests/fixture_rd1627.json'));
const [{ id: rd1627 }] = await db.all("SELECT id FROM norma WHERE numero = '1627/1997'");
const [{ id: ley31 }] = await db.all("SELECT id FROM norma WHERE numero = '31/1995'");

// 1. Una norma que no corresponde se rechaza.
try { await cargarNorma(db, ley31, parsed, 'BOE-A-1997-22614'); fallos.push('cargó el RD 1627 sobre la Ley 31/1995'); }
catch (e) { esperar(/no corresponde/.test(e.message), 'mensaje de norma equivocada'); }

// 2. Primera carga.
const inf = await cargarNorma(db, rd1627, parsed, 'BOE-A-1997-22614');
esperar(inf.subapartados.includes('anexo IV.C.3'), 'localiza Anexo IV C.3');
esperar(inf.subapartados.includes('anexo IV.A.3'), 'localiza Anexo IV A.3');
esperar(inf.sinLocalizar.includes('anexo IV.C.6'), 'C.6 no está en el fixture y se informa');
const c3 = await uno("SELECT id, texto, vigente_desde FROM bloque_norma WHERE norma_id = ? AND codigo = 'anexo IV.C.3' AND vigente_hasta IS NULL", [rd1627]);
esperar(c3 && c3.texto.startsWith('3. Caídas de altura') && c3.vigente_desde === '1997-12-25', 'texto y vigencia de C.3');
const art7 = await uno("SELECT texto FROM bloque_norma WHERE norma_id = ? AND codigo = 'art. 7'", [rd1627]);
esperar(art7 && art7.texto.includes('Texto de prueba del artículo siete'), 'rellena el artículo 7 del catálogo');
const a18 = await db.all("SELECT vigente_desde, vigente_hasta, modificada_por, modificada_por_cita FROM bloque_norma WHERE norma_id = ? AND codigo = 'art. 18' ORDER BY vigente_desde", [rd1627]);
esperar(a18.length === 2 && a18[0].modificada_por === null && a18[1].modificada_por === 'BOE-A-2004-19311' && a18[1].modificada_por_cita === 'R.D. 2177/2004', 'redacción dada por: ' + JSON.stringify(a18));
esperar(inf.redaccionesNuevas.length === 0, 'primera carga sin redacciones nuevas');
const fts = await db.all("SELECT rowid FROM bloque_norma_fts WHERE bloque_norma_fts MATCH 'barandillas'");
esperar(fts.length >= 1, 'búsqueda de texto completo');

// 3. Verificar una cita y activar una medida (MED-ALT-001 cita C.3 y Ley 31 art. 15).
const f = await db.all("SELECT f.id, b.codigo FROM fuente_medida f JOIN bloque_norma b ON b.id = f.bloque_norma_id JOIN medida m ON m.id = f.medida_id WHERE m.codigo = 'MED-ALT-001' ORDER BY f.orden");
try { await db.run('UPDATE fuente_medida SET cita_literal = ?, verificada = 1 WHERE id = ?', ['texto que no existe', f[0].id]); fallos.push('aceptó una cita inventada'); } catch {}
await db.run('UPDATE fuente_medida SET cita_literal = ?, verificada = 1 WHERE id = ?', ['deberán protegerse con barandillas', f[0].id]);
await db.run('DELETE FROM fuente_medida WHERE id = ?', [f[1].id]); // la Ley 31/1995 no está cargada en la prueba
await db.run("UPDATE medida SET estado = 'activa' WHERE codigo = 'MED-ALT-001'");
// MED-ALT-004 cita C.2, que existe en el fixture: se verifica con una frase que seguirá en la segunda redacción
const f4 = await uno("SELECT f.id FROM fuente_medida f JOIN medida m ON m.id = f.medida_id WHERE m.codigo = 'MED-ALT-004'");
await db.run('UPDATE fuente_medida SET cita_literal = ?, verificada = 1 WHERE id = ?', ['caída de objetos', f4.id]);
await db.run("UPDATE medida SET estado = 'activa' WHERE codigo = 'MED-ALT-004'");

// 4. Recarga idéntica: no duplica nada.
const antes = (await uno('SELECT count(*) n FROM bloque_norma')).n;
await cargarNorma(db, rd1627, parsed, 'BOE-A-1997-22614');
esperar((await uno('SELECT count(*) n FROM bloque_norma')).n === antes, 'una recarga idéntica no duplica bloques');

// 5. Nueva redacción del Anexo IV: C.3 cambia y C.2 no.
const nuevo = structuredClone(parsed);
const an4 = nuevo.bloques.find(b => b.id === 'an4');
const v2 = structuredClone(an4.versiones[0]);
v2.idNorma = 'BOE-A-2030-1'; v2.fechaPublicacion = '2030-01-10'; v2.fechaVigencia = '2030-02-01';
v2.parrafos = v2.parrafos.map(p => p.texto.startsWith('a) Las plataformas') ? { ...p, texto: 'a) Redacción nueva sin la frase anterior.' } : p);
an4.versiones.push(v2);
const inf2 = await cargarNorma(db, rd1627, nuevo, 'BOE-A-1997-22614');
esperar(inf2.redaccionesNuevas.includes('anexo IV'), 'informa de la redacción nueva del anexo IV');

// 6. Primera carga de una norma que ya trae dos redacciones: no es una 'redacción nueva'.
const s2 = new DatabaseSync(':memory:');
const db2 = { all: async (q, b = []) => s2.prepare(q).all(...b).map(r => ({ ...r })), run: async (q, b = []) => { const r = s2.prepare(q).run(...b); return { lastInsertRowid: Number(r.lastInsertRowid) }; } };
s2.exec(leer('sql/schema.sql')); s2.exec(leer('sql/seed_catalogo.sql'));
const inf3 = await cargarNorma(db2, rd1627, nuevo, 'BOE-A-1997-22614');
esperar(inf3.redaccionesNuevas.length === 0, 'primera carga sin falsas redacciones nuevas: ' + inf3.redaccionesNuevas);
const m1 = await uno("SELECT estado FROM medida WHERE codigo = 'MED-ALT-001'");
const m4 = await uno("SELECT estado FROM medida WHERE codigo = 'MED-ALT-004'");
esperar(m1.estado === 'revisar', 'C.3 cambia: MED-ALT-001 pasa a revisar (' + m1.estado + ')');
esperar(m4.estado === 'activa', 'C.2 conserva la cita: MED-ALT-004 sigue activa (' + m4.estado + ')');
esperar(inf2.medidasARevisar === 1, 'informe: una medida a revisar');
const versiones = await db.all("SELECT vigente_desde, vigente_hasta FROM bloque_norma WHERE norma_id = ? AND codigo = 'anexo IV.C.3' ORDER BY vigente_desde", [rd1627]);
esperar(versiones.length === 2 && versiones[0].vigente_hasta === '2030-02-01' && versiones[1].vigente_hasta === null, 'histórico de redacciones de C.3');
const fuenteNueva = await uno("SELECT b.vigente_desde FROM fuente_medida f JOIN bloque_norma b ON b.id = f.bloque_norma_id JOIN medida m ON m.id = f.medida_id WHERE m.codigo = 'MED-ALT-004'");
esperar(fuenteNueva.vigente_desde === '2030-02-01', 'la fuente apunta a la redacción vigente');

console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : 'Carga de normas: todo correcto');
process.exit(fallos.length ? 1 : 0);
