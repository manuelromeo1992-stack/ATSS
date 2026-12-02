// Worker de base de datos.
// La base SQLite vive en memoria mientras la app está desbloqueada. En el disco del navegador
// (OPFS) solo se guarda cifrada con AES-256-GCM: sin la contraseña es ilegible.

import { SQLITE_URL } from './config.js';
import * as cif from './cifrado.js';

const ARCHIVO = 'atss-datos.cifrado';
const NOMBRE_LEGADO = '/atss.sqlite3'; // base sin cifrar de versiones anteriores
const RETRASO_GUARDADO = 1500;

let sqlite3, pool, db = null;
let llave = null;            // { cabecera, dekRaw, clave } mientras está desbloqueada
let pendiente = null, guardando = Promise.resolve();
let opfs = null;

async function carpeta() {
  if (!opfs) opfs = await navigator.storage.getDirectory();
  return opfs;
}

async function leerArchivo() {
  try {
    const fh = await (await carpeta()).getFileHandle(ARCHIVO);
    return new Uint8Array(await (await fh.getFile()).arrayBuffer());
  } catch { return null; }
}

async function escribirArchivo(bytes) {
  const fh = await (await carpeta()).getFileHandle(ARCHIVO + '.tmp', { create: true });
  const w = await fh.createWritable();
  await w.write(bytes);
  await w.close();
  // Sustituye el archivo anterior solo cuando el nuevo está completo.
  await fh.move(ARCHIVO).catch(async () => {
    const dest = await (await carpeta()).getFileHandle(ARCHIVO, { create: true });
    const w2 = await dest.createWritable();
    await w2.write(bytes);
    await w2.close();
    await (await carpeta()).removeEntry(ARCHIVO + '.tmp').catch(() => {});
  });
}

function abrirEnMemoria(bytes) {
  const nueva = new sqlite3.oo1.DB(':memory:', 'c');
  if (bytes && bytes.length) {
    const p = sqlite3.wasm.allocFromTypedArray(bytes);
    const rc = sqlite3.capi.sqlite3_deserialize(nueva.pointer, 'main', p, bytes.byteLength, bytes.byteLength,
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE);
    nueva.checkRc(rc);
  }
  nueva.exec('PRAGMA foreign_keys = ON');
  return nueva;
}

async function guardarAhora() {
  if (!db || !llave) return;
  const bytes = sqlite3.capi.sqlite3_js_db_export(db);
  await escribirArchivo(await cif.cifrarContenedor(llave.clave, llave.cabecera, bytes));
}

function programarGuardado() {
  clearTimeout(pendiente);
  pendiente = setTimeout(() => { guardando = guardando.then(guardarAhora).catch(e => console.error('Guardado', e)); }, RETRASO_GUARDADO);
}

async function guardarYa() {
  clearTimeout(pendiente);
  guardando = guardando.then(guardarAhora);
  await guardando;
}

function exigirDesbloqueo() {
  if (!db) throw new Error('La app está bloqueada');
}

async function legadoExiste() {
  if (!pool) return false;
  try { return pool.getFileNames().includes(NOMBRE_LEGADO); } catch { return false; }
}

