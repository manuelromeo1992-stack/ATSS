// ATSS personal · modo oficina: normas, catálogo y copia de seguridad.

import { BaseDatos } from './db.js';
import { BOE_ID_SUGERIDO, ErrorAccesoBOE, descargarNorma, parsearXmlBoe, urlNorma, citaDeNormaBoe } from './boe.js';
import { cargarNorma } from './cargar-norma.js';

const db = new BaseDatos();
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const principal = () => $('#principal');

function aviso(texto, tipo = 'info') {
  const el = $('#aviso');
  el.className = 'aviso ' + tipo;
  el.textContent = texto;
  el.hidden = !texto;
}

// ------------------------------------------------------------------ Normas

const enlaceBoe = (id) => `https://www.boe.es/buscar/doc.php?id=${encodeURIComponent(id)}`;
const modificadora = (cod, cita) => cita ? esc(cita) : `<a href="${enlaceBoe(cod)}" target="_blank" rel="noopener">${esc(cod)}</a>`;

// Pone nombre a las normas modificadoras que el análisis del BOE no identificó.
async function completarModificadoras() {
  const pendientes = await db.all('SELECT DISTINCT modificada_por AS id FROM bloque_norma WHERE modificada_por IS NOT NULL AND modificada_por_cita IS NULL');
  let resueltas = 0;
  for (const { id } of pendientes) {
    const cita = await citaDeNormaBoe(id);
    if (cita) { await db.run('UPDATE bloque_norma SET modificada_por_cita = ? WHERE modificada_por = ?', [cita, id]); resueltas++; }
  }
  return { resueltas, total: pendientes.length };
}

async function vistaNormas() {
  const normas = await db.all(`
    SELECT n.id, n.cita_corta, n.numero, n.titulo, n.boe_id, n.cargada_en,
           (SELECT count(*) FROM bloque_norma b WHERE b.norma_id = n.id AND b.texto IS NOT NULL AND b.vigente_hasta IS NULL) AS vigentes,
           (SELECT count(*) FROM bloque_norma b WHERE b.norma_id = n.id AND b.texto IS NULL AND b.codigo <> 'texto completo') AS pendientes
    FROM norma n ORDER BY n.id`);
  principal().innerHTML = `
    <h2>Normas</h2>
    <p class="nota">Cada norma se carga desde la API de legislación consolidada del BOE con todas sus redacciones.
    Si el navegador no puede conectar con el BOE, abre el enlace, guarda la página como XML e impórtala.</p>
    <p><button id="cargar-todas">Cargar o actualizar todas las normas</button> <span class="nota">Recoge las redacciones nuevas que haya publicado el BOE y la norma que dio cada una.</span></p>
    <table class="tabla">
      <thead><tr><th>Norma</th><th>Identificador BOE</th><th>Estado</th><th></th></tr></thead>
      <tbody>${normas.map(n => `
        <tr data-id="${n.id}">
          <td><b>${esc(n.cita_corta)}</b><br><span class="nota">${esc(n.titulo)}</span></td>
          <td><input class="boe-id" value="${esc(n.boe_id || BOE_ID_SUGERIDO[n.numero] || '')}" size="18">
              <br><a class="nota enlace-boe" target="_blank" rel="noopener">abrir en el BOE</a></td>
          <td>${n.cargada_en ? `Cargada ${esc(n.cargada_en.slice(0, 10))}<br>${n.vigentes} bloques vigentes` : 'Sin cargar'}
              ${n.pendientes ? `<br><span class="alerta">${n.pendientes} citados sin texto</span>` : ''}</td>
          <td class="acciones">
            <button class="cargar">Cargar del BOE</button>
            <label class="boton">Importar XML<input type="file" accept=".xml,application/xml,text/xml" hidden class="importar"></label>
            ${n.cargada_en ? '<button class="ver">Ver texto</button>' : ''}
          </td>
        </tr>`).join('')}
      </tbody>
    </table>`;

  $('#cargar-todas').addEventListener('click', async () => {
    const filas = [...principal().querySelectorAll('tr[data-id]')]
      .map(tr => ({ id: Number(tr.dataset.id), boeId: tr.querySelector('.boe-id').value.trim(), cargada: normas.find(n => n.id === Number(tr.dataset.id)).cargada_en }))
      .filter(f => f.boeId);
    if (!filas.length) return aviso('Ninguna norma tiene identificador BOE.', 'alerta');
    const resultados = [];
    for (const [i, f] of filas.entries()) {
      const norma = normas.find(n => n.id === f.id);
      aviso(`Cargando ${i + 1} de ${filas.length}: ${norma.cita_corta}…`);
      try {
        const inf = await cargarNorma(db, f.id, parsearXmlBoe(await descargarNorma(f.boeId)), f.boeId);
        const partes = [];
        if (inf.bloquesNuevos) partes.push(`${inf.bloquesNuevos} bloques nuevos`);
        if (inf.redaccionesNuevas.length) partes.push(`redacciones nuevas en ${inf.redaccionesNuevas.join(', ')}`);
        if (inf.medidasARevisar) partes.push(`${inf.medidasARevisar} medidas a revisar`);
        if (inf.origenesCompletados) partes.push(`${inf.origenesCompletados} redacciones con su norma modificadora`);
        if (inf.sinLocalizar.length) partes.push('sin localizar: ' + inf.sinLocalizar.join(', '));
        resultados.push(`${norma.cita_corta}: ${partes.join(', ') || 'sin cambios'}`);
      } catch (e) {
        resultados.push(`${norma.cita_corta}: ERROR, ${e.message}`);
      }
    }
    aviso('Identificando las normas modificadoras…');
    const mod = await completarModificadoras();
    if (mod.total) resultados.push(`normas modificadoras identificadas: ${mod.resueltas} de ${mod.total}`);
    await vistaNormas();
    aviso(resultados.join(' · '), resultados.some(r => r.includes('ERROR') || r.includes('sin localizar')) ? 'alerta' : 'ok');
  });

  for (const tr of principal().querySelectorAll('tr[data-id]')) {
    const id = Number(tr.dataset.id);
    const input = tr.querySelector('.boe-id');
    const enlace = tr.querySelector('.enlace-boe');
    const actualizarEnlace = () => { enlace.href = input.value ? urlNorma(input.value.trim()) : '#'; };
    actualizarEnlace();
    input.addEventListener('input', actualizarEnlace);
    tr.querySelector('.cargar').addEventListener('click', () => cargarDesdeBoe(id, input.value.trim()));
    tr.querySelector('.importar').addEventListener('change', (e) => importarXml(id, input.value.trim(), e.target.files[0]));
    tr.querySelector('.ver')?.addEventListener('click', () => vistaNorma(id));
  }
}

