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
  async cifrar(b) { return b; }
  async descifrar(b) { return new Uint8Array(b); }
  async prepararEsquema() { return 'existente'; }
  all(q, b = []) { if (!abierta) return Promise.reject(new Error('La app está bloqueada')); return window.__all(q, b); }
  run(q, b = []) { return window.__run(q, b); }
  async exportar() { return new Uint8Array([1, 2, 3]); }
  async cambios() { return 0; }
}`;

// pdf.js simulado: un PSS de 4 páginas con índice, apartados y una página con DNI.
const FALSO_PDFJS = `
const pags = [
  [['ÍNDICE',14],['1. Objeto ........ 2',10],['6.3.2 Estrobado e izado ...... 3',10],['Anexo I ........ 4',10],['Firmas ....... 5',10],['Planos ....... 6',10]],
  [['1. OBJETO',13],['El presente plan desarrolla el estudio de seguridad.',10]],
  [['6.5 Trabajos junto a cauces',12],['Se dispondrá de chaleco salvavidas y aro con cabo en los trabajos con riesgo de caída al agua.',10],['6.3.2 Procedimiento de estrobado e izado',12],['Se utilizarán eslingas adecuadas a la carga y se balizará la vertical de la carga prohibiendo el paso.',10],['6.4 Trabajos en altura',12],['Protección colectiva frente a caídas en los bordes mediante barandillas.',10]],
  [['ANEXO I. RELACIÓN DE TRABAJADORES',13],['Juan Pérez 12345678Z Apto',10],['Luis García 87654321X Apto',10]],
];
export const GlobalWorkerOptions = {};
export function getDocument() {
  return { promise: Promise.resolve({ numPages: pags.length, getPage: async (n) => ({
    getTextContent: async () => ({ styles: {}, items: pags[n - 1].map(([str, tam], i) => ({ str, transform: [tam, 0, 0, tam, 50, 800 - i * 20], fontName: 'f' })) }),
  }) }) };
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
const contexto = await navegador.newContext({ acceptDownloads: true });
const pagina = await contexto.newPage();
const errores = [];
pagina.on('pageerror', e => errores.push(e.message));
await pagina.exposeFunction('__all', async (q, b) => { try { return { ok: await db.all(q, b) }; } catch (e) { return { error: e.message }; } });
await pagina.exposeFunction('__run', async (q, b) => { try { return { ok: await db.run(q, b) }; } catch (e) { return { error: e.message }; } });
await pagina.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@*/build/pdf.min.mjs', r => r.fulfill({ contentType: 'text/javascript', body: FALSO_PDFJS, headers: { 'access-control-allow-origin': '*' } }));
await pagina.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@*/build/pdf.worker.min.mjs', r => r.fulfill({ contentType: 'text/javascript', body: '', headers: { 'access-control-allow-origin': '*' } }));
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

// --- Bloque 3: obra, PSS, diagnóstico, búsqueda y asignación
await pagina.click('nav a[href="#obras"]');
await pagina.waitForSelector('#nueva-obra');
await pagina.fill('#nueva-obra [name=nombre]', 'L400 kV Minglanilla - Requena');
await pagina.fill('#nueva-obra [name=promotor]', 'Promotor de prueba');
await pagina.click('#nueva-obra button');
await pagina.waitForSelector('#cargar-doc');
await pagina.fill('#cargar-doc [name=titulo]', 'PSS L400 kV');
await pagina.fill('#cargar-doc [name=fecha]', '2026-10-01');
await pagina.setInputFiles('#cargar-doc [name=archivo]', { name: 'pss.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prueba') });
await pagina.click('#cargar-doc button');
await pagina.waitForSelector('#guardar-doc');
const lista = await pagina.textContent('.lista-apartados');
esperar(lista.includes('6.3.2  Procedimiento de estrobado e izado'), 'diagnóstico: apartado 6.3.2: ' + lista);
esperar(!lista.includes('Firmas'), 'diagnóstico: no usa el índice');
esperar(await pagina.isChecked('.excluir[value="4"]'), 'página 4 con DNI marcada para excluir');
await pagina.click('#guardar-doc');
await pagina.waitForFunction(() => /Documento guardado/.test(document.querySelector('#aviso').textContent));
esperar(!s.prepare("SELECT group_concat(texto) t FROM fragmento_documento").get().t.includes('12345678Z'), 'los DNI no se guardan');
esperar(s.prepare("SELECT count(*) n FROM documento_obra WHERE vigente_desde = '2026-10-01'").get().n === 1, 'documento con su vigencia');
await pagina.fill('#buscar-pss [name=q]', 'eslingas');
await pagina.click('#buscar-pss button');
await pagina.waitForSelector('.lista-bloques li');
esperar((await pagina.textContent('.lista-bloques')).includes('6.3.2'), 'búsqueda en el PSS');
// Mismo archivo otra vez: aviso de duplicado.
await pagina.setInputFiles('#cargar-doc [name=archivo]', { name: 'pss.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prueba') });
await pagina.fill('#cargar-doc [name=titulo]', 'repetido');
await pagina.click('#cargar-doc button');
await pagina.waitForFunction(() => /ya está cargado/.test(document.querySelector('#aviso').textContent));
// Asignación: MED-ALT-001 (barandillas) debe sugerir 6.4 Trabajos en altura.
await pagina.click('a[href^="#asignar-"] button');
await pagina.waitForSelector('li[data-medida] .apartado');
const sugerido = await pagina.locator('li[data-medida] .apartado').first().evaluate(sel => sel.options[sel.selectedIndex].text);
const medidaActiva = s.prepare("SELECT codigo FROM medida WHERE estado = 'activa'").get().codigo;
const esperado = { 'MED-ALT-001': ['6.4', 'Trabajos en altura PSS'], 'MED-AGU-001': ['6.5', 'Trabajos junto a cauces PSS'] }[medidaActiva];
esperar(esperado && sugerido.includes(esperado[0]), `sugerencia para ${medidaActiva}: ` + sugerido);
esperar(esperado && (await pagina.locator('li[data-medida] .cita').first().inputValue()) === esperado[1], 'cita del apartado para el acta');
await pagina.locator('li[data-medida] .guardar-asig').first().click();
await pagina.waitForFunction(() => /Apartado asignado/.test(document.querySelector('#aviso').textContent));
esperar(esperado && s.prepare('SELECT cita_corta FROM apartado_pss_medida').get()?.cita_corta === esperado[1], 'asignación guardada');

