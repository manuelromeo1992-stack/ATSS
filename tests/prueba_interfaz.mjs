// Prueba de la interfaz en Chrome real, con la base de datos servida desde SQLite de Node.
// Uso: node --no-warnings tests/prueba_interfaz.mjs   (antes: node tests/prueba_parser.mjs)
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import { cargarNorma } from '../js/cargar-norma.js';

const require = createRequire(import.meta.url);
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => readFileSync(path.join(raiz, f), 'utf8');

const s = new DatabaseSync(':memory:');
s.exec(leer('sql/schema.sql')); s.exec(leer('sql/seed_catalogo.sql'));
const db = { all: async (q, b = []) => s.prepare(q).all(...b).map(r => ({ ...r })), run: async (q, b = []) => { const r = s.prepare(q).run(...b); return { changes: r.changes, lastInsertRowid: Number(r.lastInsertRowid) }; } };
await cargarNorma(db, s.prepare("SELECT id FROM norma WHERE numero = '1627/1997'").get().id, JSON.parse(leer('tests/fixture_rd1627.json')), 'BOE-A-1997-22614');

// Texto de prueba para la Ley 31/1995 art. 15, para que MED-ALT-001 tenga todas sus fuentes.
s.prepare("UPDATE bloque_norma SET texto = ?, vigente_desde = '1996-02-10' WHERE codigo = 'art. 15' AND norma_id = (SELECT id FROM norma WHERE numero = '31/1995')")
  .run('Texto de prueba: adoptar medidas que antepongan la protección colectiva a la individual frente al riesgo de caída de los bordes.');

const FALSO_DB = `export const MIGRACIONES = {};
let clave = null, abierta = false;
const errClave = () => { const e = new Error('Contraseña o código incorrecto'); e.esClave = true; return e; };
export class BaseDatos {
  async init() { return { version: 'prueba', persistente: true, estado: 'legado' }; }
  async crear(p) { if (p.length < 10) throw new Error('corta'); clave = p; abierta = true; return { codigo: 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ' }; }
  async desbloquear({ password, codigo }) { if (codigo ? codigo !== 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ' : password !== clave) throw errClave(); abierta = true; return true; }
  async verificar(p) { if (p !== clave) throw errClave(); return true; }
  async cambiarPassword(n) { clave = n; return true; }
  async bloquear() { abierta = false; return true; }
  async guardar() { return true; }
  async prepararEsquema() { return 'existente'; }
  all(q, b = []) { if (!abierta) return Promise.reject(new Error('La app está bloqueada')); return window.__all(q, b); }
  run(q, b = []) { return window.__run(q, b); }
  async exportar() { return new Uint8Array([1, 2, 3]); }
  async cambios() { return 0; }
}`;

const servidor = http.createServer((req, res) => {
  const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (ruta === '/js/db.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(FALSO_DB); }
  if (ruta === '/sw.js') { res.writeHead(404); return res.end(); }
  try {
    const f = path.join(raiz, ruta === '/' ? 'index.html' : ruta);
    const cuerpo = readFileSync(f);
    res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }); res.end(cuerpo);
  } catch { res.writeHead(404); res.end(); }
}).listen(0);

const navegador = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const pagina = await navegador.newPage();
const errores = [];
pagina.on('pageerror', e => errores.push(e.message));
await pagina.exposeFunction('__all', async (q, b) => { try { return { ok: await db.all(q, b) }; } catch (e) { return { error: e.message }; } });
await pagina.exposeFunction('__run', async (q, b) => { try { return { ok: await db.run(q, b) }; } catch (e) { return { error: e.message }; } });
await pagina.addInitScript(() => {
  const envolver = (n) => { const f = window[n]; window[n] = async (q, b) => { const r = await f(q, b); if (r.error) throw new Error(r.error); return r.ok; }; };
  const esperarFn = setInterval(() => { if (window.__all && !window.__all.envuelta) { envolver('__all'); envolver('__run'); window.__all.envuelta = true; clearInterval(esperarFn); } }, 5);
});
const base = `http://localhost:${servidor.address().port}/`;
const fallos = [];
const esperar = (c, m) => { if (!c) fallos.push(m); };

await pagina.goto(base + '#normas');
// Primera vez: crear contraseña (rechaza si no coinciden), ver el código y continuar.
await pagina.waitForSelector('#f-crear');
await pagina.fill('#f-crear [name=p1]', 'andamio-rojo-en-la-torre-228');
await pagina.fill('#f-crear [name=p2]', 'otra-distinta-cosa');
await pagina.click('#f-crear button');
esperar((await pagina.textContent('#error-bloqueo')).includes('no coinciden'), 'detecta contraseñas distintas');
await pagina.fill('#f-crear [name=p2]', 'andamio-rojo-en-la-torre-228');
await pagina.click('#f-crear button');
await pagina.waitForSelector('.codigo-recuperacion');
await pagina.click('#f-codigo button');
esperar((await pagina.textContent('#error-bloqueo')).includes('Marca la casilla'), 'exige confirmar que se ha apuntado el código');
await pagina.check('#f-codigo [name=ok]');
await pagina.click('#f-codigo button');
await pagina.waitForSelector('tr[data-id]');
esperar(await pagina.isHidden('#bloqueo'), 'pantalla de bloqueo oculta tras crear');
esperar((await pagina.locator('tr[data-id]').count()) === 9, 'nueve normas');
esperar((await pagina.textContent('#estado-copia')).includes('Copia automática'), 'estado de la copia automática');

