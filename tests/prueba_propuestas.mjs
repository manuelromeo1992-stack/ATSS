// Prueba de la propuesta automática de citas.
// Uso: node --no-warnings tests/prueba_propuestas.mjs   (antes: node tests/prueba_parser.mjs)
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { proponerCita, fragmentar, calcularPropuestas } from '../js/proponer.js';
import { cargarNorma } from '../js/cargar-norma.js';

const fallos = [];
const esperar = (c, m) => { if (!c) fallos.push(m); };

// 1. Fragmentos literales.
const texto = 'a) Primer párrafo de prueba bastante largo para contar.\nb) Segundo.\nc) Las plataformas deberán protegerse mediante barandillas u otro sistema de protección colectiva de seguridad equivalente.';
const fr = fragmentar(texto);
esperar(fr.every(f => texto.includes(f)), 'los fragmentos son subcadenas exactas');
esperar(!fr.includes('b) Segundo.'), 'descarta fragmentos muy cortos');

// 2. Elige el fragmento que corresponde a la medida.
const p = proponerCita('Proteger los bordes con riesgo de caída mediante protección colectiva (barandillas, redes)', [{ bloqueId: 1, texto }]);
esperar(p && p.cita.startsWith('c) Las plataformas'), 'elige el párrafo de barandillas: ' + (p && p.cita));

// 3. Elige el bloque correcto entre varios ('texto completo').
const p2 = proponerCita('Uso de equipos de protección individual adecuados', [
  { bloqueId: 10, texto: 'Artículo 4. Los equipos de trabajo serán revisados periódicamente por personal competente y autorizado.' },
  { bloqueId: 11, texto: 'Artículo 3. El empresario proporcionará equipos de protección individual adecuados y velará por su uso efectivo.' },
]);
esperar(p2 && p2.bloqueId === 11, 'elige el artículo de los EPI');

// 4. Integración: propuestas sobre la base de datos y aceptación con los disparadores.
const leer = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const s = new DatabaseSync(':memory:');
s.exec(leer('sql/schema.sql')); s.exec(leer('sql/seed_catalogo.sql'));
const db = { all: async (q, b = []) => s.prepare(q).all(...b).map(r => ({ ...r })), run: async (q, b = []) => { const r = s.prepare(q).run(...b); return { lastInsertRowid: Number(r.lastInsertRowid) }; } };
const id = s.prepare("SELECT id FROM norma WHERE numero = '1627/1997'").get().id;
await cargarNorma(db, id, JSON.parse(leer('tests/fixture_rd1627.json')), 'BOE-A-1997-22614');
const props = await calcularPropuestas(db);
const deC3 = props.find(x => s.prepare('SELECT codigo FROM bloque_norma WHERE id = ?').get(x.bloqueId).codigo === 'anexo IV.C.3');
esperar(deC3, 'hay propuestas sobre el Anexo IV C.3');
for (const x of props) {
  s.prepare('UPDATE fuente_medida SET bloque_norma_id = ?, cita_literal = ?, verificada = 1 WHERE id = ?').run(x.bloqueId, x.cita, x.fuenteId);
}
esperar(s.prepare('SELECT count(*) n FROM fuente_medida WHERE verificada = 1').get().n === props.length, 'todas las propuestas pasan el control de cita literal');

console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : `Propuestas: todo correcto (${props.length} propuestas sobre el fixture)`);
process.exit(fallos.length ? 1 : 0);
