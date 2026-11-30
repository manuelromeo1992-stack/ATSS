// Cifrado de los datos de la app con una contraseña que solo conoce el usuario.
//
// - Los datos se cifran con una clave aleatoria (DEK) AES-256-GCM.
// - La DEK se guarda "envuelta" dos veces: con una clave derivada de la contraseña y con otra
//   derivada del código de recuperación (PBKDF2-SHA-256, 600.000 iteraciones). Con cualquiera
//   de las dos se recupera la DEK; sin ninguna, los datos son ilegibles.
// - Contenedor: 'ATSSC1' | longitud de cabecera (4 bytes) | cabecera JSON | IV (12) | datos cifrados.
//   La cabecera lleva las sales y las DEK envueltas, así que una copia se abre en cualquier equipo
//   con la misma contraseña o el código de recuperación.

const ITERACIONES = 600000;
const MAGIA = new TextEncoder().encode('ATSSC1');
const subtle = globalThis.crypto.subtle;
const aleatorio = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const deB64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export class ErrorClave extends Error {}

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
export function generarCodigoRecuperacion() {
  const bytes = aleatorio(24);
  const letras = [...bytes].map(b => ALFABETO[b % 32]).join('');
  return letras.match(/.{4}/g).join('-');
}
const normalizarCodigo = (c) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function derivar(secreto, sal) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(secreto), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: ITERACIONES, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function envolver(dekRaw, secreto) {
  const sal = aleatorio(16), iv = aleatorio(12);
  const kek = await derivar(secreto, sal);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, kek, dekRaw));
  return { sal: b64(sal), iv: b64(iv), dek: b64(ct) };
}

async function desenvolver(envoltorio, secreto) {
  const kek = await derivar(secreto, deB64(envoltorio.sal));
  try {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: deB64(envoltorio.iv) }, kek, deB64(envoltorio.dek)));
  } catch {
    throw new ErrorClave('Contraseña o código incorrecto');
  }
}

const importarDek = (raw) => subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

// Crea las claves nuevas. Devuelve { cabecera, dekRaw, clave, codigo }.
export async function crearLlavero(password) {
  const dekRaw = aleatorio(32);
  const codigo = generarCodigoRecuperacion();
  const cabecera = { v: 1, password: await envolver(dekRaw, password), recuperacion: await envolver(dekRaw, normalizarCodigo(codigo)) };
  return { cabecera, dekRaw, clave: await importarDek(dekRaw), codigo };
}

// Abre el llavero con { password } o con { codigo }. Devuelve { dekRaw, clave }.
export async function abrirLlavero(cabecera, { password, codigo }) {
  const dekRaw = password !== undefined
    ? await desenvolver(cabecera.password, password)
    : await desenvolver(cabecera.recuperacion, normalizarCodigo(codigo));
  return { dekRaw, clave: await importarDek(dekRaw) };
}

// Sustituye la contraseña manteniendo la misma DEK y el mismo código de recuperación.
export async function cambiarPassword(cabecera, dekRaw, nueva) {
  return { ...cabecera, password: await envolver(dekRaw, nueva) };
}

export async function cifrarContenedor(clave, cabecera, datos) {
  const iv = aleatorio(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, clave, datos));
  const cab = new TextEncoder().encode(JSON.stringify(cabecera));
  const out = new Uint8Array(MAGIA.length + 4 + cab.length + 12 + ct.length);
  let o = 0;
  out.set(MAGIA, o); o += MAGIA.length;
  new DataView(out.buffer).setUint32(o, cab.length); o += 4;
  out.set(cab, o); o += cab.length;
  out.set(iv, o); o += 12;
  out.set(ct, o);
  return out;
}

export function esContenedor(bytes) {
  return bytes.length > MAGIA.length + 4 && MAGIA.every((b, i) => bytes[i] === b);
}

export function leerCabecera(bytes) {
  if (!esContenedor(bytes)) throw new Error('El archivo no es una copia cifrada de ATSS');
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(MAGIA.length);
  const ini = MAGIA.length + 4;
  return { cabecera: JSON.parse(new TextDecoder().decode(bytes.subarray(ini, ini + n))), resto: ini + n };
}

export async function descifrarContenedor(clave, bytes) {
  const { resto } = leerCabecera(bytes);
  try {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(resto, resto + 12) }, clave, bytes.subarray(resto + 12)));
  } catch {
    throw new ErrorClave('No se puede descifrar: la clave no corresponde a estos datos o el archivo está dañado');
  }
}

// Comprobación mínima de la contraseña al crearla.
export function validarPassword(p) {
  if (p.length < 10) return 'Usa al menos 10 caracteres. Una frase de varias palabras es lo más fácil de recordar.';
  return null;
}
