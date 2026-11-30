// Propuesta automática de citas: busca en el texto de la norma el fragmento
// que mejor sostiene cada medida. Solo propone; la cita la acepta el técnico.

const VACIAS = new Set(('para por con sin sobre entre desde hasta como cuando donde durante mediante segun ' +
  'deberan debera debe deben podran podra sera seran sean estar esten este esta estos estas ' +
  'cada todo toda todos todas otro otra otros otras dicho dicha dichos dichas mismo misma ' +
  'caso casos forma modo manera tanto cual cuales cuyo cuya siempre tambien solo menos ' +
  'presente real decreto articulo anexo apartado parte trabajo trabajos trabajadores trabajador ' +
  'medidas medida necesarias necesario adecuada adecuado adecuadas adecuados').split(' '));

const normalizar = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function raices(texto) {
  const res = new Set();
  for (const p of normalizar(texto).match(/[a-zñ]{4,}/g) || []) {
    if (VACIAS.has(p)) continue;
    const singular = p.length > 5 && p.endsWith('s') ? p.slice(0, -1) : p; // caídas -> caída
    res.add(singular.slice(0, 6));
  }
  return res;
}

// Divide un texto en fragmentos literales (subcadenas exactas): párrafos y, si son largos, frases.
export function fragmentar(texto) {
  const res = [];
  for (const linea of texto.split('\n')) {
    const l = linea.trim();
    if (l.length < 30) continue;
    if (l.length <= 500) { res.push(l); continue; }
    for (const m of l.matchAll(/[^.;:]+[.;:]?/g)) {
      const f = m[0].trim();
      if (f.length >= 30) res.push(f);
    }
  }
  return res;
}

// candidatos: [{ bloqueId, texto }]. Devuelve { bloqueId, cita, puntuacion } o null.
export function proponerCita(textoMedida, candidatos) {
  const consulta = raices(textoMedida);
  if (!consulta.size) return null;
  const frags = [];
  for (const c of candidatos) for (const f of fragmentar(c.texto)) frags.push({ bloqueId: c.bloqueId, cita: f, raices: raices(f) });
  if (!frags.length) return null;
  const df = new Map();
  for (const f of frags) for (const r of f.raices) df.set(r, (df.get(r) || 0) + 1);
  const N = frags.length;
  let mejor = null;
  for (const f of frags) {
    let p = 0;
    for (const r of consulta) if (f.raices.has(r)) p += Math.log(1 + N / df.get(r));
    p = p / (1 + f.cita.length / 1500);
    if (p > 0 && (!mejor || p > mejor.puntuacion)) mejor = { bloqueId: f.bloqueId, cita: f.cita, puntuacion: p };
  }
  return mejor;
}

const NO_CITABLE = /pre[áa]mbulo|firma|disposici[oó]n (final|derogatoria|transitoria)|^(indice|índice)$/i;

// Calcula propuestas para todas las fuentes sin verificar que tengan texto disponible.
export async function calcularPropuestas(db) {
  const fuentes = await db.all(`
    SELECT f.id AS fuente_id, f.medida_id, m.texto AS medida_texto, m.comprobacion, f.bloque_norma_id, b.codigo, b.norma_id, b.texto
    FROM fuente_medida f JOIN medida m ON m.id = f.medida_id JOIN bloque_norma b ON b.id = f.bloque_norma_id
    WHERE f.verificada = 0 AND f.criterio_autor = 0 AND m.estado IN ('borrador','revisar')`);
  const bloquesPorNorma = new Map();
  const propuestas = [];
  for (const f of fuentes) {
    let candidatos;
    if (f.codigo === 'texto completo') {
      if (!bloquesPorNorma.has(f.norma_id)) {
        const filas = await db.all(`SELECT id, titulo, texto FROM bloque_norma
          WHERE norma_id = ? AND texto IS NOT NULL AND vigente_hasta IS NULL AND codigo NOT LIKE 'anexo %.%.%'`, [f.norma_id]);
        bloquesPorNorma.set(f.norma_id, filas.filter(b => !NO_CITABLE.test(b.titulo || '')).map(b => ({ bloqueId: b.id, texto: b.texto })));
      }
      candidatos = bloquesPorNorma.get(f.norma_id);
    } else if (f.texto) {
      candidatos = [{ bloqueId: f.bloque_norma_id, texto: f.texto }];
    } else continue;
    const p = proponerCita(f.medida_texto + ' ' + (f.comprobacion || ''), candidatos);
    if (p) propuestas.push({ fuenteId: f.fuente_id, medidaId: f.medida_id, ...p });
  }
  return propuestas;
}

// Ordena los apartados de un documento por afinidad con una medida (el título pesa el doble).
// apartados: [{ id, titulo, texto }]. Devuelve [{ id, puntuacion }] de mayor a menor.
export function ordenarApartados(textoMedida, apartados) {
  const consulta = raices(textoMedida);
  const docs = apartados.map(a => ({ id: a.id, titulo: raices(a.titulo || ''), texto: raices(a.texto || ''), largo: (a.texto || '').length }));
  const df = new Map();
  for (const d of docs) for (const r of new Set([...d.titulo, ...d.texto])) df.set(r, (df.get(r) || 0) + 1);
  const N = docs.length || 1;
  return docs.map(d => {
    let p = 0;
    for (const r of consulta) {
      const idf = Math.log(1 + N / (df.get(r) || 1));
      if (d.titulo.has(r)) p += 2 * idf;
      if (d.texto.has(r)) p += idf;
    }
    return { id: d.id, puntuacion: p / (1 + d.largo / 20000) };
  }).filter(x => x.puntuacion > 0).sort((a, b) => b.puntuacion - a.puntuacion);
}