// Eliminar el documento.
await pagina.click('nav a[href="#obras"]');
await pagina.waitForSelector('#nueva-obra');
await pagina.click('.lista-medidas a');
await pagina.waitForSelector('a[href^="#documento-"]');
await pagina.click('a[href^="#documento-"]');
await pagina.waitForSelector('#eliminar-doc');
pagina.once('dialog', d => d.accept());
await pagina.click('#eliminar-doc');
await pagina.waitForFunction(() => /Documento eliminado/.test(document.querySelector('#aviso').textContent));
esperar(s.prepare('SELECT count(*) n FROM documento_obra').get().n === 0 && s.prepare('SELECT count(*) n FROM apartado_pss_medida').get().n === 0, 'documento y asignaciones eliminados');

// --- Bloque 4: visita en campo, exportación, importación y acta
// Medida activa para izados, con su apartado del PSS asignado en la obra.
const mIza = s.prepare("SELECT id FROM medida WHERE codigo = 'MED-IZA-003'").get().id;
s.prepare('DELETE FROM fuente_medida WHERE medida_id = ? AND orden > 1').run(mIza);
s.prepare("UPDATE fuente_medida SET cita_literal = 'deberán protegerse con barandillas', verificada = 1, bloque_norma_id = (SELECT id FROM bloque_norma WHERE codigo = 'anexo IV.C.3' AND vigente_hasta IS NULL LIMIT 1) WHERE medida_id = ?").run(mIza);
s.prepare("UPDATE medida SET estado = 'activa' WHERE id = ?").run(mIza);
const obraId = s.prepare('SELECT id FROM obra').get().id;
s.prepare("INSERT INTO apartado_pss_medida (obra_id, medida_id, fragmento_id, cita_corta) VALUES (?, ?, NULL, 'Procedimiento de estrobado e izado PSS')").run(obraId, mIza);

