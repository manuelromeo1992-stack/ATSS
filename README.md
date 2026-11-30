# ATSS personal · base de la aplicación (bloque 1)

Aplicación web sin instalación. Se publica en GitHub Pages y se abre en Edge (portátil) o Chrome (móvil).
Los datos se guardan dentro del navegador, en una base SQLite.

## Qué hace esta versión

- Crea la base de datos con el esquema y el catálogo genérico del RD 1627/1997 la primera vez que se abre.
- **Normas**: carga cada norma desde la API de legislación consolidada del BOE con todas sus redacciones.
  Rellena los artículos y apartados que cita el catálogo, incluidos los puntos del Anexo IV.
  Si el navegador no puede conectar con el BOE, permite importar el XML descargado a mano.
  Antes de guardar comprueba que el documento corresponde a la norma (por su número).
- **Texto de las normas**: consulta por bloques, con sus redacciones y búsqueda de texto completo.
- **Catálogo**: para cada medida, eliges la cita literal seleccionando el texto del bloque. La base de datos
  rechaza una cita que no esté tal cual en el texto. Con todas las fuentes verificadas, la medida se puede activar.
- **Copia de seguridad**: descarga y restauración de la base de datos completa.
- Funciona sin conexión una vez abierta por primera vez.

Si una norma cambia de redacción al recargarla, las medidas cuya cita ya no aparece pasan a "revisar"
y las demás siguen activas apuntando a la redacción nueva.

## Publicarla en GitHub Pages (una vez)

1. Crea una cuenta en github.com si no la tienes.
2. Crea un repositorio nuevo (por ejemplo `atss`). Puede ser público: solo contiene el código, nunca datos.
3. Sube el contenido de esta carpeta (botón *Add file → Upload files*), manteniendo las subcarpetas.
4. En *Settings → Pages*, elige *Deploy from a branch*, rama `main`, carpeta `/ (root)`, y guarda.
5. En uno o dos minutos la app estará en `https://TU-USUARIO.github.io/atss/`. Ábrela en Edge.

Para instalarla como aplicación: en Edge, menú … → *Aplicaciones → Instalar este sitio como aplicación*.
En Chrome Android: menú ⋮ → *Añadir a pantalla de inicio*.

## Si la red de la empresa bloquea el CDN de SQLite

La app descarga SQLite de `cdn.jsdelivr.net` la primera vez. Si al abrirla aparece
"No se ha podido iniciar la base de datos":

1. Desde otro equipo, descarga el paquete `@sqlite.org/sqlite-wasm` (versión 3.49.2-build1) y copia
   el contenido de `sqlite-wasm/jswasm/` en la carpeta `vendor/sqlite/` del repositorio.
2. En `js/config.js`, cambia la línea indicada para usar la copia local.

## Primer uso

1. Pantalla **Normas**: pulsa *Cargar del BOE* en el R.D. 1627/1997. Los demás identificadores vienen sugeridos;
   la carga los rechaza si no corresponden a la norma.
2. Si sale el aviso de acceso al BOE: pulsa *abrir en el BOE*, guarda la página con Ctrl+S como XML
   y usa *Importar XML*.
3. Pantalla **Catálogo**: elige la cita de cada medida y actívala.
4. Pantalla **Copia de seguridad**: descarga una copia y guárdala en OneDrive.

## Estructura

```
index.html              entrada de la app
css/app.css
js/app.js               pantallas (modo oficina)
js/db.js, db.worker.js  SQLite en un Worker, guardada en el almacenamiento privado del sitio (OPFS)
js/boe.js               lectura del XML del BOE
js/cargar-norma.js      guardado de normas y redacciones
js/config.js            dirección de SQLite y versión del esquema
sql/                    esquema y catálogo inicial
sw.js, manifest         funcionamiento sin conexión e instalación
tests/                  pruebas (requieren Node; no hacen falta para usar la app)
```
