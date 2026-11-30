// Guarda en la base de datos una norma leída del BOE, con todas sus redacciones.
// `db` ofrece: all(sql, bind) -> filas, run(sql, bind) -> {lastInsertRowid}, en promesas.

import { codigoDesdeTitulo, citaCortaDesdeCodigo, extraerSubapartado, analizarCodigoSubapartado } from './boe.js';

const unir = (parrafos) => parrafos.map(p => p.texto).join('\n');
const fechaVersion = (v) => v.fechaVigencia || v.fechaPublicacion;

export async function comprobarNorma(db, normaId, parsed) {
  const [norma] = await db.all('SELECT numero FROM norma WHERE id = ?', [normaId]);
  if (!norma) throw new Error('Norma no encontrada');
  const titulo = parsed.titulo || '';
  if (titulo && !titulo.includes(norma.numero)) {
    throw new Error(`El documento del BOE ("${titulo.slice(0, 120)}") no corresponde a la norma ${norma.numero}. Revisa el identificador.`);
  }
  if (!parsed.bloques.length) throw new Error('El documento no contiene bloques de texto.');
  return norma;
}

// Re-apunta las fuentes de una redacción anterior a la nueva.
// Si la cita sigue literalmente en el texto nuevo, sigue verificada; si no, la medida pasa a 'revisar'.
async function reapuntarFuentes(db, anteriorId, nuevoId, textoNuevo, informe) {
  const fuentes = await db.all('SELECT id, medida_id, cita_literal, verificada FROM fuente_medida WHERE bloque_norma_id = ?', [anteriorId]);
  for (const f of fuentes) {
    const sigue = f.verificada === 1 && f.cita_literal && textoNuevo.includes(f.cita_literal);
    if (sigue || f.verificada !== 1) {
      // Cita aún válida, o fuente todavía sin verificar: solo cambia a la redacción vigente.
      await db.run('UPDATE fuente_medida SET bloque_norma_id = ? WHERE id = ?', [nuevoId, f.id]);
    } else {
      await db.run('UPDATE fuente_medida SET verificada = 0 WHERE id = ?', [f.id]);
      await db.run('UPDATE fuente_medida SET bloque_norma_id = ? WHERE id = ?', [nuevoId, f.id]);
      await db.run("UPDATE medida SET estado = 'revisar', modificada_en = datetime('now') WHERE id = ? AND estado = 'activa'", [f.medida_id]);
      informe.medidasARevisar.add(f.medida_id);
    }
  }
}