function resumenCarga(inf) {
  const partes = [`${inf.bloquesNuevos} bloques guardados`];
  if (inf.subapartados.length) partes.push(`${inf.subapartados.length} apartados del catálogo localizados`);
  if (inf.redaccionesNuevas.length) partes.push(`redacciones nuevas en: ${inf.redaccionesNuevas.join(', ')}`);
  if (inf.medidasARevisar) partes.push(`${inf.medidasARevisar} medidas pasan a revisar`);
  if (inf.origenesCompletados) partes.push(`${inf.origenesCompletados} redacciones con su norma modificadora`);
  if (inf.sinLocalizar.length) partes.push(`sin localizar: ${inf.sinLocalizar.join(', ')}`);
  return partes.join(' · ');
}

async function procesar(id, boeId, xml) {
  const parsed = parsearXmlBoe(xml);
  const inf = await cargarNorma(db, id, parsed, boeId || parsed.identificador);
  await completarModificadoras();
  aviso(resumenCarga(inf), inf.sinLocalizar.length ? 'alerta' : 'ok');
  await vistaNormas();
}

async function cargarDesdeBoe(id, boeId) {
  if (!boeId) return aviso('Escribe el identificador BOE de la norma.', 'alerta');
  aviso('Descargando ' + boeId + '…');
  try {
    await procesar(id, boeId, await descargarNorma(boeId));
  } catch (e) {
    if (e instanceof ErrorAccesoBOE) {
      aviso(e.message + ' Abre "abrir en el BOE", guarda la página (Ctrl+S) como XML y usa "Importar XML".', 'alerta');
    } else aviso(e.message, 'error');
  }
}

async function importarXml(id, boeId, archivo) {
  if (!archivo) return;
  try { await procesar(id, boeId, await archivo.text()); } catch (e) { aviso(e.message, 'error'); }
}

