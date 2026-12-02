// Dónde está SQLite compilado a WebAssembly.
// Por defecto se carga del CDN jsDelivr y el service worker lo guarda para usarlo sin conexión.
// Si la red de la empresa bloquea el CDN, copia la carpeta 'jswasm' del paquete
// @sqlite.org/sqlite-wasm dentro de 'vendor/sqlite/' y cambia la línea por:
//   export const SQLITE_URL = new URL('../vendor/sqlite/sqlite3.mjs', import.meta.url).href;
export const SQLITE_URL = 'https://cdn.jsdelivr.net/npm/@sqlite.org/sqlite-wasm@3.49.2-build1/sqlite-wasm/jswasm/sqlite3.mjs';

// Versión del esquema. Si cambia, la app aplica las migraciones pendientes.
export const VERSION_ESQUEMA = 3;

// Lectura de PDF (pdf.js) y reconocimiento de texto en páginas escaneadas (Tesseract.js).
// Se descargan solo al cargar el primer documento y el service worker los guarda.
export const PDFJS_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
export const PDFJS_WORKER_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
export const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