const acciones = {
  async init() {
    const mod = await import(SQLITE_URL);
    sqlite3 = await mod.default();
    try { pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'atss-pool' }); } catch { pool = null; }
    let persistente = true;
    try { await carpeta(); } catch { persistente = false; }
    const cifrado = await leerArchivo();
    const estado = cifrado ? 'cifrado' : (await legadoExiste()) ? 'legado' : 'nuevo';
    return { version: sqlite3.version.libVersion, persistente, estado };
  },

  // Primera vez (o paso desde la versión sin cifrar): crea las claves y devuelve el código de recuperación.
  async crear({ password }) {
    const error = cif.validarPassword(password);
    if (error) throw new Error(error);
    let bytes = null;
    if (await legadoExiste()) {
      const viejo = new pool.OpfsSAHPoolDb(NOMBRE_LEGADO);
      bytes = sqlite3.capi.sqlite3_js_db_export(viejo);
      viejo.close();
    }
    db = abrirEnMemoria(bytes);
    llave = await cif.crearLlavero(password);
    await guardarYa();
    // Antes de borrar la copia sin cifrar, comprueba que la cifrada se lee y contiene lo mismo.
    if (bytes && pool) try {
      const guardado = await leerArchivo();
      const prueba = abrirEnMemoria(await cif.descifrarContenedor(llave.clave, guardado));
      const n = (d) => d.selectValue("SELECT (SELECT count(*) FROM bloque_norma) || '-' || (SELECT count(*) FROM medida) || '-' || (SELECT count(*) FROM fuente_medida WHERE verificada = 1)");
      const iguales = n(prueba) === n(db);
      prueba.close();
      if (!iguales) throw new Error('La comprobación de los datos cifrados ha fallado; se conservan los datos sin cifrar. Avísame.');
      await pool.wipeFiles();
    } catch (e) {
      // Deja todo como estaba: la próxima vez se vuelve a ofrecer el cifrado.
      await (await carpeta()).removeEntry(ARCHIVO).catch(() => {});
      db.close(); db = null; llave = null;
      throw e;
    }
    return { codigo: llave.codigo, migrada: !!bytes };
  },

  // Móvil u otro equipo: empieza desde una copia cifrada del portátil, con la misma contraseña y las mismas claves.
  async crearDesdeCopia({ bytes, password }) {
    const datos = new Uint8Array(bytes);
    const { cabecera } = cif.leerCabecera(datos);
    const abierta = await cif.abrirLlavero(cabecera, { password });
    const plano = await cif.descifrarContenedor(abierta.clave, datos);
    const nueva = abrirEnMemoria(plano);
    nueva.selectValue('SELECT count(*) FROM norma'); // comprueba que es una base de ATSS
    if (db) db.close();
    db = nueva;
    llave = { cabecera, ...abierta };
    await guardarYa();
    if (pool && (await legadoExiste())) await pool.wipeFiles();
    return true;
  },

  // Cifra o descifra un archivo de intercambio (visitas) con la clave de los datos.
  async cifrar({ bytes }) { exigirDesbloqueo(); return cif.cifrarContenedor(llave.clave, llave.cabecera, new Uint8Array(bytes)); },
  async descifrar({ bytes }) {
    exigirDesbloqueo();
    try { return await cif.descifrarContenedor(llave.clave, new Uint8Array(bytes)); }
    catch { throw new Error('Este archivo no se ha cifrado con los datos de este equipo. El móvil tiene que haberse preparado con una copia de este portátil.'); }
  },

  async desbloquear({ password, codigo }) {
    const bytes = await leerArchivo();
    if (!bytes) throw new Error('No hay datos cifrados en este navegador');
    const { cabecera } = cif.leerCabecera(bytes);
    const abierta = await cif.abrirLlavero(cabecera, codigo ? { codigo } : { password });
    db = abrirEnMemoria(await cif.descifrarContenedor(abierta.clave, bytes));
    llave = { cabecera, ...abierta };
    return true;
  },

  async cambiarPassword({ nueva }) {
    exigirDesbloqueo();
    const error = cif.validarPassword(nueva);
    if (error) throw new Error(error);
    llave.cabecera = await cif.cambiarPassword(llave.cabecera, llave.dekRaw, nueva);
    await guardarYa();
    return true;
  },

  async verificar({ password }) {
    exigirDesbloqueo();
    await cif.abrirLlavero(llave.cabecera, { password });
    return true;
  },

  async bloquear() {
    if (db) { await guardarYa(); db.close(); }
    db = null;
    if (llave) llave.dekRaw.fill(0);
    llave = null;
    return true;
  },

  all({ sql, bind }) {
    exigirDesbloqueo();
    return db.exec({ sql, bind, rowMode: 'object', returnValue: 'resultRows' });
  },
  run({ sql, bind }) {
    exigirDesbloqueo();
    db.exec({ sql, bind });
    programarGuardado();
    return { changes: db.changes(), lastInsertRowid: Number(db.selectValue('SELECT last_insert_rowid()')) };
  },
  script({ sql }) {
    exigirDesbloqueo();
    db.exec(sql);
    programarGuardado();
    return true;
  },
  cambios() {
    exigirDesbloqueo();
    return Number(db.selectValue('SELECT total_changes()'));
  },
  guardar() { return guardarYa().then(() => true); },

  // Copia de seguridad: siempre cifrada, con la cabecera para abrirla en otro equipo.
  async exportar() {
    exigirDesbloqueo();
    return cif.cifrarContenedor(llave.clave, llave.cabecera, sqlite3.capi.sqlite3_js_db_export(db));
  },

  // Restaura una copia cifrada (pide su contraseña) o una antigua sin cifrar.
  async importar({ bytes, password }) {
    exigirDesbloqueo();
    const datos = new Uint8Array(bytes);
    let plano;
    if (cif.esContenedor(datos)) {
      const { cabecera } = cif.leerCabecera(datos);
      const abierta = await cif.abrirLlavero(cabecera, { password });
      plano = await cif.descifrarContenedor(abierta.clave, datos);
    } else {
      plano = datos;
    }
    const nueva = abrirEnMemoria(plano);
    nueva.selectValue('SELECT count(*) FROM norma'); // comprueba que es una base de ATSS
    db.close();
    db = nueva;
    await guardarYa(); // queda cifrada con la contraseña actual
    return true;
  },
};

self.onmessage = async (ev) => {
  const { id, accion, datos } = ev.data;
  try {
    const resultado = await acciones[accion](datos || {});
    const transfer = resultado instanceof Uint8Array ? [resultado.buffer] : [];
    self.postMessage({ id, ok: true, resultado }, transfer);
  } catch (e) {
    self.postMessage({ id, ok: false, error: e.message || String(e), clave: e instanceof cif.ErrorClave });
  }
};
