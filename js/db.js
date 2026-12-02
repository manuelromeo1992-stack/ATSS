// Cliente de la base de datos: habla con db.worker.js por mensajes.

import { VERSION_ESQUEMA } from './config.js';

// Cambios de esquema para bases de datos ya creadas. La clave es la versión de destino.
export const MIGRACIONES = {
  2: `ALTER TABLE bloque_norma ADD COLUMN modificada_por TEXT;
      ALTER TABLE bloque_norma ADD COLUMN modificada_por_cita TEXT;`,
  3: `ALTER TABLE visita ADD COLUMN exportada_en TEXT;
      CREATE TABLE foto_contenido (
        foto_id INTEGER PRIMARY KEY REFERENCES foto(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        datos BLOB NOT NULL);`,
};

export class BaseDatos {
  constructor() {
    this.worker = new Worker(new URL('./db.worker.js', import.meta.url), { type: 'module' });
    this.pendientes = new Map();
    this.siguienteId = 1;
    this.worker.onmessage = (ev) => {
      const { id, ok, resultado, error } = ev.data;
      const p = this.pendientes.get(id);
      if (!p) return;
      this.pendientes.delete(id);
      if (ok) p.resolve(resultado);
      else { const e = new Error(error); e.esClave = !!ev.data.clave; p.reject(e); }
    };
  }

  llamar(accion, datos, transfer = []) {
    const id = this.siguienteId++;
    return new Promise((resolve, reject) => {
      this.pendientes.set(id, { resolve, reject });
      this.worker.postMessage({ id, accion, datos }, transfer);
    });
  }

  init() { return this.llamar('init'); }
  crear(password) { return this.llamar('crear', { password }); }
  desbloquear(datos) { return this.llamar('desbloquear', datos); }
  verificar(password) { return this.llamar('verificar', { password }); }
  cambiarPassword(nueva) { return this.llamar('cambiarPassword', { nueva }); }
  bloquear() { return this.llamar('bloquear'); }
  crearDesdeCopia(bytes, password) { return this.llamar('crearDesdeCopia', { bytes, password }, [bytes]); }
  cifrar(bytes) { return this.llamar('cifrar', { bytes }, [bytes.buffer]); }
  descifrar(bytes) { return this.llamar('descifrar', { bytes }, [bytes.buffer]); }
  guardar() { return this.llamar('guardar'); }
  all(sql, bind = []) { return this.llamar('all', { sql, bind }); }
  run(sql, bind = []) { return this.llamar('run', { sql, bind }); }
  script(sql) { return this.llamar('script', { sql }); }
  exportar() { return this.llamar('exportar'); }
  cambios() { return this.llamar('cambios'); }
  importar(bytes, password) { return this.llamar('importar', { bytes, password }, [bytes]); }

  // Crea el esquema y carga el catálogo la primera vez.
  async prepararEsquema() {
    const [{ user_version }] = await this.all('PRAGMA user_version');
    if (user_version === 0) {
      const leer = async (f) => (await fetch(new URL('../sql/' + f, import.meta.url))).text();
      await this.script(await leer('schema.sql'));
      await this.script(await leer('seed_catalogo.sql'));
      await this.run('PRAGMA user_version = ' + VERSION_ESQUEMA);
      return 'creada';
    }
    if (user_version > VERSION_ESQUEMA) throw new Error('La base de datos es de una versión más nueva de la app');
    let migrada = false;
    for (let v = user_version; v < VERSION_ESQUEMA; v++) {
      await this.script(MIGRACIONES[v + 1]);
      await this.run('PRAGMA user_version = ' + (v + 1));
      migrada = true;
    }
    return migrada ? 'actualizada' : 'existente';
  }
}