await pagina.click('nav a[href="#catalogo"]');
await pagina.waitForSelector('#ver-propuestas');
await pagina.click('#ver-propuestas');
await pagina.waitForSelector('.propuesta');
// Medida con todas sus fuentes en el RD 1627 (cargado en la prueba): se activa.
const completa = s.prepare(`SELECT m.id FROM medida m WHERE NOT EXISTS (SELECT 1 FROM fuente_medida f JOIN bloque_norma b ON b.id = f.bloque_norma_id
  WHERE f.medida_id = m.id AND (b.texto IS NULL OR b.codigo = 'texto completo')) AND EXISTS (SELECT 1 FROM fuente_medida f WHERE f.medida_id = m.id)`).all().map(r => r.id);
const enPagina = await pagina.locator('li[data-medida]').evaluateAll(ls => ls.map(l => Number(l.dataset.medida)));
const activable = enPagina.find(id => completa.includes(id));
if (activable) {
  await pagina.locator(`li[data-medida="${activable}"] .aceptar`).click();
  await pagina.waitForFunction(() => /activada|falta/i.test(document.querySelector('#aviso').textContent));
  esperar((await pagina.textContent('#aviso')).includes('activada'), 'aviso de medida activada: ' + await pagina.textContent('#aviso'));
  esperar(s.prepare("SELECT count(*) n FROM medida WHERE estado = 'activa'").get().n === 1, 'una medida activa en la base de datos');
} else console.log('(sin medida activable con el fixture)');
// Medida con una fuente de una norma no cargada en la prueba: acepta las citas y avisa de lo que falta.
const incompleta = s.prepare(`SELECT DISTINCT f.medida_id id FROM fuente_medida f JOIN bloque_norma b ON b.id = f.bloque_norma_id WHERE b.texto IS NULL`).all().map(r => r.id);
const selInc = incompleta.map(id => `li[data-medida="${id}"]`).join(',');
if (await pagina.locator(selInc).count()) {
  await pagina.locator(selInc).first().locator('.aceptar').click();
  await pagina.waitForFunction(() => /falta/i.test(document.querySelector('#aviso').textContent));
}

await pagina.click('nav a[href="#copia"]');
await pagina.waitForSelector('#bloquear-ahora');
// Bloquear y desbloquear: contraseña incorrecta y luego la buena.
await pagina.click('#bloquear-ahora');
await pagina.waitForSelector('#f-abrir');
await pagina.fill('#f-abrir [name=p]', 'mal');
await pagina.click('#f-abrir button');
await pagina.waitForFunction(() => document.querySelector('#error-bloqueo').textContent.includes('incorrecta'));
await pagina.fill('#f-abrir [name=p]', 'andamio-rojo-en-la-torre-228');
await pagina.click('#f-abrir button');
await pagina.waitForSelector('#bloquear-ahora');
esperar(await pagina.isHidden('#bloqueo'), 'desbloqueada');
// Recuperación con el código.
await pagina.click('#bloquear-ahora');
await pagina.waitForSelector('#olvido');
await pagina.click('#olvido');
await pagina.fill('#f-recuperar [name=c]', 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ');
await pagina.fill('#f-recuperar [name=p1]', 'nueva-frase-de-la-subestacion');
await pagina.fill('#f-recuperar [name=p2]', 'nueva-frase-de-la-subestacion');
await pagina.click('#f-recuperar button');
await pagina.waitForSelector('#bloquear-ahora');
esperar(await pagina.isHidden('#bloqueo'), 'recuperada con el código');

await pagina.click('nav a[href="#normas"]');
await pagina.waitForSelector('button.ver');
await pagina.locator('button.ver').first().click();
await pagina.waitForSelector('a[data-bloque]');
await pagina.locator('a[data-bloque]').filter({ hasText: 'art. 18' }).click();
await pagina.waitForSelector('.texto-bloque:not([hidden])');
esperar((await pagina.textContent('.texto-bloque:not([hidden])')).includes('redacción dada por R.D. 2177/2004'), 'muestra la norma modificadora');

esperar(errores.length === 0, 'errores de página: ' + errores.join(' | '));
await navegador.close(); servidor.close();
console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : 'Interfaz: todo correcto');
process.exit(fallos.length ? 1 : 0);
