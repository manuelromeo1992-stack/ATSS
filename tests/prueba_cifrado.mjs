// Prueba del cifrado. Uso: node tests/prueba_cifrado.mjs
import * as c from '../js/cifrado.js';

const fallos = [];
const esperar = (cond, m) => { if (!cond) fallos.push(m); };
const datos = new TextEncoder().encode('SQLite format 3\u0000 contenido de prueba del PSS: apartado 6.3.2');

const { cabecera, dekRaw, clave, codigo } = await c.crearLlavero('andamio-rojo-en-la-torre-228');
esperar(/^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/.test(codigo), 'formato del código de recuperación: ' + codigo);
const cont = await c.cifrarContenedor(clave, cabecera, datos);
esperar(c.esContenedor(cont), 'reconoce el contenedor');
esperar(!new TextDecoder().decode(cont).includes('apartado 6.3.2'), 'el contenido no aparece en claro');
esperar(!new TextDecoder().decode(cont).includes(codigo.replace(/-/g, '')), 'el código no está en el archivo');

// Abrir con la contraseña.
const { cabecera: cab } = c.leerCabecera(cont);
const a = await c.abrirLlavero(cab, { password: 'andamio-rojo-en-la-torre-228' });
esperar(new TextDecoder().decode(await c.descifrarContenedor(a.clave, cont)).includes('apartado 6.3.2'), 'descifra con la contraseña');

// Contraseña incorrecta.
try { await c.abrirLlavero(cab, { password: 'otra-cosa-distinta' }); fallos.push('aceptó una contraseña incorrecta'); }
catch (e) { esperar(e instanceof c.ErrorClave, 'error de clave'); }

// Código de recuperación, aunque se escriba en minúsculas y sin guiones.
const r = await c.abrirLlavero(cab, { codigo: codigo.toLowerCase().replace(/-/g, ' ') });
esperar(new TextDecoder().decode(await c.descifrarContenedor(r.clave, cont)).includes('apartado'), 'descifra con el código de recuperación');

// Cambio de contraseña: la nueva funciona, la vieja no, el código sigue sirviendo.
const nueva = await c.cambiarPassword(cab, r.dekRaw, 'nueva-frase-de-la-subestacion');
const cont2 = await c.cifrarContenedor(r.clave, nueva, datos);
const cab2 = c.leerCabecera(cont2).cabecera;
await c.abrirLlavero(cab2, { password: 'nueva-frase-de-la-subestacion' });
try { await c.abrirLlavero(cab2, { password: 'andamio-rojo-en-la-torre-228' }); fallos.push('la contraseña antigua sigue valiendo'); } catch {}
await c.abrirLlavero(cab2, { codigo });

// Datos manipulados: AES-GCM lo detecta.
const roto = cont.slice(); roto[roto.length - 5] ^= 1;
try { await c.descifrarContenedor(a.clave, roto); fallos.push('aceptó datos manipulados'); } catch {}

esperar(c.validarPassword('1234') !== null && c.validarPassword('una frase larga') === null, 'validación de contraseña');
esperar(dekRaw.length === 32, 'clave de 256 bits');

console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : 'Cifrado: todo correcto');
process.exit(fallos.length ? 1 : 0);
