// Análisis de un PSS (u otro documento de obra) a partir del texto extraído del PDF.
// Funciones puras: reciben las líneas de cada página y devuelven apartados, sin tocar la red.
//
// Línea: { texto, tam (altura de letra), negrita, pagina, y }

const limpiar = (s) => s.replace(/\s+/g, ' ').trim();
const normalizar = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Agrupa los fragmentos de texto de pdf.js en líneas (mismo y, ordenados por x).
// items: [{ str, x, y, tam, fuente }]
export function construirLineas(items, pagina) {
  const filas = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const tol = Math.max(2, (it.tam || 10) * 0.4);
    let fila = filas.find(f => Math.abs(f.y - it.y) <= tol);
    if (!fila) { fila = { y: it.y, items: [] }; filas.push(fila); }
    fila.items.push(it);
  }
  filas.sort((a, b) => b.y - a.y); // pdf.js: y crece hacia arriba
  return filas.map(f => {
    f.items.sort((a, b) => a.x - b.x);
    let unido = '';
    f.items.forEach((it, i) => {
      if (i === 0) { unido = it.str; return; }
      const prev = f.items[i - 1];
      // Con anchura conocida, solo hay espacio si hay hueco visible; si no, se separa como antes.
      const hueco = prev.ancho ? it.x - (prev.x + prev.ancho) : Infinity;
      const espacio = /\s$/.test(unido) || /^\s/.test(it.str) || hueco > (it.tam || 10) * 0.18;
      unido += (espacio ? ' ' : '') + it.str;
    });
    const texto = limpiar(unido);
    const tam = Math.max(...f.items.map(i => i.tam || 0));
    const letras = f.items.reduce((n, i) => n + i.str.length, 0);
    const negritas = f.items.filter(i => /bold|black|heavy|negrita/i.test(i.fuente || '')).reduce((n, i) => n + i.str.length, 0);
    return { texto, tam, negrita: letras > 0 && negritas / letras > 0.6, pagina, y: f.y };
  }).filter(l => l.texto);
}

// Quita cabeceras y pies repetidos (texto igual, sin números, en más de un tercio de las páginas).
export function quitarRepetidas(paginas) {
  const n = paginas.length;
  if (n < 3) return paginas;
  const clave = (t) => normalizar(t).replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  const cuenta = new Map();
  for (const p of paginas) {
    const vistos = new Set();
    const extremos = [...p.lineas.slice(0, 4), ...p.lineas.slice(-4)];
    for (const l of extremos) { const k = clave(l.texto); if (!vistos.has(k)) { vistos.add(k); cuenta.set(k, (cuenta.get(k) || 0) + 1); } }
  }
  const repetidas = new Set([...cuenta].filter(([k, c]) => c >= Math.max(3, n / 3) && k.length < 160).map(([k]) => k));
  return paginas.map(p => ({ ...p, lineas: p.lineas.filter((l, i) => !(repetidas.has(clave(l.texto)) && (i < 4 || i >= p.lineas.length - 4))) }));
}

// Página de índice: muchas líneas que acaban en número de página (con o sin puntos).
export function esPaginaIndice(lineas) {
  if (lineas.length < 6) return false;
  const conNumero = lineas.filter(l => /(\.{3,}|…|\s{2,}|\s)\s*\d{1,3}$/.test(l.texto) && /[a-záéíóúñ]/i.test(l.texto)).length;
  return conNumero / lineas.length > 0.5 || /^(índice|indice|sumario)\b/i.test(lineas[0]?.texto || '');
}

const RE_NUMERADO = /^(\d{1,2}(?:\.\d{1,2}){0,5})\.?\s+(\S.{1,150})$/;
const RE_ROTULO = /^(anexo|cap[ií]tulo|t[ií]tulo|parte|ap[eé]ndice)\s+([ivxlc\d]+|[a-z])\b\.?\s*[-–:.]?\s*(.*)$/i;

