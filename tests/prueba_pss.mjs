// Prueba del análisis de PSS con un documento sintético que imita uno real.
// Uso: node tests/prueba_pss.mjs
import { construirLineas, analizarDocumento, esTitulo, citaApartado, unirParrafos } from '../js/pss.js';

const fallos = [];
const esperar = (c, m) => { if (!c) fallos.push(m); };

// Genera los items de pdf.js de una página: cada entrada es [texto, tamaño, negrita].
function pagina(numero, filas) {
  const items = [];
  let y = 800;
  for (const [texto, tam = 10, negrita = false] of [['PLAN DE SEGURIDAD Y SALUD · L400 kV · Rev. 2', 8], ...filas, [`Página ${numero} de 6`, 8]]) {
    // Partimos algunas líneas en dos items, como hace pdf.js.
    const mitad = Math.floor(texto.length / 2);
    const corte = texto.indexOf(' ', mitad) > 0 ? texto.indexOf(' ', mitad) : texto.length;
    items.push({ str: texto.slice(0, corte), x: 50, y, tam, fuente: negrita ? 'Arial-BoldMT' : 'ArialMT' });
    if (corte < texto.length) items.push({ str: texto.slice(corte), x: 50 + corte * 5, y: y + 0.4, tam, fuente: negrita ? 'Arial-BoldMT' : 'ArialMT' });
    y -= tam * 1.6;
  }
  return { numero, lineas: construirLineas(items, numero), escaneada: false };
}

const doc = [
  pagina(1, [['ÍNDICE', 14, true], ['1. Objeto ........................ 3', 10], ['6. Procedimientos de trabajo ...... 4', 10], ['6.3.2 Procedimiento de estrobado e izado .... 5', 10], ['Anexo I. Relación de trabajadores ..... 6', 10], ['Anexo II. Planos .................... 7', 10], ['Firmas ........................... 8', 10]]),
  pagina(2, [['1. OBJETO', 13, true], ['El presente plan analiza, estudia, desarrolla y complementa', 10], ['las previsiones contenidas en el estudio de seguridad.', 10]]),
  pagina(3, [['6. PROCEDIMIENTOS DE TRABAJO', 13, true], ['6.3 Izados', 11.5, true], ['Los izados se realizarán conforme al plan de izado.', 10], ['6.3.2 Procedimiento de estrobado e izado', 11, true], ['Antes de iniciar el izado se comprobará:', 10], ['1. Utilizar eslingas adecuadas a las características y peso de la carga.', 10], ['2. Desechar accesorios deteriorados.', 10], ['a) Las cargas deben quedar perfectamente fijadas antes de', 10], ['elevarlas.', 10]]),
  pagina(4, [['6.4 Trabajos en altura', 11.5, true], ['Uso obligatorio de doble cabo de anclaje durante el ascenso.', 10]]),
  pagina(5, [['6.5 Señalización', 11.5, true], ['Se balizará la vertical de la carga prohibiendo el paso.', 10]]),
  pagina(6, [['ANEXO I. RELACIÓN DE TRABAJADORES', 13, true], ['Juan Pérez Gómez 12345678Z Oficial 1ª Apto', 10], ['Luis García Ruiz 87654321X Peón Apto', 10], ['Firma del trabajador', 10]]),
];

const r = analizarDocumento(doc);
const codigos = r.apartados.map(a => a.codigo);
esperar(r.indice.includes(1), 'detecta la página de índice');
esperar(!r.apartados.some(a => /\.{5}/.test(a.texto)), 'no usa las líneas del índice');
esperar(JSON.stringify(codigos) === JSON.stringify(['1', '6', '6.3', '6.3.2', '6.4', '6.5', 'Anexo I']), 'apartados: ' + JSON.stringify(codigos));
const izado = r.apartados.find(a => a.codigo === '6.3.2');
esperar(izado && izado.titulo === 'Procedimiento de estrobado e izado', 'título 6.3.2');
esperar(izado && izado.texto.includes('1. Utilizar eslingas'), 'la lista numerada queda dentro del apartado, no como título');
esperar(izado && izado.texto.includes('fijadas antes de elevarlas.'), 'une líneas partidas: ' + (izado && izado.texto));
esperar(!r.apartados.some(a => a.texto.includes('PLAN DE SEGURIDAD Y SALUD · L400')), 'quita la cabecera repetida');
esperar(!r.apartados.some(a => /Página \d de 6/.test(a.texto)), 'quita el pie de página');
esperar(r.personales.some(p => p.pagina === 6), 'marca la página con DNI como datos personales');
esperar(!r.personales.some(p => p.pagina === 3), 'no marca páginas normales');

