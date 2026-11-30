// Worker de base de datos: SQLite (WebAssembly) guardado en el almacenamiento privado del sitio (OPFS).
// OPFS con 'opfs-sahpool' funciona en un Worker sin cabeceras especiales, apto para GitHub Pages.

import { SQLITE_URL } from './config.js';

const NOMBRE_DB = '/atss.sqlite3';
let sqlite3, pool, db, persistente = false;

function abrir() {
  db = pool ? new pool.OpfsSAHPoolDb(NOMBRE_DB) : new sqlite3.oo1.DB(':memory:', 'ct');
  db.exec('PRAGMA foreign_keys = ON');
}

const acciones = {
  async init() {
    const mod = await import(SQLITE_URL);
    sqlite3 = await mod.default();
    try {
      pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'atss-pool' });
      persistente = true;
    } catch (e) {
      pool = null;
      persistente = false;
    }
    abrir();
    return { version: sqlite3.version.libVersion, persistente };
  },
  all({ sql, bind }) {
    return db.exec({ sql, bind, rowMode: 'object', returnValue: 'resultRows' });
  },
  run({ sql, bind }) {
    db.exec({ sql, bind });
    return { changes: db.changes(), lastInsertRowid: Number(db.selectValue('SELECT last_insert_rowid()')) };
  },
  script({ sql }) {
    db.exec(sql);
    return true;
  },
  cambios() {
    return Number(db.selectValue('SELECT total_changes()'));
  },
  exportar() {
    return sqlite3.capi.sqlite3_js_db_export(db);
  },
  async importar({ bytes }) {
    if (!pool) throw new Error('Sin almacenamiento persistente no se puede importar una copia');
    db.close();
    await pool.importDb(NOMBRE_DB, new Uint8Array(bytes));
    abrir();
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
    self.postMessage({ id, ok: false, error: e.message || String(e) });
  }
};