function mediana(nums) {
  const s = [...nums].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

// Decide si una línea es un título de apartado. Devuelve { codigo, titulo } o null.
// Filas de tablas: viñetas, importes, matrices de valoración, columnas de letras o cantidades.
const RE_TABLA = /[•€]|\d+,\d{2}\b|\b(MUY )?(BAJA|MEDIA|ALTA)\s+(POCO |MUY |EXTREMADAMENTE )?DAÑINA\b|\b(TRIVIAL|TOLERABLE|MODERADO|IMPORTANTE|INTOLERABLE)$|\b(Propio|Alquilad[oa]s?|Subcontratad[oa]s?|Subcontratas)\b/;

export function esTitulo(l, tamCuerpo) {
  const t = l.texto;
  if (t.length > 160 || t.length < 3) return null;
  if (RE_TABLA.test(t)) return null;
  const grande = l.tam >= tamCuerpo * 1.12;
  const destacado = grande || l.negrita;
  const sinPuntoFinal = !/[.;,:]$/.test(t) || /:$/.test(t) && t.length < 70;
  const m = t.match(RE_NUMERADO);
  if (m) {
    const niveles = m[1].split('.').length;
    const [primero] = m[1].split('.').map(Number);
    if (primero === 0 || primero > 40 || /^0/.test(m[1])) return null; // '02 Camión grúa' es una cantidad
    const titulo = m[2].replace(/[.:]$/, '').trim();
    if (!/^[A-ZÁÉÍÓÚÑ¿(]/.test(titulo)) return null; // los títulos empiezan en mayúscula
    // Un nivel ('1. Utilizar eslingas…') suele ser una lista: exige estilo o que sea corto y sin punto final.
    if (niveles === 1 && !(destacado || (t.length <= 70 && sinPuntoFinal))) return null;
    if (niveles >= 2 && !(destacado || t.length <= 110 && sinPuntoFinal)) return null;
    return { codigo: m[1], titulo, niveles, mayusculas: titulo === titulo.toUpperCase(), destacado, palabras: titulo.split(/\s+/).length };
  }
  const r = t.match(RE_ROTULO);
  if (r && (destacado || t === t.toUpperCase()) && t.length <= 110) {
    return { codigo: `${r[1].charAt(0).toUpperCase()}${r[1].slice(1).toLowerCase()} ${r[2].toUpperCase()}`, titulo: (r[3] || '').replace(/[.:]$/, '').trim() || limpiar(t) };
  }
  // Sin número: solo si destaca claramente y parece un rótulo (mayúsculas o letra mayor, corto).
  const rotulo = grande || (l.negrita && (t === t.toUpperCase() || (!/:$/.test(t) && t.split(' ').length <= 8)));
  if (rotulo && t.length <= 90 && sinPuntoFinal && !/:$/.test(t) && /[A-ZÁÉÍÓÚÑ]/.test(t[0]) && t.split(' ').length <= 12) {
    return { codigo: null, titulo: t.replace(/[.:]$/, '') };
  }
  return null;
}

// Señales de datos personales en una página: DNI/NIE, aptitud médica, listados de trabajadores, firmas.
const RE_DNI = /\b\d{8}\s?[-]?\s?[A-HJ-NP-TV-Z]\b/g;
const RE_NIE = /\b[XYZ]\s?\d{7}\s?[A-Z]\b/g;
const PALABRAS_PERSONALES = [
  /apto\b|no apto|aptitud m[eé]dica|reconocimiento m[eé]dico|vigilancia de la salud individual/i,
  /relaci[oó]n (nominal )?de (personal|trabajadores)|listado de (personal|trabajadores)/i,
  /certificado de formaci[oó]n|diploma|ha realizado el curso/i,
  /entrega de (epi|equipos de protecci[oó]n)|recib[ií] (los|el) (epi|equipo)/i,
  /firma del trabajador|d\.?n\.?i\.?\s*[:n]/i,
];

export function revisarDatosPersonales(lineas) {
  const texto = lineas.map(l => l.texto).join('\n');
  const dni = (texto.match(RE_DNI) || []).length + (texto.match(RE_NIE) || []).length;
  const motivos = [];
  if (dni >= 2) motivos.push(`${dni} DNI/NIE`);
  for (const re of PALABRAS_PERSONALES) { const m = texto.match(re); if (m) motivos.push(`«${m[0]}»`); }
  const sospechosa = dni >= 2 || (dni >= 1 && motivos.length >= 2) || motivos.length >= 2;
  return { sospechosa, motivos };
}

// Subtítulos genéricos: forman parte del apartado en el que están, no son apartados propios.
const GENERICOS = /^(medidas (preventivas|de prevenci[oó]n)( espec[ií]ficas| generales)?|recomendaciones( generales)?|normas( generales| de seguridad)?|riesgos( previsibles| asociados)?|epis?( obligatorios)?|equipos de protecci[oó]n( individual)?|protecciones (colectivas|individuales|personales)|observaciones|procedimiento|descripci[oó]n|durante la ejecuci[oó]n del trabajo)$/i;
// Cabeceras de columnas de tablas.
const COLUMNAS = /\b(TEL[EÉ]FONO|HORARIO|DIRECCI[OÓ]N|UNIDADES|UDAD|CANTIDAD|FRECUENCIA|CONCEPTO|PROBABILIDAD|CONSECUENCIA|PRECIO|COSTE|DOTACI[OÓ]N)\b|^(total|n[ºo°]\.?( de)?)$|^n[ºo°]\s/i;

// Analiza el documento completo.
// paginas: [{ numero, lineas: [...] , escaneada }]
// Devuelve { apartados, indice: [números de página de índice], personales: [{ pagina, motivos }], escaneadas: [...] }
export function analizarDocumento(paginasEntrada, { excluir = new Set() } = {}) {
  const paginas = quitarRepetidas(paginasEntrada);
  const indice = paginas.filter(p => esPaginaIndice(p.lineas)).map(p => p.numero);
  const personales = paginas.map(p => ({ pagina: p.numero, ...revisarDatosPersonales(p.lineas) })).filter(p => p.sospechosa);
  const escaneadas = paginas.filter(p => p.escaneada).map(p => p.numero);
  const util = paginas.filter(p => !indice.includes(p.numero) && !excluir.has(p.numero));
  const tamCuerpo = mediana(util.flatMap(p => p.lineas.map(l => l.tam)).filter(Boolean)) || 10;

  // Primera pasada: los rótulos sin número que se repiten son cabeceras de tabla o de página.
  const repeticiones = new Map();
  for (const p of util) for (const l of p.lineas) {
    const t = esTitulo(l, tamCuerpo);
    if (t && !t.codigo) { const k = normalizar(t.titulo); repeticiones.set(k, (repeticiones.get(k) || 0) + 1); }
  }
  const rotuloValido = (t) => repeticiones.get(normalizar(t.titulo)) < 2 && !GENERICOS.test(t.titulo.trim()) && !COLUMNAS.test(t.titulo);

  const apartados = [];
  let ultimoPrimerNivel = 0;
  let ultimoNumerado = null;
  const aceptar = (t) => {
    if (!t.codigo) return rotuloValido(t);
    if (t.niveles !== 1) {
      if (t.codigo && t.niveles > 1) ultimoPrimerNivel = Math.max(ultimoPrimerNivel, Number(t.codigo.split('.')[0]));
      return true;
    }
    const n = Number(t.codigo);
    // Un capítulo nuevo sigue al anterior (o es el primero) y parece un título, no una fila numerada.
    // Con estilo de título (mayúsculas o letra destacada) basta con avanzar; si no, tiene que ser el siguiente.
    const fuerte = t.mayusculas || t.destacado;
    const ok = fuerte ? n > ultimoPrimerNivel : (ultimoPrimerNivel === 0 ? n <= 2 : n === ultimoPrimerNivel + 1) && t.palabras <= 6;
    if (ok) ultimoPrimerNivel = n;
    return ok;
  };
  let actual = { codigo: null, titulo: 'Inicio del documento', pagina_inicio: util[0]?.numero || 1, pagina_fin: util[0]?.numero || 1, lineas: [] };
  for (const p of util) {
    for (const l of p.lineas) {
      const t = esTitulo(l, tamCuerpo);
      // Título partido en dos líneas: 'PLAN DE ACTUACIÓN ANTE EL RIESGO DE' + 'GOLPE DE CALOR'.
      if (t && !t.codigo && actual.subapartado && !actual.lineas.length && actual.pagina_inicio === p.numero &&
          /\b(de|del|la|las|el|los|y|e|en|a|al|ante|para|por|con|sobre)$/i.test(actual.titulo) && rotuloValido(t)) {
        actual.titulo = actual.titulo + ' ' + t.titulo;
        continue;
      }
      if (t && aceptar(t)) {
        if (actual.lineas.length || actual.codigo) apartados.push(actual);
        // Una actividad sin número hereda el número del apartado en el que está (2.5 › Excavación).
        if (t.codigo && /^\d/.test(t.codigo)) ultimoNumerado = t.codigo;
        const codigo = t.codigo || ultimoNumerado;
        actual = { ...t, codigo, subapartado: !t.codigo && !!ultimoNumerado, pagina_inicio: p.numero, pagina_fin: p.numero, lineas: [] };
      } else {
        actual.lineas.push(l.texto);
        actual.pagina_fin = p.numero;
      }
    }
  }
  apartados.push(actual);
  // Une líneas partidas a mitad de frase; cada párrafo queda en su línea.
  const res = apartados
    .map(a => ({ codigo: a.codigo, titulo: a.titulo, subapartado: !!a.subapartado, pagina_inicio: a.pagina_inicio, pagina_fin: a.pagina_fin, texto: unirParrafos(a.lineas) }))
    .filter(a => a.texto || a.codigo);
  return { apartados: res, indice, personales, escaneadas, paginas: paginas.length };
}

export function unirParrafos(lineas) {
  const out = [];
  for (const l of lineas) {
    const prev = out[out.length - 1];
    const empiezaNuevo = /^([-•·▪–]|\(?[a-z]\)|\d+[.)º°]|[A-ZÁÉÍÓÚÑ]{3,})\s/.test(l);
    if (prev && !/[.:;!?]$/.test(prev) && !empiezaNuevo) out[out.length - 1] = prev.replace(/-$/, '') + (prev.endsWith('-') ? '' : ' ') + l;
    else out.push(l);
  }
  return out.join('\n');
}

// Cita corta del apartado tal como sale en el acta: 'Procedimiento de estrobado e izado PSS'.
export function citaApartado(a) {
  const t = (a.apartado_titulo || a.titulo || '').trim();
  const base = t.length > 70 ? t.slice(0, 70).replace(/\s+\S*$/, '') : t;
  return base ? `${base.charAt(0).toUpperCase()}${base.slice(1)} PSS` : `Apartado ${a.apartado_codigo || a.codigo} PSS`;
}
