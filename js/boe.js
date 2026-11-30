// Lectura de legislación consolidada del BOE.
// Funciones puras: sirven igual en el navegador y en las pruebas.

export const BOE_API = 'https://www.boe.es/datosabiertos/api/legislacion-consolidada/id/';

// Identificadores sugeridos. Al cargar se comprueba que el número de la norma
// aparece en el título devuelto por el BOE; si no coincide, la carga se rechaza.
export const BOE_ID_SUGERIDO = {
  '31/1995': 'BOE-A-1995-24292',
  '1627/1997': 'BOE-A-1997-22614',
  '1215/1997': 'BOE-A-1997-17824',
  '773/1997': 'BOE-A-1997-12735',
  '485/1997': 'BOE-A-1997-8668',
  '487/1997': 'BOE-A-1997-8670',
  '614/2001': 'BOE-A-2001-11881',
  '171/2004': 'BOE-A-2004-1848',
  '374/2001': 'BOE-A-2001-8436',
};

export class ErrorAccesoBOE extends Error {}

export function urlNorma(boeId) {
  return BOE_API + encodeURIComponent(boeId);
}

// Descarga la norma completa (metadatos y texto con todas sus versiones).
// Si el navegador no puede (CORS o red), lanza ErrorAccesoBOE para ofrecer la importación manual.
export async function descargarNorma(boeId, fetchImpl = fetch) {
  let resp;
  try {
    resp = await fetchImpl(urlNorma(boeId), { headers: { Accept: 'application/xml' } });
  } catch (e) {
    throw new ErrorAccesoBOE('El navegador no ha podido consultar la API del BOE (' + e.message + ').');
  }
  if (!resp.ok) throw new Error('El BOE respondió ' + resp.status + ' para ' + boeId);
  return await resp.text();
}

const fechaISO = (s) => (s && /^\d{8}$/.test(s)) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;

const limpiar = (s) => (s || '').replace(/\s+/g, ' ').trim();

// Convierte el XML del BOE en una estructura simple.
// Acepta la norma completa (/id/{id}), el texto (/texto) o un bloque (/texto/bloque/{b}).
export function parsearXmlBoe(xml, parser = new DOMParser()) {
  const doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('El archivo no es un XML válido del BOE');
  const meta = doc.getElementsByTagName('metadatos')[0];
  const tituloEl = meta ? meta.getElementsByTagName('titulo')[0] : null;
  const idEl = meta ? meta.getElementsByTagName('identificador')[0] : null;
  const bloques = [];
  for (const b of Array.from(doc.getElementsByTagName('bloque'))) {
    const versiones = [];
    for (const v of Array.from(b.getElementsByTagName('version'))) {
      const parrafos = [];
      for (const n of Array.from(v.children)) {
        const tag = n.tagName.toLowerCase();
        if (tag === 'p') parrafos.push({ clase: n.getAttribute('class') || '', texto: limpiar(n.textContent) });
        else if (tag === 'table') parrafos.push({ clase: 'tabla', texto: Array.from(n.getElementsByTagName('tr')).map(tr => Array.from(tr.children).map(c => limpiar(c.textContent)).join(' | ')).join('\n') });
        // blockquote = nota informativa del BOE: no forma parte del texto normativo
      }
      versiones.push({
        idNorma: v.getAttribute('id_norma'),
        fechaPublicacion: fechaISO(v.getAttribute('fecha_publicacion')),
        fechaVigencia: fechaISO(v.getAttribute('fecha_vigencia')),
        parrafos: parrafos.filter(p => p.texto),
      });
    }
    if (!versiones.length) continue; // entradas del índice, sin texto
    bloques.push({ id: b.getAttribute('id'), tipo: b.getAttribute('tipo'), titulo: limpiar(b.getAttribute('titulo')), versiones });
  }
  return {
    identificador: idEl ? limpiar(idEl.textContent) : null,
    titulo: tituloEl ? limpiar(tituloEl.textContent) : null,
    modificadoras: leerModificadoras(doc),
    bloques,
  };
}

const RE_BOE_ID = /BOE-A-\d{4}-\d+/g;
const RE_NORMA = /(Real Decreto Legislativo|Real Decreto-ley|Real Decreto|Ley Orgánica|Ley|Orden [A-ZÑ]+)\s+(\d+\/\d{4})/g;

// 'Real Decreto 2177/2004' -> 'R.D. 2177/2004'
export function citaNorma(tipo, numero) {
  const abreviado = { 'Real Decreto': 'R.D.', 'Real Decreto Legislativo': 'R.D. Legislativo', 'Real Decreto-ley': 'R.D.-ley' }[tipo] || tipo;
  return abreviado + ' ' + numero;
}

