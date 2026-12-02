// Prueba de los textos del acta. Uso: node tests/prueba_acta.mjs
import { textoFuentes, textoMedidaActa, nombreFoto } from '../js/acta.js';

const fallos = [];
const esperar = (c, m) => { if (!c) fallos.push(m); };

const f1627 = { cita_corta: 'Anexo IV, Parte C, 2', norma: 'R.D. 1627/1997' };
const f1215 = { cita_corta: 'Anexo II, 4.2', norma: 'R.D. 1215/1997', modificada_por_cita: 'R.D. 2177/2004' };
esperar(textoFuentes([f1627]) === 'Anexo IV, Parte C, 2 R.D. 1627/1997', 'fuente simple');
esperar(textoFuentes([f1215]) === 'Anexo II, 4.2 R.D. 1215/1997, R.D. 2177/2004', 'fuente con norma modificadora');
esperar(textoFuentes([{ criterio_autor: 1 }]) === '', 'el criterio del autor no añade fuente legal');

const t = textoMedidaActa('Balizar y delimitar la vertical de la carga, prohibiendo el paso o permanencia de los trabajadores bajo la misma', [f1627], 'Medidas de señalización PSS');
esperar(t === 'Balizar y delimitar la vertical de la carga, prohibiendo el paso o permanencia de los trabajadores bajo la misma. Anexo IV, Parte C, 2 R.D. 1627/1997. Medidas de señalización PSS.', 'formato del acta: ' + t);
esperar(textoMedidaActa('Medida sin PSS.', [f1627], null) === 'Medida sin PSS. Anexo IV, Parte C, 2 R.D. 1627/1997.', 'sin apartado del PSS');
esperar(nombreFoto('A2', 'Izado con camión grúa / apoyo 228', 1) === 'A2-Izado con camión grúa apoyo 228-1.jpg', 'nombre de foto: ' + nombreFoto('A2', 'Izado con camión grúa / apoyo 228', 1));

console.log(fallos.length ? 'FALLOS:\n- ' + fallos.join('\n- ') : 'Acta: todo correcto');
process.exit(fallos.length ? 1 : 0);
