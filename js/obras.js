// Pantallas de obras: ficha, documentos (PSS, modificaciones, procedimientos), búsqueda
// y asignación del apartado del PSS a cada medida.

import { leerPdf, huella } from './extraer-pdf.js';
import { analizarDocumento, citaApartado } from './pss.js';
import { ordenarApartados } from './proponer.js';

const TIPOS_DOC = { PSS: 'PSS', modificacion_PSS: 'Modificación del PSS', procedimiento: 'Procedimiento', evaluacion: 'Evaluación de riesgos', plan_emergencia: 'Plan de emergencia', otro: 'Otro' };
const hoy = () => new Date().toISOString().slice(0, 10);

export function crearVistasObras({ db, $, esc, aviso, principal, visitas }) {

  async function vistaObras() {
    const obras = await db.all(`SELECT o.id, o.nombre, o.ubicacion, o.promotor, o.activa, v.nombre AS tipo,
        (SELECT count(*) FROM documento_obra d WHERE d.obra_id = o.id) AS documentos
      FROM obra o LEFT JOIN valor_faceta v ON v.id = o.tipo_obra_id ORDER BY o.activa DESC, o.nombre`);
    const tipos = await db.all("SELECT id, nombre, referencia FROM valor_faceta WHERE faceta = 'tipo_obra' ORDER BY codigo");
    principal().innerHTML = `
      <h2>Obras</h2>
      <ul class="lista-medidas">${obras.map(o => `
        <li><a href="#obra-${o.id}"><b>${esc(o.nombre)}</b></a> ${o.activa ? '' : '<span class="estado">cerrada</span>'}
          <div class="nota">${esc([o.ubicacion, o.promotor, o.tipo].filter(Boolean).join(' · '))} · ${o.documentos} documentos</div></li>`).join('') || '<li class="nota">Todavía no hay obras.</li>'}
      </ul>
      <h3>Nueva obra</h3>
      <form id="nueva-obra" class="formulario">
        <input name="nombre" placeholder="Nombre de la obra (como en el acta)" required size="50">
        <input name="ubicacion" placeholder="Dirección o ubicación" size="40">
        <input name="promotor" placeholder="Promotor / cliente" size="30">
        <select name="tipo"><option value="">Tipo de obra (Anexo I RD 1627/1997)</option>${tipos.map(t => `<option value="${t.id}">${esc(t.nombre)}</option>`).join('')}</select>
        <button class="principal">Crear obra</button>
      </form>`;
    $('#nueva-obra').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const { lastInsertRowid } = await db.run('INSERT INTO obra (nombre, ubicacion, promotor, tipo_obra_id, fecha_inicio) VALUES (?,?,?,?,?)',
        [f.nombre.value.trim(), f.ubicacion.value.trim() || null, f.promotor.value.trim() || null, f.tipo.value ? Number(f.tipo.value) : null, hoy()]);
      location.hash = '#obra-' + lastInsertRowid;
    };
  }

  async function vistaObra(id, busqueda = '') {
    const [obra] = await db.all('SELECT o.*, v.nombre AS tipo FROM obra o LEFT JOIN valor_faceta v ON v.id = o.tipo_obra_id WHERE o.id = ?', [id]);
    if (!obra) { principal().innerHTML = '<p>Obra no encontrada.</p>'; return; }
    const docs = await db.all(`SELECT d.*, (SELECT count(*) FROM fragmento_documento f WHERE f.documento_id = d.id) AS apartados
      FROM documento_obra d WHERE d.obra_id = ? ORDER BY d.vigente_hasta IS NOT NULL, d.vigente_desde DESC`, [id]);
    const asignadas = (await db.all('SELECT count(*) AS n FROM apartado_pss_medida WHERE obra_id = ?', [id]))[0].n;
    let resultados = [];
    if (busqueda) {
      resultados = await db.all(`SELECT f.id, f.apartado_codigo, f.apartado_titulo, f.pagina_inicio, d.titulo AS documento,
          snippet(fragmento_fts, 0, '[', ']', '…', 24) AS extracto
        FROM fragmento_fts JOIN fragmento_documento f ON f.id = fragmento_fts.rowid JOIN documento_obra d ON d.id = f.documento_id
        WHERE fragmento_fts MATCH ? AND d.obra_id = ? AND d.vigente_hasta IS NULL ORDER BY rank LIMIT 40`, [busqueda, id]);
    }
    principal().innerHTML = `
      <p><a href="#obras">← Obras</a></p>
      <h2>${esc(obra.nombre)}</h2>
      <p class="nota">${esc([obra.ubicacion, obra.promotor, obra.tipo].filter(Boolean).join(' · '))}</p>
      ${visitas ? await visitas.seccionObra(id) : ''}
      <h3>Documentos</h3>
      <table class="tabla"><thead><tr><th>Documento</th><th>Aprobación</th><th>Vigencia</th><th>Apartados</th><th></th></tr></thead><tbody>
      ${docs.map(d => `<tr>
        <td><b>${esc(TIPOS_DOC[d.tipo] || d.tipo)}</b> · ${esc(d.titulo)}${d.version ? ' · ' + esc(d.version) : ''}<br><span class="nota">${esc(d.archivo)}</span></td>
        <td>${esc(d.fecha_aprobacion || '')}</td>
        <td>${esc(d.vigente_desde)} → ${d.vigente_hasta ? esc(d.vigente_hasta) : '<b>vigente</b>'}</td>
        <td>${d.apartados}</td>
        <td><a href="#documento-${d.id}">Ver apartados</a></td></tr>`).join('') || '<tr><td colspan="5" class="nota">Sin documentos.</td></tr>'}
      </tbody></table>
      <h3>Cargar documento</h3>
      <form id="cargar-doc" class="formulario">
        <select name="tipo">${Object.entries(TIPOS_DOC).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <input name="titulo" placeholder="Título (p. ej. PSS L400 kV Minglanilla - Requena)" required size="45">
        <input name="version" placeholder="Versión o revisión" size="12">
        <label class="nota">Aprobado el <input type="date" name="fecha"></label>
        <input type="file" name="archivo" accept="application/pdf,.pdf" required>
        <label class="nota"><input type="checkbox" name="ocr" checked> Reconocer texto en páginas escaneadas (más lento)</label>
        <button class="principal">Analizar</button>
      </form>
      <div id="diagnostico"></div>
      <h3>Buscar en los documentos vigentes</h3>
      <form id="buscar-pss"><input name="q" value="${esc(busqueda)}" placeholder="p. ej. eslingas, viento, recurso preventivo" size="40"> <button>Buscar</button></form>
      <ul class="lista-bloques">${resultados.map(r => `<li><b>${esc(r.apartado_codigo || '')} ${esc(r.apartado_titulo || '')}</b>
        <span class="nota">${esc(r.documento)} · pág. ${r.pagina_inicio}</span><div class="extracto">${esc(r.extracto)}</div></li>`).join('')}</ul>
      <h3>Apartados del PSS en las medidas</h3>
      <p>${asignadas} medidas tienen ya asignado su apartado del PSS en esta obra.
        <a href="#asignar-${id}"><button>Asignar apartados del PSS a las medidas</button></a></p>`;
    if (visitas) visitas.conectarSeccionObra(id);
    $('#buscar-pss').onsubmit = (e) => { e.preventDefault(); vistaObra(id, e.target.q.value.trim()).catch(err => aviso('Búsqueda no válida: ' + err.message, 'error')); };
    $('#cargar-doc').onsubmit = (e) => { e.preventDefault(); analizar(id, e.target); };
  }

  // Lee el PDF, lo analiza y enseña el diagnóstico antes de guardar nada.
  async function analizar(obraId, f) {
    const archivo = f.archivo.files[0];
    if (!archivo) return;
    const caja = $('#diagnostico');
    const progreso = (t) => { caja.innerHTML = `<p class="nota">${esc(t)}</p>`; };
    try {
      const bytes = await archivo.arrayBuffer();
      const hash = await huella(bytes);
      const repetido = await db.all('SELECT titulo FROM documento_obra WHERE obra_id = ? AND huella_sha256 = ?', [obraId, hash]);
      if (repetido.length) return aviso(`Este archivo ya está cargado en la obra como «${repetido[0].titulo}».`, 'alerta');
      progreso('Abriendo el PDF…');
      const paginas = await leerPdf(bytes, { ocr: f.ocr.checked, progreso });
      const datos = { tipo: f.tipo.value, titulo: f.titulo.value.trim(), version: f.version.value.trim() || null, fecha: f.fecha.value || null, archivo: archivo.name, hash };
      const excluir = new Set(analizarDocumento(paginas).personales.map(p => p.pagina));
      pintarDiagnostico(obraId, paginas, datos, excluir);
    } catch (e) {
      caja.innerHTML = '';
      aviso('No se ha podido leer el PDF: ' + e.message, 'error');
    }
  }

  function pintarDiagnostico(obraId, paginas, datos, excluir) {
    const r = analizarDocumento(paginas, { excluir });
    const caja = $('#diagnostico');
    const lista = r.apartados.map(a => `${a.subapartado ? `    ${a.codigo} › ` : (a.codigo || '·') + '  '}${a.titulo}  (pág. ${a.pagina_inicio}${a.pagina_fin !== a.pagina_inicio ? '-' + a.pagina_fin : ''}, ${a.texto.length} caracteres)`).join('\n');
    const sinOcr = r.escaneadas.filter(n => !paginas.find(p => p.numero === n).lineas.length);
    caja.innerHTML = `
      <div class="panel">
        <h3>Diagnóstico</h3>
        <p>${r.paginas} páginas · ${r.apartados.length} apartados detectados
          ${r.indice.length ? ` · índice en pág. ${r.indice.join(', ')} (no se usa)` : ''}
          ${r.escaneadas.length ? ` · ${r.escaneadas.length} páginas escaneadas${sinOcr.length ? ` (${sinOcr.length} sin texto: activa el reconocimiento)` : ' (texto reconocido)'}` : ''}</p>
        ${r.personales.length ? `<p class="alerta">Páginas que parecen contener datos personales. Las marcadas <b>no se guardan</b>:</p>
          <ul>${r.personales.map(p => `<li><label><input type="checkbox" class="excluir" value="${p.pagina}" ${excluir.has(p.pagina) ? 'checked' : ''}> Página ${p.pagina}: ${esc(p.motivos.join(', '))}</label></li>`).join('')}</ul>` : '<p class="nota">No se han detectado páginas con datos personales.</p>'}
        <p class="nota">Lista de apartados detectados (solo títulos y páginas, sin el contenido). Puedes copiarla y enviármela si algo no cuadra.</p>
        <pre class="lista-apartados">${esc(lista)}</pre>
        <p><button id="copiar-lista">Copiar lista</button> <button id="guardar-doc" class="principal">Guardar documento</button> <button id="cancelar-doc">Cancelar</button></p>
      </div>`;
    caja.querySelectorAll('.excluir').forEach(c => c.onchange = () => {
      const nuevo = new Set([...caja.querySelectorAll('.excluir:checked')].map(x => Number(x.value)));
      pintarDiagnostico(obraId, paginas, datos, nuevo);
    });
    $('#copiar-lista').onclick = async () => { await navigator.clipboard.writeText(lista); aviso('Lista de apartados copiada.', 'ok'); };
    $('#cancelar-doc').onclick = () => { caja.innerHTML = ''; };
    $('#guardar-doc').onclick = () => guardarDocumento(obraId, datos, r.apartados);
  }

  async function guardarDocumento(obraId, d, apartados) {
    const desde = d.fecha || hoy();
    await db.run('BEGIN');
    try {
      if (d.tipo === 'PSS') {
        // Un PSS nuevo sustituye al anterior desde su fecha; las modificaciones y procedimientos se suman.
        await db.run("UPDATE documento_obra SET vigente_hasta = ? WHERE obra_id = ? AND tipo = 'PSS' AND vigente_hasta IS NULL", [desde, obraId]);
      }
      const { lastInsertRowid: docId } = await db.run(
        'INSERT INTO documento_obra (obra_id, tipo, titulo, version, fecha_aprobacion, vigente_desde, archivo, huella_sha256) VALUES (?,?,?,?,?,?,?,?)',
        [obraId, d.tipo, d.titulo, d.version, d.fecha, desde, d.archivo, d.hash]);
      let orden = 0;
      for (const a of apartados) {
        await db.run('INSERT INTO fragmento_documento (documento_id, apartado_codigo, apartado_titulo, pagina_inicio, pagina_fin, texto, origen, orden) VALUES (?,?,?,?,?,?,?,?)',
          [docId, a.codigo, a.titulo, a.pagina_inicio, a.pagina_fin, a.texto || '', 'nativo', ++orden]);
      }
      await db.run('COMMIT');
      aviso(`Documento guardado con ${apartados.length} apartados.`, 'ok');
      await vistaObra(obraId);
    } catch (e) {
      await db.run('ROLLBACK');
      aviso(e.message, 'error');
    }
  }

  async function vistaDocumento(docId) {
    const [d] = await db.all('SELECT * FROM documento_obra WHERE id = ?', [docId]);
    const frs = await db.all('SELECT id, apartado_codigo, apartado_titulo, pagina_inicio, pagina_fin, length(texto) AS n FROM fragmento_documento WHERE documento_id = ? ORDER BY orden', [docId]);
    principal().innerHTML = `
      <p><a href="#obra-${d.obra_id}">← Obra</a></p>
      <h2>${esc(d.titulo)}</h2>
      <p class="nota">${esc(TIPOS_DOC[d.tipo] || d.tipo)} · ${esc(d.archivo)} · vigente desde ${esc(d.vigente_desde)}${d.vigente_hasta ? ' hasta ' + esc(d.vigente_hasta) : ''}</p>
      <p><button id="eliminar-doc">Eliminar documento</button> <span class="nota">Para volver a cargarlo con otro análisis. Las medidas que tuvieran asignado un apartado de este documento quedan sin asignar.</span></p>
      <ul class="lista-bloques">${frs.map(f => `<li><a href="#" data-f="${f.id}"><b>${esc(f.apartado_codigo || '')}</b> ${esc(f.apartado_titulo || '')}</a>
        <span class="nota">pág. ${f.pagina_inicio}${f.pagina_fin !== f.pagina_inicio ? '-' + f.pagina_fin : ''} · ${f.n} caracteres</span><div class="texto-bloque" hidden></div></li>`).join('')}</ul>`;
    $('#eliminar-doc').onclick = async () => {
      if (!confirm(`¿Eliminar «${d.titulo}» y sus ${frs.length} apartados?`)) return;
      await db.run('BEGIN');
      try {
        await db.run('DELETE FROM apartado_pss_medida WHERE fragmento_id IN (SELECT id FROM fragmento_documento WHERE documento_id = ?)', [docId]);
        await db.run('DELETE FROM fragmento_documento WHERE documento_id = ?', [docId]);
        await db.run('DELETE FROM documento_obra WHERE id = ?', [docId]);
        // Si era el PSS vigente, el anterior vuelve a estarlo.
        if (d.tipo === 'PSS' && !d.vigente_hasta) {
          await db.run("UPDATE documento_obra SET vigente_hasta = NULL WHERE obra_id = ? AND tipo = 'PSS' AND vigente_hasta = ?", [d.obra_id, d.vigente_desde]);
        }
        await db.run('COMMIT');
        history.replaceState(null, '', '#obra-' + d.obra_id);
        await vistaObra(d.obra_id);
        aviso('Documento eliminado.', 'ok');
      } catch (e) { await db.run('ROLLBACK'); aviso(e.message, 'error'); }
    };
    principal().querySelectorAll('a[data-f]').forEach(a => a.onclick = async (e) => {
      e.preventDefault();
      const caja = a.parentElement.querySelector('.texto-bloque');
      if (!caja.hidden) { caja.hidden = true; return; }
      const [f] = await db.all('SELECT texto FROM fragmento_documento WHERE id = ?', [Number(a.dataset.f)]);
      caja.innerHTML = `<div class="texto-literal">${esc(f.texto)}</div>`;
      caja.hidden = false;
    });
  }

  // Asignación del apartado del PSS a cada medida activa, con sugerencias.
  async function vistaAsignacion(obraId) {
    const [obra] = await db.all('SELECT nombre FROM obra WHERE id = ?', [obraId]);
    const apartados = await db.all(`SELECT f.id, f.apartado_codigo, f.apartado_titulo AS titulo, f.texto, d.tipo
      FROM fragmento_documento f JOIN documento_obra d ON d.id = f.documento_id
      WHERE d.obra_id = ? AND d.vigente_hasta IS NULL AND f.excluido = 0 ORDER BY d.id, f.orden`, [obraId]);
    const medidas = await db.all(`SELECT m.id, m.codigo, m.texto, m.comprobacion, a.fragmento_id, a.cita_corta
      FROM medida m LEFT JOIN apartado_pss_medida a ON a.medida_id = m.id AND a.obra_id = ?
      WHERE m.estado = 'activa' ORDER BY a.fragmento_id IS NOT NULL, m.codigo`, [obraId]);
    const porId = new Map(apartados.map(a => [a.id, a]));
    const etiqueta = (a) => `${a.apartado_codigo ? a.apartado_codigo + ' ' : ''}${a.titulo}`;
    principal().innerHTML = `
      <p><a href="#obra-${obraId}">← ${esc(obra.nombre)}</a></p>
      <h2>Apartados del PSS por medida</h2>
      ${!apartados.length ? '<p class="alerta">Carga primero el PSS de la obra.</p>' : !medidas.length ? '<p class="alerta">No hay medidas activas en el catálogo.</p>' : `
      <p class="nota">Para cada medida, elige el apartado del PSS que la recoge. La app propone los más parecidos; el texto de la última columna es lo que saldrá en el acta.</p>
      <ul class="lista-medidas">${medidas.map(m => {
        const orden = ordenarApartados(m.texto + ' ' + (m.comprobacion || ''), apartados).slice(0, 5).map(x => x.id);
        const sugeridos = [...new Set([...(m.fragmento_id ? [m.fragmento_id] : []), ...orden])].map(i => porId.get(i)).filter(Boolean);
        const elegido = m.fragmento_id || orden[0] || null;
        const opciones = sugeridos.length
          ? sugeridos.map(a => `<option value="${a.id}" ${a.id === elegido ? 'selected' : ''}>${esc(etiqueta(a))}</option>`).join('') + '<option value="todos">— ver todos los apartados… —</option>'
          : '<option value="" selected>— sin sugerencia: elige el apartado —</option>' + apartados.map(a => `<option value="${a.id}">${esc(etiqueta(a))}</option>`).join('');
        return `<li data-medida="${m.id}">
          <div><b>${esc(m.codigo)}</b> ${m.fragmento_id ? '<span class="ok">✓ asignado</span>' : ''}</div>
          <div class="texto-medida">${esc(m.texto)}</div>
          <select class="apartado">${opciones}</select>
          <input class="cita" size="45" value="${esc(m.cita_corta || (elegido && porId.get(elegido) ? citaApartado(porId.get(elegido)) : ''))}" placeholder="Cómo se citará en el acta">
          <button class="guardar-asig principal">${m.fragmento_id ? 'Guardar cambio' : 'Aceptar'}</button>
        </li>`; }).join('')}
      </ul>`}`;
    principal().querySelectorAll('li[data-medida]').forEach(li => {
      const sel = li.querySelector('.apartado'), cita = li.querySelector('.cita');
      sel.onchange = () => {
        if (sel.value === 'todos') {
          sel.innerHTML = '<option value="" selected>— elige el apartado —</option>' + apartados.map(a => `<option value="${a.id}">${esc(etiqueta(a))}</option>`).join('');
        }
        const a = porId.get(Number(sel.value));
        if (a) cita.value = citaApartado(a);
      };
      li.querySelector('.guardar-asig').onclick = async () => {
        const fragmento = Number(sel.value);
        if (!fragmento || !cita.value.trim()) return aviso('Elige un apartado y escribe cómo se citará.', 'alerta');
        await db.run(`INSERT INTO apartado_pss_medida (obra_id, medida_id, fragmento_id, cita_corta) VALUES (?,?,?,?)
          ON CONFLICT(obra_id, medida_id) DO UPDATE SET fragmento_id = excluded.fragmento_id, cita_corta = excluded.cita_corta, asignado_en = datetime('now')`,
          [obraId, Number(li.dataset.medida), fragmento, cita.value.trim()]);
        li.querySelector('div').innerHTML = li.querySelector('div').innerHTML.replace(/ <span class="ok">.*<\/span>/, '') + ' <span class="ok">✓ asignado</span>';
        li.querySelector('.guardar-asig').textContent = 'Guardar cambio';
        aviso('Apartado asignado.', 'ok');
      };
    });
  }

  return { vistaObras, vistaObra, vistaDocumento, vistaAsignacion };
}