// Excluir la página personal: su texto no se guarda.
const r2 = analizarDocumento(doc, { excluir: new Set([6]) });
esperar(!r2.apartados.some(a => a.texto.includes('12345678Z')), 'la página excluida no se guarda');

// Casos sueltos de títulos.
esperar(esTitulo({ texto: '2. Desechar accesorios deteriorados.', tam: 10, negrita: false }, 10) === null, 'lista corta con punto final no es título');
esperar(esTitulo({ texto: '7. MEDIDAS PREVENTIVAS', tam: 10, negrita: true }, 10)?.codigo === '7', 'título en negrita');
esperar(esTitulo({ texto: '7.2.1 Trabajos en proximidad de líneas', tam: 10, negrita: false }, 10)?.codigo === '7.2.1', 'título de tres niveles sin estilo');
esperar(citaApartado({ apartado_titulo: 'Procedimiento de estrobado e izado' }) === 'Procedimiento de estrobado e izado PSS', 'cita del apartado');
esperar(unirParrafos(['- Uso de casco', '- Uso de guantes']) === '- Uso de casco\n- Uso de guantes', 'viñetas en líneas separadas');

// Casos sacados del diagnóstico de un PSS real (L400 kV), con su estructura.
const real = [
  pagina(1, [['1 MEMORIA', 10], ['1.5 Operarios y Oficios', 10], ['Personal previsto en obra.', 10],
    ['1.6 Maquinaria y medios auxiliares', 10], ['02 Camión grúa Propio o D', 10], ['01 Máquina retroexcavadora Subcontratado F', 10], ['06 Vehículos todo terreno para transporte de Alquilados A,B,C', 10]]),
  pagina(2, [['2 ANÁLISIS DE RIESGOS Y MEDIDAS PREVENTIVAS', 10], ['2.3 Riesgos generales', 10], ['1 Caída a distinto nivel: • Señalización de la zona de trabajo', 10],
    ['3 Caída de objetos • Evitar coincidencia de trabajos en distintas', 10], ['2.4 Valoración de los riesgos', 10], ['7 Vuelco de grúa BAJA DAÑINA TOLERABLE', 10],
    ['9 Cortes BAJA POCO DAÑINA TRIVIAL', 10], ['32 Caídas del conductor al subir el volquete BAJA DAÑINA TOLERABLE', 10]]),
  pagina(3, [['3 PLIEGO DE CONDICIONES', 10], ['3.1 Disposiciones reglamentarias', 10], ['Normativa aplicable.', 10], ['5 PRESUPUESTO', 10],
    ['1 Casco de protección con barboquejo 8,00 338,40 €', 10], ['2 Gafas de protección antiimpactos 12,00', 10], ['2 Reconocimientos médicos 1,00', 10], ['6 ANEXO', 10], ['6.5 Funciones del Recurso Preventivo', 10], ['Vigilar el cumplimiento.', 10]]),
];
const cods = analizarDocumento(real).apartados.map(a => a.codigo);
esperar(JSON.stringify(cods) === JSON.stringify(['1', '1.5', '1.6', '2', '2.3', '2.4', '3', '3.1', '5', '6', '6.5']), 'PSS real: ' + JSON.stringify(cods));