async function vistaNorma(id, busqueda = '') {
  const [norma] = await db.all('SELECT * FROM norma WHERE id = ?', [id]);
  let bloques;
  if (busqueda) {
    bloques = await db.all(`
      SELECT b.id, b.codigo, b.cita_corta, b.titulo, b.vigente_desde, snippet(bloque_norma_fts, 0, '[', ']', '…', 20) AS extracto
      FROM bloque_norma_fts JOIN bloque_norma b ON b.id = bloque_norma_fts.rowid
      WHERE bloque_norma_fts MATCH ? AND b.norma_id = ? AND b.vigente_hasta IS NULL
      ORDER BY rank LIMIT 50`, [busqueda, id]);
  } else {
    bloques = await db.all(`SELECT id, codigo, cita_corta, titulo, vigente_desde, NULL AS extracto
      FROM bloque_norma WHERE norma_id = ? AND texto IS NOT NULL AND vigente_hasta IS NULL ORDER BY id`, [id]);
  }
  principal().innerHTML = `
    <p><a href="#" id="volver">← Normas</a></p>
    <h2>${esc(norma.cita_corta)}</h2>
    <p class="nota">${esc(norma.titulo)} · ${esc(norma.boe_id || '')}</p>
    <form id="buscar"><input name="q" value="${esc(busqueda)}" placeholder="Buscar en el texto vigente" size="40"> <button>Buscar</button></form>
    <ul class="lista-bloques">${bloques.map(b => `
      <li><a href="#" data-bloque="${b.id}"><b>${esc(b.codigo)}</b> ${esc(b.titulo || '')}</a>
        <span class="nota">desde ${esc(b.vigente_desde || '¿?')}</span>
        ${b.extracto ? `<div class="extracto">${esc(b.extracto)}</div>` : ''}
        <div class="texto-bloque" hidden></div></li>`).join('')}
    </ul>`;
  $('#volver').addEventListener('click', (e) => { e.preventDefault(); vistaNormas(); });
  $('#buscar').addEventListener('submit', (e) => { e.preventDefault(); vistaNorma(id, e.target.q.value.trim()).catch(err => aviso('Búsqueda no válida: ' + err.message, 'error')); });
  for (const a of principal().querySelectorAll('a[data-bloque]')) {
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      const caja = a.parentElement.querySelector('.texto-bloque');
      if (!caja.hidden) { caja.hidden = true; return; }
      const [b] = await db.all('SELECT norma_id, codigo, texto FROM bloque_norma WHERE id = ?', [Number(a.dataset.bloque)]);
      const versiones = await db.all('SELECT vigente_desde, vigente_hasta, modificada_por, modificada_por_cita FROM bloque_norma WHERE norma_id = ? AND codigo = ? AND texto IS NOT NULL ORDER BY vigente_desde', [b.norma_id, b.codigo]);
      caja.innerHTML = `<div class="texto-literal">${esc(b.texto)}</div>
        <p class="nota">Redacciones: ${versiones.map(v => `${esc(v.vigente_desde)} → ${esc(v.vigente_hasta || 'vigente')}${v.modificada_por ? ` (redacción dada por ${modificadora(v.modificada_por, v.modificada_por_cita)})` : ' (texto original)'}`).join(' · ')}</p>`;
      caja.hidden = false;
    });
  }
}

// ------------------------------------------------------------------ Catálogo

