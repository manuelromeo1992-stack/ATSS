// Prueba del parser en Chrome real (DOMParser), con Playwright.
// Uso: node tests/prueba_parser.mjs
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const servidor = http.createServer((req, res) => {
  const f = path.join(raiz, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  try {
    const tipo = f.endsWith('.js') || f.endsWith('.mjs') ? 'text/javascript' : f.endsWith('.xml') ? 'application/xml' : 'text/html';
    const cuerpo = readFileSync(f);
    res.writeHead(200, { 'Content-Type': tipo }); res.end(cuerpo);
  } catch { res.writeHead(404); res.end(); }
}).listen(0);
const puerto = servidor.address().port;

const navegador = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const pagina = await navegador.newPage();
await pagina.goto(`http://localhost:${puerto}/index.html`, { waitUntil: 'domcontentloaded' }).catch(() => {});
const resultado = await pagina.evaluate(async () => {
  const boe = await import('/js/boe.js');
  const xml = await (await fetch('/tests/fixture_rd1627.xml')).text();
  const parsed = boe.parsearXmlBoe(xml);
  const an4 = parsed.bloques.find(b => b.id === 'an4');
  return {
    parsed,
    sub: boe.extraerSubapartado(an4.versiones[0].parrafos, 'C', '3', 'Caídas de altura'),
    subA: boe.extraerSubapartado(an4.versiones[0].parrafos, 'A', '3', 'Instalaciones de suministro y reparto de energía'),
    codigos: ['Artículo 15', 'Artículo 32 bis.', 'ANEXO IV', 'Disposición final primera'].map((t, i) => boe.codigoDesdeTitulo(t, 'x' + i)),
  };
});
await navegador.close();
servidor.close();

const fallos = [];
const esperar = (cond, msg) => { if (!cond) fallos.push(msg); };
esperar(resultado.parsed.titulo.includes('1627/1997'), 'título de metadatos');
esperar(resultado.parsed.bloques.length === 4, 'cuatro bloques');
esperar(resultado.parsed.modificadoras['BOE-A-2004-19311'] === 'R.D. 2177/2004', 'norma modificadora: ' + JSON.stringify(resultado.parsed.modificadoras));
esperar(resultado.parsed.modificadoras['BOE-A-2006-9017'] === 'R.D. 604/2006', 'segunda norma modificadora');
esperar(resultado.parsed.modificadoras['BOE-A-2010-4765'] === 'R.D. 337/2010', 'id en atributo id_norma');
esperar(resultado.parsed.modificadoras['BOE-A-2003-23514'] === 'Ley 54/2003', 'id en elemento hermano del texto');
esperar(resultado.parsed.bloques[0].versiones[0].fechaVigencia === '1997-12-25', 'fecha de vigencia ISO');
esperar(!JSON.stringify(resultado.parsed).includes('Nota informativa'), 'las notas informativas no se guardan');
esperar(resultado.sub === '3. Caídas de altura:\na) Las plataformas de prueba deberán protegerse con barandillas.\nb) Segundo párrafo de prueba.', 'subapartado C.3: ' + JSON.stringify(resultado.sub));
esperar(resultado.subA === '3. Instalaciones de suministro y reparto de energía.\nTexto de prueba A3.', 'subapartado A.3: ' + JSON.stringify(resultado.subA));
esperar(JSON.stringify(resultado.codigos) === JSON.stringify(['art. 15', 'art. 32 bis', 'anexo IV', 'boe:x3']), 'códigos: ' + resultado.codigos);
writeFileSync(path.join(raiz, 'tests/fixture_rd1627.json'), JSON.stringify(resultado.parsed, null, 1));
console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : 'Parser: todo correcto');
process.exit(fallos.length ? 1 : 0);