// Lee del análisis jurídico qué norma corresponde a cada identificador BOE citado.
// No depende de los nombres de elementos: busca identificadores BOE en atributos o en texto
// y, en el mismo elemento o en sus padres, el nombre de una norma ('Real Decreto 2177/2004').
// Devuelve { 'BOE-A-2004-19311': 'R.D. 2177/2004', ... }.
export function leerModificadoras(doc) {
  const res = {};
  const analisis = doc.getElementsByTagName('analisis')[0];
  if (!analisis) return res;
  const nombreEn = (texto, id) => {
    const corte = texto.indexOf(id) >= 0 ? texto.indexOf(id) : texto.length;
    const antes = [...texto.slice(0, corte).matchAll(RE_NORMA)];
    const m = antes.length ? antes[antes.length - 1] : [...texto.matchAll(RE_NORMA)][0];
    return m ? citaNorma(m[1], m[2]) : null;
  };
  for (const el of Array.from(analisis.getElementsByTagName('*'))) {
    const ids = new Set();
    for (const a of Array.from(el.attributes)) for (const id of a.value.match(RE_BOE_ID) || []) ids.add(id);
    if (el.children.length === 0) for (const id of limpiar(el.textContent).match(RE_BOE_ID) || []) ids.add(id);
    for (const id of ids) {
      if (res[id]) continue;
      // Del elemento hacia arriba, hasta dos niveles, sin salir del análisis.
      let nodo = el;
      for (let nivel = 0; nivel < 3 && nodo && nodo !== analisis; nivel++, nodo = nodo.parentElement) {
        const nombre = nombreEn(limpiar(nodo.textContent), id);
        if (nombre) { res[id] = nombre; break; }
      }
    }
  }
  return res;
}

// Último recurso: pregunta al BOE el título de la norma modificadora y extrae su nombre.
export async function citaDeNormaBoe(boeId, fetchImpl = fetch) {
  const urls = [BOE_API + encodeURIComponent(boeId) + '/metadatos'];
  for (const url of urls) {
    try {
      const resp = await fetchImpl(url, { headers: { Accept: 'application/xml' } });
      if (!resp.ok) continue;
      const m = [...(await resp.text()).matchAll(RE_NORMA)][0];
      if (m) return citaNorma(m[1], m[2]);
    } catch { /* sin acceso: se queda el código */ }
  }
  return null;
}

// 'Artículo 15' -> 'art. 15'; 'Artículo 32 bis.' -> 'art. 32 bis'; 'ANEXO IV' -> 'anexo IV'.
export function codigoDesdeTitulo(titulo, idBloque) {
  const t = limpiar(titulo).replace(/\.$/, '');
  let m = t.match(/^art[íi]culo\s+(\d+)(\s+(bis|ter|quater|quinquies))?/i);
  if (m) return 'art. ' + m[1] + (m[3] ? ' ' + m[3].toLowerCase() : '');
  m = t.match(/^anexo\s+([IVXLC]+|único|unico)\b/i);
  if (m) return 'anexo ' + (/^[IVXLC]+$/i.test(m[1]) ? m[1].toUpperCase() : 'único');
  if (/^anexo$/i.test(t)) return 'anexo';
  return 'boe:' + idBloque;
}

export function citaCortaDesdeCodigo(codigo) {
  if (codigo.startsWith('art. ')) return 'Art. ' + codigo.slice(5);
  if (codigo.startsWith('anexo')) return 'A' + codigo.slice(1);
  return '';
}

const normalizar = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Extrae del texto de un anexo un apartado concreto, p. ej. Parte C, punto 3 'Caídas de altura'.
// Devuelve null si no lo encuentra con seguridad.
export function extraerSubapartado(parrafos, parte, numero, titulo) {
  const textos = parrafos.map(p => p.texto);
  let inicioParte = 0;
  if (parte) {
    inicioParte = textos.findIndex(t => new RegExp('^parte\\s+' + parte + '\\b', 'i').test(normalizar(t)));
    if (inicioParte < 0) return null;
  }
  let finParte = textos.length;
  if (parte) {
    const sig = textos.findIndex((t, i) => i > inicioParte && /^parte\s+[a-z]\b/i.test(normalizar(t)));
    if (sig > 0) finParte = sig;
  }
  const tituloN = normalizar(titulo);
  const ini = textos.findIndex((t, i) => i > inicioParte && i < finParte &&
    normalizar(t).startsWith(numero + '.') && normalizar(t).includes(tituloN));
  if (ini < 0) return null;
  let fin = finParte;
  for (let i = ini + 1; i < finParte; i++) {
    const m = normalizar(textos[i]).match(/^(\d+)\.\s/);
    if (m && Number(m[1]) === Number(numero) + 1) { fin = i; break; }
  }
  return textos.slice(ini, fin).join('\n');
}

// 'anexo IV.C.3' -> { anexo: 'anexo IV', parte: 'C', numero: '3' }
export function analizarCodigoSubapartado(codigo) {
  const m = codigo.match(/^(anexo [IVXLC]+)\.([A-Z])\.(\d+)$/);
  return m ? { anexo: m[1], parte: m[2], numero: m[3] } : null;
}