async function vistaCatalogo(filtro = 'borrador') {
  const resumen = await db.all('SELECT estado, count(*) AS n FROM medida GROUP BY estado');
  const medidas = await db.all(`SELECT id, codigo, texto, estado FROM medida ${filtro === 'todas' ? '' : 'WHERE estado = ?'} ORDER BY codigo`, filtro === 'todas' ? [] : [filtro]);
  const fuentes = await db.all(`
    SELECT f.id, f.medida_id, f.verificada, f.cita_literal, f.criterio_autor, b.id AS bloque_id, b.codigo, b.cita_corta AS bloque_cita, b.texto IS NOT NULL AS con_texto, b.modificada_por, b.modificada_por_cita, n.cita_corta AS norma
    FROM fuente_medida f LEFT JOIN bloque_norma b ON b.id = f.bloque_norma_id LEFT JOIN norma n ON n.id = b.norma_id ORDER BY f.medida_id, f.orden`);
  const porMedida = Map.groupBy ? Map.groupBy(fuentes, f => f.medida_id) : fuentes.reduce((m, f) => m.set(f.medida_id, [...(m.get(f.medida_id) || []), f]), new Map());
  const filtros = ['borrador', 'revisar', 'activa', 'retirada', 'todas'];
  principal().innerHTML = `
    <h2>Catálogo de medidas</h2>
    <p class="nota">${resumen.map(r => `${esc(r.estado)}: ${r.n}`).join(' · ')}</p>
    <p>${filtros.map(f => `<button class="filtro ${f === filtro ? 'activo' : ''}" data-f="${f}">${f}</button>`).join(' ')}</p>
    <div id="panel-cita" hidden></div>
    <ul class="lista-medidas">${medidas.map(m => `
      <li data-medida="${m.id}">
        <div><b>${esc(m.codigo)}</b> <span class="estado ${esc(m.estado)}">${esc(m.estado)}</span></div>
        <div>${esc(m.texto)}</div>
        <ul class="fuentes">${(porMedida.get(m.id) || []).map(f => `
          <li>${f.criterio_autor ? 'Criterio técnico del autor' : `${esc(f.bloque_cita || f.codigo)} ${esc(f.norma)}${f.modificada_por ? ` <span class="nota">(redacción dada por ${modificadora(f.modificada_por, f.modificada_por_cita)})</span>` : ''}`}
            ${f.verificada ? '<span class="ok">✓ cita verificada</span>' : f.criterio_autor ? '' :
              f.codigo === 'texto completo' ? `<button class="concretar" data-fuente="${f.id}" data-bloque="${f.bloque_id}">Concretar artículo</button>` :
              f.con_texto ? `<button class="verificar" data-fuente="${f.id}" data-bloque="${f.bloque_id}">Elegir cita</button>` :
              '<span class="alerta">norma sin cargar</span>'}
            ${f.cita_literal ? `<div class="cita">«${esc(f.cita_literal)}»</div>` : ''}</li>`).join('')}
        </ul>
        ${m.estado !== 'activa' ? '<button class="activar">Activar</button>' : ''}
      </li>`).join('')}
    </ul>`;

  principal().querySelectorAll('.filtro').forEach(b => b.addEventListener('click', () => vistaCatalogo(b.dataset.f)));
  principal().querySelectorAll('.verificar').forEach(b => b.addEventListener('click', () => panelCita(Number(b.dataset.fuente), Number(b.dataset.bloque), filtro)));
  principal().querySelectorAll('.concretar').forEach(b => b.addEventListener('click', () => panelConcretar(Number(b.dataset.fuente), Number(b.dataset.bloque), filtro)));
  principal().querySelectorAll('.activar').forEach(b => b.addEventListener('click', async () => {
    const id = Number(b.closest('li[data-medida]').dataset.medida);
    try {
      await db.run("UPDATE medida SET estado = 'activa', modificada_en = datetime('now') WHERE id = ?", [id]);
      aviso('Medida activada.', 'ok');
      await vistaCatalogo(filtro);
    } catch (e) { aviso(e.message, 'error'); }
  }));
}

// Elegir la cita literal seleccionando el texto del bloque.
async function panelCita(fuenteId, bloqueId, filtro) {
  const [b] = await db.all('SELECT b.cita_corta, b.titulo, b.texto, b.modificada_por, b.modificada_por_cita, n.cita_corta AS norma FROM bloque_norma b JOIN norma n ON n.id = b.norma_id WHERE b.id = ?', [bloqueId]);
  const panel = $('#panel-cita');
  panel.innerHTML = `
    <h3>${esc(b.cita_corta)} ${esc(b.norma)} · ${esc(b.titulo || '')}</h3>
    ${b.modificada_por ? `<p class="nota">Redacción dada por ${modificadora(b.modificada_por, b.modificada_por_cita)}</p>` : ''}
    <p class="nota">Selecciona con el ratón el fragmento que sostiene la medida y pulsa «Usar selección».</p>
    <div class="texto-literal" id="texto-fuente">${esc(b.texto)}</div>
    <p><button id="usar">Usar selección</button> <button id="cerrar">Cerrar</button></p>`;
  panel.hidden = false;
  panel.scrollIntoView({ behavior: 'smooth' });
  $('#cerrar').onclick = () => { panel.hidden = true; };
  $('#usar').onclick = async () => {
    const sel = window.getSelection();
    const cita = sel ? sel.toString().trim() : '';
    if (!cita || !$('#texto-fuente').contains(sel.anchorNode)) return aviso('Selecciona primero el texto dentro del bloque.', 'alerta');
    try {
      await db.run('UPDATE fuente_medida SET cita_literal = ?, verificada = 1 WHERE id = ?', [cita, fuenteId]);
      aviso('Cita verificada.', 'ok');
      await vistaCatalogo(filtro);
    } catch (e) { aviso(e.message, 'error'); }
  };
}

