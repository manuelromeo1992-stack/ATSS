// Visita en campo (móvil, sin cobertura) y acta preparada para pegar (portátil).

import { textoMedidaActa, nombreFoto } from './acta.js';
import { ordenarApartados } from './proponer.js';

const ahora = () => new Date();
const hoyLocal = () => { const d = ahora(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const horaLocal = () => ahora().toTimeString().slice(0, 5);

// Reduce una foto a un máximo de 1600 px y la guarda como JPEG.
async function reducirFoto(archivo) {
  const img = await createImageBitmap(archivo);
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
  const lienzo = document.createElement('canvas');
  lienzo.width = Math.round(img.width * escala); lienzo.height = Math.round(img.height * escala);
  lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
  const blob = await new Promise(r => lienzo.toBlob(r, 'image/jpeg', 0.8));
  return new Uint8Array(await blob.arrayBuffer());
}

const aBase64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const deBase64 = (b) => Uint8Array.from(atob(b), c => c.charCodeAt(0));

export function crearVistasVisitas({ db, $, esc, aviso, principal }) {

  // ---------------------------------------------------------------- datos

  async function textoFinalMedida(medidaId, obraId) {
    const [m] = await db.all('SELECT texto FROM medida WHERE id = ?', [medidaId]);
    const fuentes = await db.all(`SELECT f.criterio_autor, b.cita_corta, n.cita_corta AS norma, b.modificada_por_cita
      FROM fuente_medida f LEFT JOIN bloque_norma b ON b.id = f.bloque_norma_id LEFT JOIN norma n ON n.id = b.norma_id
      WHERE f.medida_id = ? ORDER BY f.orden`, [medidaId]);
    const [pss] = await db.all('SELECT cita_corta FROM apartado_pss_medida WHERE obra_id = ? AND medida_id = ?', [obraId, medidaId]);
    return textoMedidaActa(m.texto, fuentes, pss?.cita_corta);
  }

  async function guardarFotos(visitaId, destino, archivos) {
    let n = 0;
    for (const archivo of archivos) {
      const datos = await reducirFoto(archivo);
      const { lastInsertRowid } = await db.run(
        `INSERT INTO foto (visita_id, actividad_observada_id, comprobacion_id, recomendacion_id, archivo, tomada_en) VALUES (?,?,?,?,?,datetime('now'))`,
        [visitaId, destino.actividad || null, destino.comprobacion || null, destino.recomendacion || null, archivo.name || 'foto.jpg']);
      await db.run('INSERT INTO foto_contenido (foto_id, tipo, datos) VALUES (?,?,?)', [lastInsertRowid, 'image/jpeg', datos]);
      n++;
    }
    return n;
  }

  async function miniaturas(filtro, valor) {
    const fotos = await db.all(`SELECT f.id, c.datos FROM foto f JOIN foto_contenido c ON c.foto_id = f.id WHERE f.${filtro} = ? ORDER BY f.id`, [valor]);
    return fotos.map(f => `<span class="miniatura"><img src="${URL.createObjectURL(new Blob([f.datos], { type: 'image/jpeg' }))}" alt="foto"><button class="quitar-foto" data-foto="${f.id}" title="Quitar foto">✕</button></span>`).join('');
  }

  // ---------------------------------------------------------------- sección de visitas en la ficha de la obra

  async function seccionObra(obraId) {
    const visitas = await db.all(`SELECT v.id, v.fecha, v.hora, v.estado, v.exportada_en,
        (SELECT count(*) FROM actividad_observada a WHERE a.visita_id = v.id) AS actividades
      FROM visita v WHERE v.obra_id = ? ORDER BY v.fecha DESC, v.hora DESC`, [obraId]);
    return `
      <h3>Visitas</h3>
      <p><button id="nueva-visita" class="principal">Nueva visita</button>
        <label class="boton">Importar visita del móvil<input type="file" id="importar-visita" accept=".atssv" hidden></label></p>
      <ul class="lista-medidas">${visitas.map(v => `<li><a href="#visita-${v.id}"><b>${esc(v.fecha)} ${esc(v.hora)}</b></a>
        <span class="estado ${v.estado === 'emitida' ? 'activa' : ''}">${esc(v.estado)}</span> · ${v.actividades} actividades
        ${v.exportada_en ? `<span class="nota"> · exportada ${esc(v.exportada_en.slice(0, 16))}</span>` : ''}
        · <a href="#acta-${v.id}">acta</a></li>`).join('') || '<li class="nota">Sin visitas.</li>'}</ul>`;
  }

  function conectarSeccionObra(obraId) {
    $('#nueva-visita').onclick = async () => {
      const { lastInsertRowid } = await db.run('INSERT INTO visita (obra_id, fecha, hora, uuid) VALUES (?,?,?,?)', [obraId, hoyLocal(), horaLocal(), crypto.randomUUID()]);
      location.hash = '#visita-' + lastInsertRowid;
    };
    $('#importar-visita').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { const id = await importarVisita(new Uint8Array(await f.arrayBuffer())); location.hash = '#acta-' + id; }
      catch (err) { aviso(err.message, 'error'); }
    };
  }

  // ---------------------------------------------------------------- visita

  async function vistaVisita(id) {
    const [v] = await db.all('SELECT v.*, o.nombre AS obra FROM visita v JOIN obra o ON o.id = v.obra_id WHERE v.id = ?', [id]);
    if (!v) { principal().innerHTML = '<p>Visita no encontrada.</p>'; return; }
    const editable = v.estado !== 'emitida';
    const pendientes = await db.all(`SELECT r.id, r.empresa, r.texto, pv.fecha FROM recomendacion r JOIN visita pv ON pv.id = r.visita_id
      WHERE pv.obra_id = ? AND pv.id <> ? AND pv.fecha <= ? AND (r.atendida_en_visita_id IS NULL OR r.atendida_en_visita_id = ?)
      ORDER BY pv.fecha, r.orden`, [v.obra_id, id, v.fecha, id]);
    const atendidas = new Set((await db.all('SELECT id FROM recomendacion WHERE atendida_en_visita_id = ?', [id])).map(r => r.id));
    const actividades = await db.all('SELECT * FROM actividad_observada WHERE visita_id = ? ORDER BY orden', [id]);
    const medidas = await db.all(`SELECT mv.* FROM medida_visita mv JOIN actividad_observada a ON a.id = mv.actividad_observada_id WHERE a.visita_id = ? ORDER BY mv.orden`, [id]);
    const comprobaciones = await db.all('SELECT * FROM comprobacion_documental WHERE visita_id = ? ORDER BY orden', [id]);
    const recomendaciones = await db.all('SELECT * FROM recomendacion WHERE visita_id = ? ORDER BY orden', [id]);
    const textosTipo = await db.all('SELECT id, titulo, texto FROM texto_documental_tipo WHERE activo = 1 ORDER BY id');
    const facetas = await db.all("SELECT id, faceta, nombre, grupo FROM valor_faceta WHERE activo = 1 AND faceta IN ('actividad','equipo','condicion') ORDER BY grupo, nombre");
    const empresas = (await db.all(`SELECT DISTINCT empresa FROM (SELECT a.empresa FROM actividad_observada a JOIN visita x ON x.id = a.visita_id WHERE x.obra_id = ?
      UNION SELECT r.empresa FROM recomendacion r JOIN visita x ON x.id = r.visita_id WHERE x.obra_id = ?) ORDER BY empresa`, [v.obra_id, v.obra_id])).map(e => e.empresa);
    const grupos = [...new Set(facetas.filter(f => f.faceta === 'actividad').map(f => f.grupo))];

    const htmlActividad = async (a, i) => `
      <li data-actividad="${a.id}">
        <div><b>A${i + 1}. ${esc(a.titulo)}</b> · ${esc(a.empresa)}</div>
        <ul class="medidas-visita">${medidas.filter(m => m.actividad_observada_id === a.id).map(m => `
          <li>${esc(m.texto_final)}${m.criterio_autor ? ' <span class="nota">(criterio técnico)</span>' : ''}
            ${editable ? `<button class="quitar-medida" data-mv="${m.id}" title="Quitar">✕</button>` : ''}</li>`).join('') || '<li class="nota">Sin medidas.</li>'}</ul>
        ${editable ? `<div class="fila">
          <input class="medida-propia" placeholder="Añadir medida por criterio técnico" size="40"> <button class="anadir-medida">Añadir</button>
          <button class="ver-pss">Ver en el PSS</button>
          <label class="boton">📷 Fotos<input type="file" class="fotos-actividad" accept="image/*" capture="environment" multiple hidden></label>
          <button class="quitar-actividad">Quitar actividad</button></div>` : ''}
        <div class="pss-sugerido" hidden></div>
        <div class="fotos">${await miniaturas('actividad_observada_id', a.id)}</div>
      </li>`;

    principal().innerHTML = `
      <p><a href="#obra-${v.obra_id}">← ${esc(v.obra)}</a> · <a href="#acta-${id}">Ver acta</a></p>
      <h2>Visita ${esc(v.fecha)} ${esc(v.hora)} <span class="estado">${esc(v.estado)}</span></h2>
      ${editable ? `<form id="datos-visita" class="formulario">
        <input type="date" name="fecha" value="${esc(v.fecha)}"> <input type="time" name="hora" value="${esc(v.hora)}">
        <input name="meteo" value="${esc(v.meteorologia || '')}" placeholder="Condiciones meteorológicas (viento, lluvia…)" size="40">
        <button>Guardar</button></form>` : `<p class="nota">${esc(v.meteorologia || '')}</p>`}

      ${pendientes.length ? `<h3>Recomendaciones de visitas anteriores</h3><ul class="lista-medidas">${pendientes.map(r => `
        <li><span class="nota">${esc(r.fecha)}</span> · <b>${esc(r.empresa)}</b>: ${esc(r.texto)}
          ${editable ? `<button class="atendida" data-rec="${r.id}">${atendidas.has(r.id) ? '✓ Atendida (deshacer)' : 'Marcar atendida'}</button>` : atendidas.has(r.id) ? ' <span class="ok">✓ atendida</span>' : ''}</li>`).join('')}</ul>` : ''}

      <h3>1. Actividades observadas</h3>
      <ul class="lista-medidas" id="actividades">${(await Promise.all(actividades.map(htmlActividad))).join('')}</ul>
      ${editable ? `<form id="nueva-actividad" class="formulario">
        <select name="actividad" required><option value="">Actividad…</option>${grupos.map(g => `<optgroup label="${esc(g)}">${facetas.filter(f => f.faceta === 'actividad' && f.grupo === g).map(f => `<option value="${f.id}">${esc(f.nombre)}</option>`).join('')}</optgroup>`).join('')}</select>
        <select name="equipos" multiple size="4" title="Equipos (puedes elegir varios)">${facetas.filter(f => f.faceta === 'equipo').map(f => `<option value="${f.id}">${esc(f.nombre)}</option>`).join('')}</select>
        <select name="condiciones" multiple size="4" title="Condiciones (puedes elegir varias)">${facetas.filter(f => f.faceta === 'condicion').map(f => `<option value="${f.id}">${esc(f.nombre)}</option>`).join('')}</select>
        <input name="titulo" placeholder="Título en el acta" size="35" required>
        <input name="empresa" placeholder="Empresa" list="empresas" size="20" required>
        <datalist id="empresas">${empresas.map(e => `<option value="${esc(e)}">`).join('')}</datalist>
        <button class="principal">Añadir actividad</button>
      </form>` : ''}

      <h3>2. Gestión documental</h3>
      <ul class="lista-medidas">${(await Promise.all(comprobaciones.map(async c => `<li data-comprobacion="${c.id}">
        ${editable ? `<textarea class="texto-comprobacion" rows="3">${esc(c.texto_final)}</textarea>
          <div class="fila"><label class="boton">📷 Foto<input type="file" class="fotos-comprobacion" accept="image/*" capture="environment" multiple hidden></label>
          <button class="quitar-comprobacion">Quitar</button></div>` : esc(c.texto_final)}
        <div class="fotos">${await miniaturas('comprobacion_id', c.id)}</div></li>`))).join('')}</ul>
      ${editable ? `<p>${textosTipo.filter(t => !comprobaciones.some(c => c.texto_tipo_id === t.id)).map(t => `<button class="anadir-doc" data-tipo="${t.id}">+ ${esc(t.titulo)}</button>`).join(' ')}</p>` : ''}

      <h3>3. Recomendaciones</h3>
      <ul class="lista-medidas">${(await Promise.all(recomendaciones.map(async r => `<li data-recomendacion="${r.id}">
        <b>${esc(r.empresa)}</b>: ${esc(r.texto)}
        ${editable ? `<div class="fila"><label class="boton">📷 Foto<input type="file" class="fotos-recomendacion" accept="image/*" capture="environment" multiple hidden></label>
          <button class="quitar-recomendacion">Quitar</button></div>` : ''}
        <div class="fotos">${await miniaturas('recomendacion_id', r.id)}</div></li>`))).join('')}</ul>
      ${editable ? `<form id="nueva-recomendacion" class="formulario">
        <input name="empresa" placeholder="Empresa" list="empresas" size="20" required>
        <textarea name="texto" rows="2" cols="50" placeholder="Recomendación" required></textarea>
        <button class="principal">Añadir recomendación</button></form>` : ''}

      <h3>Terminar</h3>
      <p>${editable && v.estado === 'abierta' ? '<button id="cerrar-visita">Cerrar visita</button> ' : ''}
        ${!editable ? '<button id="reabrir-visita">Reabrir para corregir</button> ' : ''}
        <button id="exportar-visita" class="principal">Exportar visita (para el portátil)</button>
        <a href="#acta-${id}"><button>Ver acta</button></a></p>`;

    conectarVisita(v, id);
  }

  function conectarVisita(v, id) {
    const recargar = () => vistaVisita(id);
    const sig = async (tabla, campo = 'visita_id') => ((await db.all(`SELECT coalesce(max(orden), 0) + 1 AS n FROM ${tabla} WHERE ${campo} = ?`, [id]))[0].n);

    $('#datos-visita')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await db.run('UPDATE visita SET fecha = ?, hora = ?, meteorologia = ? WHERE id = ?', [e.target.fecha.value, e.target.hora.value, e.target.meteo.value.trim() || null, id]);
      aviso('Datos de la visita guardados.', 'ok');
    });

    principal().querySelectorAll('.atendida').forEach(b => b.onclick = async () => {
      const recId = Number(b.dataset.rec);
      const [r] = await db.all('SELECT atendida_en_visita_id FROM recomendacion WHERE id = ?', [recId]);
      await db.run('UPDATE recomendacion SET atendida_en_visita_id = ? WHERE id = ?', [r.atendida_en_visita_id === id ? null : id, recId]);
      await recargar();
    });

    const form = $('#nueva-actividad');
    if (form) {
      form.actividad.onchange = () => { if (!form.titulo.value) form.titulo.value = form.actividad.selectedOptions[0]?.text || ''; };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const facetas = [Number(form.actividad.value), ...[...form.equipos.selectedOptions, ...form.condiciones.selectedOptions].map(o => Number(o.value))];
        await db.run('BEGIN');
        try {
          const { lastInsertRowid: aId } = await db.run('INSERT INTO actividad_observada (visita_id, titulo, empresa, orden) VALUES (?,?,?,?)',
            [id, form.titulo.value.trim(), form.empresa.value.trim(), await sig('actividad_observada')]);
          for (const f of facetas) await db.run('INSERT OR IGNORE INTO actividad_observada_faceta VALUES (?,?)', [aId, f]);
          const propuestas = await db.all('SELECT DISTINCT medida_id FROM medida_propuesta WHERE actividad_observada_id = ? ORDER BY medida_id', [aId]);
          let orden = 0;
          for (const p of propuestas) {
            await db.run('INSERT INTO medida_visita (actividad_observada_id, medida_id, texto_final, orden) VALUES (?,?,?,?)', [aId, p.medida_id, await textoFinalMedida(p.medida_id, v.obra_id), ++orden]);
          }
          await db.run('COMMIT');
          aviso(propuestas.length ? `${propuestas.length} medidas propuestas. Quita las que no apliquen.` : 'No hay medidas activas para esta combinación. Añádelas por criterio técnico o activa más medidas en el Catálogo.', propuestas.length ? 'ok' : 'alerta');
        } catch (err) { await db.run('ROLLBACK'); return aviso(err.message, 'error'); }
        await recargar();
      };
    }

    principal().querySelectorAll('li[data-actividad]').forEach(li => {
      const aId = Number(li.dataset.actividad);
      li.querySelectorAll('.quitar-medida').forEach(b => b.onclick = async () => { await db.run('DELETE FROM medida_visita WHERE id = ?', [Number(b.dataset.mv)]); await recargar(); });
      const anadir = li.querySelector('.anadir-medida');
      if (anadir) anadir.onclick = async () => {
        const t = li.querySelector('.medida-propia').value.trim();
        if (!t) return;
        const [{ n }] = await db.all('SELECT coalesce(max(orden), 0) + 1 AS n FROM medida_visita WHERE actividad_observada_id = ?', [aId]);
        await db.run('INSERT INTO medida_visita (actividad_observada_id, medida_id, texto_final, criterio_autor, orden) VALUES (?,NULL,?,1,?)', [aId, /[.!?]$/.test(t) ? t : t + '.', n]);
        await recargar();
      };
      li.querySelector('.quitar-actividad')?.addEventListener('click', async () => {
        if (!confirm('¿Quitar esta actividad con sus medidas y fotos?')) return;
        await db.run('DELETE FROM actividad_observada WHERE id = ?', [aId]); await recargar();
      });
      li.querySelector('.fotos-actividad')?.addEventListener('change', async (e) => { await guardarFotos(id, { actividad: aId }, e.target.files); await recargar(); });
      li.querySelector('.ver-pss')?.addEventListener('click', async () => {
        const caja = li.querySelector('.pss-sugerido');
        if (!caja.hidden) { caja.hidden = true; return; }
        const [a] = await db.all(`SELECT a.titulo, group_concat(vf.nombre, ' ') AS facetas FROM actividad_observada a
          LEFT JOIN actividad_observada_faceta af ON af.actividad_observada_id = a.id LEFT JOIN valor_faceta vf ON vf.id = af.valor_faceta_id WHERE a.id = ?`, [aId]);
        const apartados = await db.all(`SELECT f.id, f.apartado_codigo, f.apartado_titulo AS titulo, f.texto FROM fragmento_documento f
          JOIN documento_obra d ON d.id = f.documento_id WHERE d.obra_id = ? AND d.vigente_desde <= ? AND (d.vigente_hasta IS NULL OR d.vigente_hasta > ?) AND f.excluido = 0`, [v.obra_id, v.fecha, v.fecha]);
        const orden = ordenarApartados(`${a.titulo} ${a.facetas || ''}`, apartados).slice(0, 3);
        const porId = new Map(apartados.map(x => [x.id, x]));
        caja.innerHTML = orden.length ? orden.map(o => { const x = porId.get(o.id); return `<details><summary>${esc(x.apartado_codigo || '')} ${esc(x.titulo)}</summary><div class="texto-literal">${esc(x.texto)}</div></details>`; }).join('')
          : '<p class="alerta">El PSS vigente no parece contemplar esta actividad. Puede ser una observación para el acta.</p>';
        caja.hidden = false;
      });
    });

    principal().querySelectorAll('.anadir-doc').forEach(b => b.onclick = async () => {
      const [t] = await db.all('SELECT texto FROM texto_documental_tipo WHERE id = ?', [Number(b.dataset.tipo)]);
      await db.run('INSERT INTO comprobacion_documental (visita_id, texto_tipo_id, texto_final, orden) VALUES (?,?,?,?)', [id, Number(b.dataset.tipo), t.texto, await sig('comprobacion_documental')]);
      await recargar();
    });
    principal().querySelectorAll('li[data-comprobacion]').forEach(li => {
      const cId = Number(li.dataset.comprobacion);
      li.querySelector('.texto-comprobacion')?.addEventListener('change', async (e) => { await db.run('UPDATE comprobacion_documental SET texto_final = ? WHERE id = ?', [e.target.value.trim(), cId]); aviso('Guardado.', 'ok'); });
      li.querySelector('.quitar-comprobacion')?.addEventListener('click', async () => { await db.run('DELETE FROM comprobacion_documental WHERE id = ?', [cId]); await recargar(); });
      li.querySelector('.fotos-comprobacion')?.addEventListener('change', async (e) => { await guardarFotos(id, { comprobacion: cId }, e.target.files); await recargar(); });
    });

    $('#nueva-recomendacion')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await db.run('INSERT INTO recomendacion (visita_id, empresa, texto, orden) VALUES (?,?,?,?)', [id, e.target.empresa.value.trim(), e.target.texto.value.trim(), await sig('recomendacion')]);
      await recargar();
    });
    principal().querySelectorAll('li[data-recomendacion]').forEach(li => {
      const rId = Number(li.dataset.recomendacion);
      li.querySelector('.quitar-recomendacion')?.addEventListener('click', async () => { await db.run('DELETE FROM recomendacion WHERE id = ?', [rId]); await recargar(); });
      li.querySelector('.fotos-recomendacion')?.addEventListener('change', async (e) => { await guardarFotos(id, { recomendacion: rId }, e.target.files); await recargar(); });
    });
    principal().querySelectorAll('.quitar-foto').forEach(b => b.onclick = async () => { await db.run('DELETE FROM foto WHERE id = ?', [Number(b.dataset.foto)]); await recargar(); });

    $('#reabrir-visita')?.addEventListener('click', async () => {
      if (!confirm('El acta emitida se conserva tal como está. Si corriges la visita, emite después una revisión. ¿Reabrir?')) return;
      await db.run("UPDATE visita SET estado = 'cerrada' WHERE id = ?", [id]); await recargar();
    });
    $('#cerrar-visita')?.addEventListener('click', async () => { await db.run("UPDATE visita SET estado = 'cerrada' WHERE id = ?", [id]); await recargar(); });
    $('#exportar-visita').onclick = () => exportarVisita(id);
  }

  // ---------------------------------------------------------------- intercambio móvil → portátil

  async function exportarVisita(id) {
    const [v] = await db.all('SELECT v.*, o.nombre AS obra FROM visita v JOIN obra o ON o.id = v.obra_id WHERE v.id = ?', [id]);
    const actividades = await db.all('SELECT id, titulo, empresa, orden FROM actividad_observada WHERE visita_id = ? ORDER BY orden', [id]);
    for (const a of actividades) {
      a.facetas = (await db.all('SELECT vf.codigo FROM actividad_observada_faceta af JOIN valor_faceta vf ON vf.id = af.valor_faceta_id WHERE af.actividad_observada_id = ?', [a.id])).map(f => f.codigo);
      a.medidas = await db.all('SELECT m.codigo, mv.texto_final, mv.criterio_autor, mv.orden FROM medida_visita mv LEFT JOIN medida m ON m.id = mv.medida_id WHERE mv.actividad_observada_id = ? ORDER BY mv.orden', [a.id]);
    }
    const comprobaciones = await db.all('SELECT c.id, t.codigo AS tipo, c.texto_final, c.orden FROM comprobacion_documental c LEFT JOIN texto_documental_tipo t ON t.id = c.texto_tipo_id WHERE c.visita_id = ? ORDER BY c.orden', [id]);
    const recomendaciones = await db.all('SELECT id, empresa, texto, orden FROM recomendacion WHERE visita_id = ? ORDER BY orden', [id]);
    const fotos = (await db.all(`SELECT f.actividad_observada_id, f.comprobacion_id, f.recomendacion_id, f.archivo, f.tomada_en, f.comentario, c.datos
      FROM foto f JOIN foto_contenido c ON c.foto_id = f.id WHERE f.visita_id = ? ORDER BY f.id`, [id])).map(f => ({ ...f, datos: aBase64(f.datos) }));
    const atendidas = await db.all('SELECT pv.uuid AS visita, r.orden FROM recomendacion r JOIN visita pv ON pv.id = r.visita_id WHERE r.atendida_en_visita_id = ?', [id]);
    const paquete = { tipo: 'atss-visita', version: 1, obra: v.obra,
      visita: { uuid: v.uuid, fecha: v.fecha, hora: v.hora, meteorologia: v.meteorologia, estado: v.estado },
      actividades, comprobaciones, recomendaciones, fotos, atendidas };
    const cifrado = await db.cifrar(new TextEncoder().encode(JSON.stringify(paquete)));
    const nombre = `visita-${v.fecha}-${v.obra.replace(/[^\wáéíóúñÁÉÍÓÚÑ -]+/g, '').slice(0, 40).trim()}.atssv`;
    const archivo = new File([cifrado], nombre, { type: 'application/octet-stream' });
    await db.run("UPDATE visita SET exportada_en = datetime('now') WHERE id = ?", [id]);
    // En el móvil, el menú de compartir permite enviarla directamente a OneDrive.
    if (navigator.canShare?.({ files: [archivo] })) {
      try { await navigator.share({ files: [archivo], title: nombre }); aviso('Visita exportada. Guárdala en la carpeta ATSS/entrada de OneDrive.', 'ok'); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(archivo); a.download = nombre; a.click(); URL.revokeObjectURL(a.href);
    aviso(`Visita exportada (${nombre}). Súbela a la carpeta ATSS/entrada de OneDrive.`, 'ok');
  }

  async function importarVisita(bytes) {
    const p = JSON.parse(new TextDecoder().decode(await db.descifrar(bytes)));
    if (p.tipo !== 'atss-visita') throw new Error('El archivo no es una visita de ATSS.');
    const idDe = async (tabla, codigo) => codigo ? (await db.all(`SELECT id FROM ${tabla} WHERE codigo = ?`, [codigo]))[0]?.id ?? null : null;
    await db.run('BEGIN');
    try {
      let [obra] = await db.all('SELECT id FROM obra WHERE nombre = ?', [p.obra]);
      if (!obra) obra = { id: (await db.run('INSERT INTO obra (nombre) VALUES (?)', [p.obra])).lastInsertRowid };
      const [previa] = await db.all('SELECT id, estado FROM visita WHERE uuid = ?', [p.visita.uuid]);
      if (previa?.estado === 'emitida') throw new Error('Esta visita ya está emitida en el portátil; no se sobrescribe.');
      if (previa) {
        await db.run('UPDATE recomendacion SET atendida_en_visita_id = NULL WHERE atendida_en_visita_id = ?', [previa.id]);
        await db.run('DELETE FROM acta_preparada WHERE visita_id = ? AND emitida_en IS NULL', [previa.id]);
        await db.run('DELETE FROM visita WHERE id = ?', [previa.id]);
      }
      const { lastInsertRowid: vId } = await db.run('INSERT INTO visita (obra_id, fecha, hora, meteorologia, estado, uuid) VALUES (?,?,?,?,?,?)',
        [obra.id, p.visita.fecha, p.visita.hora, p.visita.meteorologia, p.visita.estado === 'emitida' ? 'cerrada' : p.visita.estado, p.visita.uuid]);
      const mapa = { actividad: new Map(), comprobacion: new Map(), recomendacion: new Map() };
      for (const a of p.actividades) {
        const { lastInsertRowid } = await db.run('INSERT INTO actividad_observada (visita_id, titulo, empresa, orden) VALUES (?,?,?,?)', [vId, a.titulo, a.empresa, a.orden]);
        mapa.actividad.set(a.id, lastInsertRowid);
        for (const c of a.facetas) { const f = await idDe('valor_faceta', c); if (f) await db.run('INSERT OR IGNORE INTO actividad_observada_faceta VALUES (?,?)', [lastInsertRowid, f]); }
        for (const m of a.medidas) {
          const mId = await idDe('medida', m.codigo);
          await db.run('INSERT INTO medida_visita (actividad_observada_id, medida_id, texto_final, criterio_autor, orden) VALUES (?,?,?,?,?)',
            [lastInsertRowid, mId, m.texto_final, mId ? m.criterio_autor : 1, m.orden]);
        }
      }
      for (const c of p.comprobaciones) {
        const { lastInsertRowid } = await db.run('INSERT INTO comprobacion_documental (visita_id, texto_tipo_id, texto_final, orden) VALUES (?,?,?,?)', [vId, await idDe('texto_documental_tipo', c.tipo), c.texto_final, c.orden]);
        mapa.comprobacion.set(c.id, lastInsertRowid);
      }
      for (const r of p.recomendaciones) {
        const { lastInsertRowid } = await db.run('INSERT INTO recomendacion (visita_id, empresa, texto, orden) VALUES (?,?,?,?)', [vId, r.empresa, r.texto, r.orden]);
        mapa.recomendacion.set(r.id, lastInsertRowid);
      }
      for (const f of p.fotos) {
        const { lastInsertRowid } = await db.run('INSERT INTO foto (visita_id, actividad_observada_id, comprobacion_id, recomendacion_id, archivo, tomada_en, comentario) VALUES (?,?,?,?,?,?,?)',
          [vId, mapa.actividad.get(f.actividad_observada_id) ?? null, mapa.comprobacion.get(f.comprobacion_id) ?? null, mapa.recomendacion.get(f.recomendacion_id) ?? null, f.archivo, f.tomada_en, f.comentario]);
        await db.run('INSERT INTO foto_contenido (foto_id, tipo, datos) VALUES (?,?,?)', [lastInsertRowid, 'image/jpeg', deBase64(f.datos)]);
      }
      for (const at of p.atendidas) {
        await db.run('UPDATE recomendacion SET atendida_en_visita_id = ? WHERE orden = ? AND visita_id = (SELECT id FROM visita WHERE uuid = ?)', [vId, at.orden, at.visita]);
      }
      await db.run('COMMIT');
      aviso(`Visita del ${p.visita.fecha} importada: ${p.actividades.length} actividades, ${p.fotos.length} fotos.`, 'ok');
      return vId;
    } catch (e) { await db.run('ROLLBACK'); throw e; }
  }

  // ---------------------------------------------------------------- acta para pegar

  async function datosActa(id) {
    const actividades = await db.all('SELECT id, titulo, empresa FROM actividad_observada WHERE visita_id = ? ORDER BY orden', [id]);
    for (const a of actividades) a.medidas = (await db.all('SELECT texto_final FROM medida_visita WHERE actividad_observada_id = ? ORDER BY orden', [a.id])).map(m => m.texto_final);
    const documentales = await db.all('SELECT id, texto_final FROM comprobacion_documental WHERE visita_id = ? ORDER BY orden', [id]);
    const recomendaciones = await db.all('SELECT id, empresa, texto FROM recomendacion WHERE visita_id = ? ORDER BY orden', [id]);
    return { actividades, documentales, recomendaciones };
  }

  async function fotosActa(id) {
    const fotos = await db.all(`SELECT f.id, f.actividad_observada_id, f.comprobacion_id, f.recomendacion_id, c.datos FROM foto f JOIN foto_contenido c ON c.foto_id = f.id WHERE f.visita_id = ? ORDER BY f.id`, [id]);
    const d = await datosActa(id);
    const cuenta = new Map();
    return fotos.map(f => {
      let prefijo = 'V', titulo = 'visita';
      const ia = d.actividades.findIndex(a => a.id === f.actividad_observada_id);
      const ic = d.documentales.findIndex(c => c.id === f.comprobacion_id);
      const ir = d.recomendaciones.findIndex(r => r.id === f.recomendacion_id);
      if (ia >= 0) { prefijo = 'A' + (ia + 1); titulo = d.actividades[ia].titulo; }
      else if (ic >= 0) { prefijo = 'D' + (ic + 1); titulo = 'Gestión documental'; }
      else if (ir >= 0) { prefijo = 'R' + (ir + 1); titulo = d.recomendaciones[ir].empresa; }
      const n = (cuenta.get(prefijo) || 0) + 1; cuenta.set(prefijo, n);
      return { nombre: nombreFoto(prefijo, titulo, n), datos: f.datos };
    });
  }

  async function vistaActa(id) {
    const [v] = await db.all('SELECT v.*, o.nombre AS obra FROM visita v JOIN obra o ON o.id = v.obra_id WHERE v.id = ?', [id]);
    const d = await datosActa(id);
    const fotos = await fotosActa(id);
    const [emitida] = await db.all('SELECT revision, emitida_en FROM acta_preparada WHERE visita_id = ? AND emitida_en IS NOT NULL ORDER BY revision DESC', [id]);
    const copiar = (texto) => `<button class="copiar" data-texto="${esc(texto)}">Copiar</button>`;
    principal().innerHTML = `
      <p><a href="#obra-${v.obra_id}">← ${esc(v.obra)}</a> · <a href="#visita-${id}">Visita</a></p>
      <h2>Acta · ${esc(v.fecha)} ${esc(v.hora)}</h2>
      ${emitida ? `<p class="ok">Emitida el ${esc(emitida.emitida_en.slice(0, 16))} (revisión ${emitida.revision}).</p>` : ''}
      <p class="nota">Cada botón copia el texto de esa casilla para pegarlo en la aplicación de la empresa.</p>
      <h3>1. Planificación y actividades</h3>
      <table class="tabla acta"><thead><tr><th>Actividad</th><th>Empresa</th><th>Medidas PRL</th></tr></thead><tbody>
      ${d.actividades.map(a => `<tr><td>${esc(a.titulo)}<br>${copiar(a.titulo)}</td><td>${esc(a.empresa)}<br>${copiar(a.empresa)}</td>
        <td>${a.medidas.map(m => `<div class="medida-acta">${esc(m)}</div>`).join('')}${copiar(a.medidas.join('\n'))}</td></tr>`).join('') || '<tr><td colspan="3" class="nota">Sin actividades.</td></tr>'}
      </tbody></table>
      <h3>2. Gestión documental</h3>
      <table class="tabla acta"><tbody>${d.documentales.map(c => `<tr><td>${esc(c.texto_final)}</td><td>${copiar(c.texto_final)}</td></tr>`).join('') || '<tr><td class="nota">Sin comprobaciones.</td></tr>'}</tbody></table>
      <h3>3. Recomendaciones de ATSS</h3>
      <table class="tabla acta"><thead><tr><th>Empresa</th><th>Recomendación</th></tr></thead><tbody>
      ${d.recomendaciones.map(r => `<tr><td>${esc(r.empresa)}<br>${copiar(r.empresa)}</td><td>${esc(r.texto)}<br>${copiar(r.texto)}</td></tr>`).join('') || '<tr><td colspan="2" class="nota">Sin recomendaciones.</td></tr>'}
      </tbody></table>
      <h3>Fotografías (${fotos.length})</h3>
      <p class="nota">${esc(fotos.map(f => f.nombre).join(' · ') || 'Sin fotos.')}</p>
      ${fotos.length ? '<p><button id="descargar-fotos">Descargar fotos</button></p>' : ''}
      <h3>Emitir</h3>
      <p class="nota">Cuando lo hayas pegado en la aplicación de la empresa, márcala como emitida: se guarda el texto tal como quedó y las versiones de normas, catálogo y PSS usadas.</p>
      <p><button id="emitir" class="principal">${emitida ? 'Emitir una revisión' : 'Marcar como emitida'}</button></p>`;

    principal().querySelectorAll('.copiar').forEach(b => b.onclick = async () => {
      await navigator.clipboard.writeText(b.dataset.texto);
      b.textContent = '✓ Copiado'; setTimeout(() => { b.textContent = 'Copiar'; }, 1500);
    });
    $('#descargar-fotos')?.addEventListener('click', async () => {
      if ('showDirectoryPicker' in window) {
        try {
          const carpeta = await window.showDirectoryPicker({ id: 'atss-fotos', mode: 'readwrite' });
          for (const f of fotos) { const w = await (await carpeta.getFileHandle(f.nombre, { create: true })).createWritable(); await w.write(f.datos); await w.close(); }
          return aviso(`${fotos.length} fotos guardadas en «${carpeta.name}».`, 'ok');
        } catch (e) { if (e.name === 'AbortError') return; }
      }
      for (const f of fotos) {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([f.datos], { type: 'image/jpeg' })); a.download = f.nombre; a.click();
        await new Promise(r => setTimeout(r, 300));
      }
    });
    $('#emitir').onclick = async () => {
      const textos = {
        actividades: d.actividades.map(a => `${a.titulo}\t${a.empresa}\t${a.medidas.join('\n')}`).join('\n\n'),
        documental: d.documentales.map(c => c.texto_final).join('\n\n'),
        recomendaciones: d.recomendaciones.map(r => `${r.empresa}\t${r.texto}`).join('\n\n'),
      };
      const versiones = {
        catalogo: (await db.all('SELECT etiqueta FROM catalogo_version ORDER BY id DESC LIMIT 1'))[0]?.etiqueta,
        documentos: await db.all(`SELECT id, titulo, version, huella_sha256 FROM documento_obra WHERE obra_id = ? AND vigente_desde <= ? AND (vigente_hasta IS NULL OR vigente_hasta > ?)`, [v.obra_id, v.fecha, v.fecha]),
        bloques: await db.all(`SELECT DISTINCT b.id, n.cita_corta AS norma, b.codigo, b.vigente_desde FROM medida_visita mv JOIN actividad_observada a ON a.id = mv.actividad_observada_id
          JOIN fuente_medida f ON f.medida_id = mv.medida_id JOIN bloque_norma b ON b.id = f.bloque_norma_id JOIN norma n ON n.id = b.norma_id WHERE a.visita_id = ?`, [id]),
      };
      const contenido = new TextEncoder().encode(JSON.stringify(textos));
      const huella = [...new Uint8Array(await crypto.subtle.digest('SHA-256', contenido))].map(b => b.toString(16).padStart(2, '0')).join('');
      const [{ n }] = await db.all('SELECT coalesce(max(revision), -1) + 1 AS n FROM acta_preparada WHERE visita_id = ?', [id]);
      await db.run(`INSERT INTO acta_preparada (visita_id, revision, texto_actividades, texto_documental, texto_recomendaciones, catalogo_version_id, versiones_usadas, emitida_en, huella_sha256)
        VALUES (?,?,?,?,?,(SELECT max(id) FROM catalogo_version),?,datetime('now'),?)`, [id, n, textos.actividades, textos.documental, textos.recomendaciones, JSON.stringify(versiones), huella]);
      await db.run("UPDATE visita SET estado = 'emitida' WHERE id = ?", [id]);
      aviso(`Acta emitida (revisión ${n}).`, 'ok');
      await vistaActa(id);
    };
  }

  return { seccionObra, conectarSeccionObra, vistaVisita, vistaActa, importarVisita, exportarVisita };
}
