// Copia de seguridad automática en una carpeta elegida (por ejemplo, de OneDrive).
// Usa la API de acceso a archivos de Edge/Chrome. La carpeta se recuerda entre sesiones;
// el navegador puede volver a pedir permiso, que se concede con un clic.

const CONSERVAR = 14; // copias diarias que se guardan

function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('atss-ajustes', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function leer(clave) {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction('kv').objectStore('kv').get(clave); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
}
async function escribir(clave, valor) {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(valor, clave); t.oncomplete = res; t.onerror = () => rej(t.error); });
}

export const soportada = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

export async function elegirCarpeta() {
  const carpeta = await window.showDirectoryPicker({ id: 'atss-copias', mode: 'readwrite' });
  await escribir('carpeta-copias', carpeta);
  return carpeta;
}

export async function carpetaGuardada() {
  try { return await leer('carpeta-copias'); } catch { return null; }
}

// 'no-soportado' | 'sin-carpeta' | 'granted' | 'prompt' | 'denied'
export async function estado() {
  if (!soportada()) return 'no-soportado';
  const c = await carpetaGuardada();
  if (!c) return 'sin-carpeta';
  return await c.queryPermission({ mode: 'readwrite' });
}

// Debe llamarse desde un clic del usuario.
export async function pedirPermiso() {
  const c = await carpetaGuardada();
  return c ? await c.requestPermission({ mode: 'readwrite' }) : 'sin-carpeta';
}

export async function guardarCopia(bytes) {
  const c = await carpetaGuardada();
  if (!c || (await c.queryPermission({ mode: 'readwrite' })) !== 'granted') return false;
  const nombre = `atss-copia-${new Date().toISOString().slice(0, 10)}.sqlite3`;
  const fh = await c.getFileHandle(nombre, { create: true });
  const w = await fh.createWritable();
  await w.write(bytes);
  await w.close();
  // Conserva solo las últimas copias diarias.
  const copias = [];
  for await (const [n, h] of c.entries()) if (h.kind === 'file' && /^atss-copia-\d{4}-\d{2}-\d{2}\.sqlite3$/.test(n)) copias.push(n);
  copias.sort();
  for (const n of copias.slice(0, Math.max(0, copias.length - CONSERVAR))) await c.removeEntry(n);
  localStorage.setItem('atss-ultima-copia', new Date().toISOString());
  return nombre;
}
