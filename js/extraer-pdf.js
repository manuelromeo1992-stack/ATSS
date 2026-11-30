// Extrae el texto de un PDF en el navegador. Nada sale del equipo:
// pdf.js y Tesseract.js son programas que se descargan, pero el documento se procesa aquí.

import { PDFJS_URL, PDFJS_WORKER_URL, TESSERACT_URL } from './config.js';
import { construirLineas } from './pss.js';

let pdfjs = null;
async function cargarPdfjs() {
  if (!pdfjs) {
    pdfjs = await import(PDFJS_URL);
    // El worker de pdf.js tiene que ser del mismo origen: se crea a partir de un blob que lo importa.
    const codigo = `import '${PDFJS_WORKER_URL}';`;
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([codigo], { type: 'text/javascript' })), { type: 'module' });
  }
  return pdfjs;
}

let tesseract = null;
async function cargarTesseract() {
  if (!tesseract) {
    await new Promise((ok, mal) => { const s = document.createElement('script'); s.src = TESSERACT_URL; s.onload = ok; s.onerror = () => mal(new Error('No se ha podido cargar el reconocimiento de texto')); document.head.appendChild(s); });
    tesseract = await window.Tesseract.createWorker('spa');
  }
  return tesseract;
}

export async function huella(bytes) {
  const h = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Devuelve [{ numero, lineas, escaneada }]. progreso(texto) informa del avance.
export async function leerPdf(bytes, { ocr = false, progreso = () => {} } = {}) {
  const lib = await cargarPdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(bytes) }).promise;
  const paginas = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    progreso(`Leyendo página ${n} de ${pdf.numPages}…`);
    const pag = await pdf.getPage(n);
    const contenido = await pag.getTextContent();
    // El nombre real de la fuente (p. ej. 'Calibri-Bold') solo está disponible tras leer los operadores.
    const nombres = new Map();
    try {
      await pag.getOperatorList();
      for (const fn of new Set(contenido.items.map(i => i.fontName))) {
        try { const f = pag.commonObjs.get(fn); nombres.set(fn, (f?.name || '') + ' ' + (f?.bold ? 'bold' : '')); } catch { /* fuente sin datos */ }
      }
    } catch { /* sin negrita: se usa solo el tamaño */ }
    const items = contenido.items.map(it => ({
      str: it.str, x: it.transform[4], y: it.transform[5], ancho: it.width,
      tam: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10,
      fuente: (nombres.get(it.fontName) || '') + ' ' + (contenido.styles?.[it.fontName]?.fontFamily || ''),
    }));
    let lineas = construirLineas(items, n);
    const letras = lineas.reduce((s, l) => s + l.texto.length, 0);
    const escaneada = letras < 40;
    if (escaneada && ocr) {
      progreso(`Reconociendo texto de la página ${n} de ${pdf.numPages} (escaneada)…`);
      lineas = await ocrPagina(pag, n);
    }
    paginas.push({ numero: n, lineas, escaneada });
  }
  return paginas;
}

async function ocrPagina(pag, n) {
  const vista = pag.getViewport({ scale: 2 });
  const lienzo = document.createElement('canvas');
  lienzo.width = vista.width; lienzo.height = vista.height;
  await pag.render({ canvasContext: lienzo.getContext('2d'), viewport: vista }).promise;
  const ocr = await cargarTesseract();
  const { data } = await ocr.recognize(lienzo);
  return (data.lines || []).map(l => ({
    texto: l.text.replace(/\s+/g, ' ').trim(),
    tam: (l.bbox.y1 - l.bbox.y0) / 2, // escala 2
    negrita: false,
    pagina: n,
    y: vista.height - l.bbox.y0,
  })).filter(l => l.texto);
}
