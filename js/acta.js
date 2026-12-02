// Textos del acta en el formato de las actas del técnico, listos para pegar en la aplicación de la empresa.
// Funciones puras, para poder probarlas sin navegador.

// Fuente legal de una medida: 'Anexo IV, Parte C, 2 R.D. 1627/1997' o, con norma modificadora,
// 'Anexo II, 4.2 R.D. 1215/1997, R.D. 2177/2004'.
export function textoFuentes(fuentes) {
  return fuentes.map(f => {
    if (f.criterio_autor) return '';
    const bloque = (f.cita_corta || '').trim();
    const base = `${bloque ? bloque + ' ' : ''}${f.norma}`;
    return f.modificada_por_cita ? `${base}, ${f.modificada_por_cita}` : base;
  }).filter(Boolean).join('. ');
}

const conPunto = (t) => { const s = (t || '').trim(); return !s ? '' : /[.!?]$/.test(s) ? s : s + '.'; };

// 'Balizar y delimitar… Anexo IV, Parte C, 2 R.D. 1627/1997. Medidas de señalización PSS.'
export function textoMedidaActa(texto, fuentes, apartadoPss) {
  return [conPunto(texto), conPunto(textoFuentes(fuentes)), conPunto(apartadoPss)].filter(Boolean).join(' ');
}

// Nombre de archivo para una foto: 'A2-Izado con camión grúa-1.jpg'.
export function nombreFoto(prefijo, titulo, n, extension = 'jpg') {
  const limpio = (titulo || 'foto').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return `${prefijo}-${limpio}-${n}.${extension}`;
}

// Texto de las tres secciones del acta a partir de los datos de la visita.
// datos: { actividades: [{ titulo, empresa, medidas: [texto_final] }], documentales: [texto], recomendaciones: [{ empresa, texto }] }
export function seccionesActa(datos) {
  return {
    actividades: datos.actividades.map(a => `${a.titulo}\t${a.empresa}\t${a.medidas.join('\n')}`).join('\n\n'),
    documental: datos.documentales.join('\n\n'),
    recomendaciones: datos.recomendaciones.map(r => `${r.empresa}\t${r.texto}`).join('\n\n'),
  };
}