// Palabras partidas en trozos por pdf.js: con la anchura de cada trozo no se separan.
const partidas = construirLineas([
  { str: 'O', x: 50, y: 700, tam: 10, ancho: 7 }, { str: 'perarios y Oficios', x: 57.2, y: 700, tam: 10, ancho: 80 },
  { str: 'R', x: 50, y: 680, tam: 10, ancho: 6 }, { str: 'ecurso', x: 56.1, y: 680, tam: 10, ancho: 30 }, { str: 'P', x: 89, y: 680, tam: 10, ancho: 6 }, { str: 'reventivo', x: 95.2, y: 680, tam: 10, ancho: 40 },
], 1).map(l => l.texto);
esperar(partidas[0] === 'Operarios y Oficios' && partidas[1] === 'Recurso Preventivo', 'une trozos de palabra: ' + JSON.stringify(partidas));

// Segunda ronda con el mismo PSS: cabeceras de tabla repetidas y subtítulos genéricos.
const ronda2 = [
  pagina(1, [['2.3 Riesgos generales', 10], ['Riesgos Previsibles Medidas Preventivas', 10, true], ['Caída a distinto nivel: señalizar la zona.', 10]]),
  pagina(2, [['Riesgos Previsibles Medidas Preventivas', 10, true], ['Caída de objetos: evitar trabajos superpuestos.', 10],
    ['2.5 Riesgos específicos y medidas de prevención', 10], ['Excavación', 10, true], ['Se entibará la excavación según el terreno.', 10], ['Medidas preventivas', 10, true], ['No acopiar junto al borde.', 10]]),
  pagina(3, [['2.6.4 Herramienta manual/eléctricas', 10], ['Medidas Preventivas', 10, true], ['Usar herramientas con doble aislamiento.', 10],
    ['2.10 Medicina preventiva y primeros auxilios', 10], ['EMPRESA MUTUA TELÉFONO HORARIO', 10, true], ['Mutua de prueba 900 000 000', 10]]),
];
const r2b = analizarDocumento(ronda2).apartados;
esperar(JSON.stringify(r2b.map(a => a.titulo)) === JSON.stringify(['Riesgos generales', 'Riesgos específicos y medidas de prevención', 'Excavación', 'Herramienta manual/eléctricas', 'Medicina preventiva y primeros auxilios']), 'ronda 2: ' + JSON.stringify(r2b.map(a => a.titulo)));
const exc = r2b.find(a => a.titulo === 'Excavación');
esperar(exc && exc.codigo === '2.5' && exc.subapartado && exc.texto.includes('No acopiar junto al borde'), 'Excavación hereda 2.5 e incluye sus medidas preventivas');
esperar(r2b.find(a => a.codigo === '2.6.4')?.texto.includes('doble aislamiento'), '2.6.4 conserva su contenido');
esperar(r2b.find(a => a.codigo === '2.3')?.texto.includes('trabajos superpuestos'), 'la tabla de riesgos queda dentro de 2.3');

// Tercera ronda: cabeceras del presupuesto y título partido en dos líneas.
const ronda3 = [
  pagina(1, [['5 PRESUPUESTO', 10], ['Material de asignación personal', 10, true], ['Dotación Total', 10, true], ['Nº de Precio Coste', 10, true], ['Casco 8 42,30', 10],
    ['6 ANEXO', 10], ['6.16 Plan de Actuación ante el riesgo de golpe de calor', 10], ['PLAN DE ACTUACIÓN ANTE EL RIESGO DE', 12, true], ['GOLPE DE CALOR', 12, true], ['Hidratación frecuente.', 10]]),
];
const t3 = analizarDocumento(ronda3).apartados.map(a => a.titulo);
esperar(!t3.some(t => /Precio|Dotación/.test(t)), 'sin cabeceras del presupuesto: ' + JSON.stringify(t3));
esperar(t3.includes('PLAN DE ACTUACIÓN ANTE EL RIESGO DE GOLPE DE CALOR') && !t3.includes('GOLPE DE CALOR'), 'une el título partido: ' + JSON.stringify(t3));

console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : 'Análisis de PSS: todo correcto');
process.exit(fallos.length ? 1 : 0);