async function guardarVersion(db, normaId, { codigo, citaCorta, titulo, boeBloqueId, desde, hasta, texto, modPor, modCita }, informe) {
  const filas = await db.all('SELECT id, texto, vigente_desde, vigente_hasta, modificada_por, modificada_por_cita FROM bloque_norma WHERE norma_id = ? AND codigo = ? ORDER BY vigente_desde', [normaId, codigo]);
  const misma = filas.find(f => f.vigente_desde === desde && f.texto !== null);
  if (misma) {
    if ((misma.vigente_hasta || null) !== (hasta || null)) {
      await db.run('UPDATE bloque_norma SET vigente_hasta = ? WHERE id = ?', [hasta, misma.id]);
    }
    if ((modPor && misma.modificada_por !== modPor) || (modCita && misma.modificada_por_cita !== modCita)) {
      await db.run('UPDATE bloque_norma SET modificada_por = ?, modificada_por_cita = ? WHERE id = ?', [modPor, modCita, misma.id]);
      informe.origenesCompletados++;
    }
    return misma.id;
  }
  const stub = filas.find(f => f.texto === null && f.vigente_desde === null);
  if (!hasta && stub) {
    await db.run('UPDATE bloque_norma SET texto = ?, vigente_desde = ?, boe_bloque_id = ?, titulo = coalesce(titulo, ?), modificada_por = ?, modificada_por_cita = ? WHERE id = ?',
      [texto, desde, boeBloqueId, titulo, modPor, modCita, stub.id]);
    informe.bloquesNuevos++;
    informe.insertados.add(stub.id);
    return stub.id;
  }
  const { lastInsertRowid } = await db.run(
    'INSERT INTO bloque_norma (norma_id, codigo, cita_corta, titulo, boe_bloque_id, texto, vigente_desde, vigente_hasta, modificada_por, modificada_por_cita) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [normaId, codigo, citaCorta, titulo, boeBloqueId, texto, desde, hasta, modPor, modCita]);
  const nuevoId = Number(lastInsertRowid);
  informe.bloquesNuevos++;
  informe.insertados.add(nuevoId);
  if (!hasta) {
    // Nueva redacción vigente: la anterior deja de estarlo y sus fuentes pasan a la nueva.
    const anterior = filas.filter(f => f.texto !== null && f.vigente_desde < desde).pop();
    if (anterior) {
      if (!anterior.vigente_hasta) await db.run('UPDATE bloque_norma SET vigente_hasta = ? WHERE id = ?', [desde, anterior.id]);
      await reapuntarFuentes(db, anterior.id, nuevoId, texto, informe);
      // Solo es una redacción nueva si la anterior ya estaba guardada antes de esta carga.
      if (!informe.insertados.has(anterior.id)) informe.redaccionesNuevas.push(codigo);
    }
  }
  return nuevoId;
}

export async function cargarNorma(db, normaId, parsed, boeId) {
  await comprobarNorma(db, normaId, parsed);
  const modificadoras = parsed.modificadoras || {};
  // La redacción original (dada por la propia norma) no lleva 'redacción dada por'.
  const origen = (v) => (v.idNorma && v.idNorma !== boeId && v.idNorma !== parsed.identificador)
    ? { modPor: v.idNorma, modCita: modificadoras[v.idNorma] || null } : { modPor: null, modCita: null };
  const informe = { insertados: new Set(), bloquesNuevos: 0, origenesCompletados: 0, redaccionesNuevas: [], subapartados: [], sinLocalizar: [], medidasARevisar: new Set() };
  const textosPorCodigo = new Map(); // codigo -> [{desde, hasta, parrafos}]

  await db.run('BEGIN');
  try {
    for (const b of parsed.bloques) {
      const codigo = codigoDesdeTitulo(b.titulo, b.id);
      const versiones = [...b.versiones].sort((x, y) => (fechaVersion(x) || '').localeCompare(fechaVersion(y) || ''));
      const lista = [];
      for (let i = 0; i < versiones.length; i++) {
        const v = versiones[i];
        const desde = fechaVersion(v);
        const hasta = i < versiones.length - 1 ? fechaVersion(versiones[i + 1]) : null;
        const texto = unir(v.parrafos);
        if (!texto) continue;
        await guardarVersion(db, normaId, { codigo, citaCorta: citaCortaDesdeCodigo(codigo), titulo: b.titulo, boeBloqueId: b.id, desde, hasta, texto, ...origen(v) }, informe);
        lista.push({ desde, hasta, parrafos: v.parrafos, ...origen(v) });
      }
      textosPorCodigo.set(codigo, lista);
    }

    // Subapartados del catálogo (p. ej. 'anexo IV.C.3'): se extraen del anexo correspondiente.
    const stubs = await db.all("SELECT DISTINCT codigo, cita_corta, titulo FROM bloque_norma WHERE norma_id = ? AND codigo LIKE 'anexo %.%.%'", [normaId]);
    for (const s of stubs) {
      const sub = analizarCodigoSubapartado(s.codigo);
      const versionesAnexo = sub && textosPorCodigo.get(sub.anexo);
      if (!versionesAnexo || !versionesAnexo.length) { informe.sinLocalizar.push(s.codigo); continue; }
      let alguna = false;
      for (const v of versionesAnexo) {
        const texto = extraerSubapartado(v.parrafos, sub.parte, sub.numero, s.titulo);
        if (!texto) continue;
        alguna = true;
        await guardarVersion(db, normaId, { codigo: s.codigo, citaCorta: s.cita_corta, titulo: s.titulo, boeBloqueId: null, desde: v.desde, hasta: v.hasta, texto, modPor: v.modPor, modCita: v.modCita }, informe);
      }
      if (alguna) informe.subapartados.push(s.codigo); else informe.sinLocalizar.push(s.codigo);
    }

    // Artículos o anexos citados en el catálogo que el BOE no ha devuelto.
    const pendientes = await db.all("SELECT codigo FROM bloque_norma WHERE norma_id = ? AND texto IS NULL AND codigo NOT LIKE 'anexo %.%.%' AND codigo <> 'texto completo'", [normaId]);
    for (const p of pendientes) informe.sinLocalizar.push(p.codigo);

    await db.run("UPDATE norma SET boe_id = ?, cargada_en = datetime('now') WHERE id = ?", [boeId, normaId]);
    await db.run('COMMIT');
  } catch (e) {
    await db.run('ROLLBACK');
    throw e;
  }
  informe.medidasARevisar = informe.medidasARevisar.size;
  delete informe.insertados;
  return informe;
}