// Sustituir la fuente provisional 'texto completo' por un artículo o anexo concreto de la norma.
async function panelConcretar(fuenteId, bloqueId, filtro) {
  const opciones = await db.all(`SELECT b.id, b.codigo, b.titulo FROM bloque_norma b
    WHERE b.norma_id = (SELECT norma_id FROM bloque_norma WHERE id = ?) AND b.texto IS NOT NULL AND b.vigente_hasta IS NULL ORDER BY b.id`, [bloqueId]);
  const panel = $('#panel-cita');
  if (!opciones.length) { aviso('Carga primero esta norma desde la pantalla Normas.', 'alerta'); return; }
  panel.innerHTML = `
    <h3>Concretar la fuente</h3>
    <select id="nuevo-bloque">${opciones.map(o => `<option value="${o.id}">${esc(o.codigo)} · ${esc(o.titulo || '')}</option>`).join('')}</select>
    <button id="aplicar">Aplicar</button> <button id="cerrar">Cerrar</button>`;
  panel.hidden = false;
  $('#cerrar').onclick = () => { panel.hidden = true; };
  $('#aplicar').onclick = async () => {
    const nuevo = Number($('#nuevo-bloque').value);
    await db.run('UPDATE fuente_medida SET bloque_norma_id = ?, verificada = 0, cita_literal = NULL WHERE id = ?', [nuevo, fuenteId]);
    await panelCita(fuenteId, nuevo, filtro);
  };
}

// ------------------------------------------------------------------ Copia de seguridad

async function vistaCopia() {
  principal().innerHTML = `
    <h2>Copia de seguridad</h2>
    <p>Los datos viven dentro de este navegador. Si se borran los datos de navegación, solo queda la copia.
    Guárdala en tu carpeta de OneDrive.</p>
    <p><button id="exportar">Descargar copia</button></p>
    <p><label class="boton">Restaurar una copia<input type="file" id="restaurar" accept=".sqlite3,.db" hidden></label>
    <span class="nota">Sustituye todos los datos actuales.</span></p>`;
  $('#exportar').onclick = async () => {
    const bytes = await db.exportar();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.sqlite3' }));
    a.download = `atss-copia-${new Date().toISOString().slice(0, 10)}.sqlite3`;
    a.click();
    URL.revokeObjectURL(a.href);
    localStorage.setItem('atss-ultima-copia', new Date().toISOString());
    aviso('Copia descargada.', 'ok');
  };
  $('#restaurar').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f || !confirm('Se sustituirán todos los datos actuales por los de la copia. ¿Continuar?')) return;
    try { await db.importar(await f.arrayBuffer()); aviso('Copia restaurada.', 'ok'); } catch (err) { aviso(err.message, 'error'); }
  };
}

// ------------------------------------------------------------------ Arranque

const vistas = { normas: vistaNormas, catalogo: () => vistaCatalogo(), copia: vistaCopia };

async function navegar() {
  const vista = (location.hash.slice(1) || 'normas');
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('activo', a.getAttribute('href') === '#' + vista));
  aviso('');
  try { await (vistas[vista] || vistaNormas)(); } catch (e) { aviso(e.message, 'error'); }
}

async function arrancar() {
  try {
    const info = await db.init();
    const estado = await db.prepararEsquema();
    $('#estado').textContent = `SQLite ${info.version} · ${info.persistente ? 'datos guardados en este navegador' : 'SIN almacenamiento persistente: los cambios se perderán'}${estado === 'creada' ? ' · base de datos creada' : estado === 'actualizada' ? ' · base de datos actualizada: pulsa «Cargar o actualizar todas las normas»' : ''}`;
    if (!info.persistente) $('#estado').classList.add('error');
    const ultima = localStorage.getItem('atss-ultima-copia');
    if (!ultima || Date.now() - Date.parse(ultima) > 86400000) $('#estado').textContent += ' · haz copia de seguridad';
    if (navigator.storage?.persist) navigator.storage.persist();
    window.addEventListener('hashchange', navegar);
    await navegar();
  } catch (e) {
    $('#estado').textContent = 'No se ha podido iniciar la base de datos: ' + e.message;
    $('#estado').classList.add('error');
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
arrancar();