await pagina.waitForSelector('#nueva-visita', { state: 'attached' });
await pagina.click('#nueva-visita');
await pagina.waitForSelector('#nueva-actividad');
const actIza = s.prepare("SELECT id FROM valor_faceta WHERE codigo = 'ACT-IZA-CAMGRUA'").get().id;
await pagina.selectOption('#nueva-actividad [name=actividad]', String(actIza));
esperar((await pagina.inputValue('#nueva-actividad [name=titulo]')) === 'Izado con camión grúa', 'título por defecto de la actividad');
await pagina.fill('#nueva-actividad [name=empresa]', 'Tecuni');
await pagina.click('#nueva-actividad button');
await pagina.waitForSelector('li[data-actividad] .medidas-visita li');
const mvTexto = s.prepare('SELECT texto_final FROM medida_visita').get()?.texto_final || '';
esperar(mvTexto.startsWith('Balizar y delimitar la zona de izado') && mvTexto.includes('Anexo IV, Parte C, 3 R.D. 1627/1997.') && mvTexto.endsWith('Procedimiento de estrobado e izado PSS.'), 'texto de la medida en formato acta: ' + mvTexto);
await pagina.fill('li[data-actividad] .medida-propia', 'Revisar el estado del gancho de la grúa');
await pagina.click('li[data-actividad] .anadir-medida');
await pagina.waitForFunction(() => document.querySelectorAll('li[data-actividad] .medidas-visita li').length === 2);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
await pagina.setInputFiles('li[data-actividad] .fotos-actividad', { name: 'foto.png', mimeType: 'image/png', buffer: png });
await pagina.waitForSelector('li[data-actividad] .miniatura img');
await pagina.click('li[data-actividad] .ver-pss');
await pagina.waitForSelector('li[data-actividad] .pss-sugerido:not([hidden])');
await pagina.locator('.anadir-doc').first().click();
await pagina.waitForSelector('li[data-comprobacion] textarea');
await pagina.fill('#nueva-recomendacion [name=empresa]', 'Tecuni');
await pagina.fill('#nueva-recomendacion [name=texto]', 'Mantener el cabrestante alejado de la vertical del izado.');
await pagina.click('#nueva-recomendacion button');
await pagina.waitForSelector('li[data-recomendacion]');
esperar(s.prepare('SELECT count(*) n FROM foto_contenido').get().n === 1, 'foto guardada en la base');

// Exportar (descarga) y volver a importar: sustituye la misma visita, no la duplica.
const [descarga] = await Promise.all([pagina.waitForEvent('download'), pagina.click('#exportar-visita')]);
esperar(descarga.suggestedFilename().endsWith('.atssv'), 'archivo de visita: ' + descarga.suggestedFilename());
const ruta = await descarga.path();
esperar(s.prepare('SELECT exportada_en FROM visita').get().exportada_en, 'visita marcada como exportada');
await pagina.click('nav a[href="#obras"]');
await pagina.click('.lista-medidas a');
await pagina.waitForSelector('#importar-visita', { state: 'attached' });
await pagina.setInputFiles('#importar-visita', ruta);
await pagina.waitForSelector('table.acta');
esperar(s.prepare('SELECT count(*) n FROM visita').get().n === 1, 'importar la misma visita la sustituye');
esperar(s.prepare('SELECT count(*) n FROM medida_visita').get().n === 2 && s.prepare('SELECT count(*) n FROM foto_contenido').get().n === 1, 'la visita importada conserva medidas y foto');

// Acta: copiar y emitir.
await contexto.grantPermissions(['clipboard-read', 'clipboard-write']);
const tablaActa = await pagina.textContent('table.acta');
esperar(tablaActa.includes('Procedimiento de estrobado e izado PSS.') && tablaActa.includes('Revisar el estado del gancho de la grúa.'), 'el acta muestra las medidas');
await pagina.locator('table.acta .copiar').nth(2).click();
const copiado = await pagina.evaluate(() => navigator.clipboard.readText());
esperar(copiado.split('\n').length === 2 && copiado.includes('Procedimiento de estrobado e izado PSS.'), 'copia la casilla de medidas: ' + copiado);
esperar((await pagina.textContent('main')).includes('A1-Izado con camión grúa-1.jpg'), 'nombre de la foto en el acta');
await pagina.click('#emitir');
await pagina.waitForFunction(() => /Acta emitida/.test(document.querySelector('#aviso').textContent));
const acta = s.prepare('SELECT * FROM acta_preparada').get();
esperar(acta && acta.emitida_en && JSON.parse(acta.versiones_usadas).bloques.length >= 1 && s.prepare('SELECT estado FROM visita').get().estado === 'emitida', 'acta emitida con versiones');
// Una visita emitida no se sobrescribe al importar.
await pagina.click('nav a[href="#obras"]');
await pagina.click('.lista-medidas a');
await pagina.waitForSelector('#importar-visita', { state: 'attached' });
await pagina.setInputFiles('#importar-visita', ruta);
await pagina.waitForFunction(() => /ya está emitida/.test(document.querySelector('#aviso').textContent));

esperar(errores.length === 0, 'errores de página: ' + errores.join(' | '));
await navegador.close(); servidor.close();
console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : 'Interfaz: todo correcto');
process.exit(fallos.length ? 1 : 0);
