// Piezas comunes del laboratorio (página del maestro y página de los grupos).
//
// Tópicos, todos bajo el prefijo (por defecto droscarl/planta):
//   grupos/Gk/hola          grupo → maestro   {grupo, t}                          cada 20 s  (k = 1..30)
//   grupos/Gk/experimento   grupo → maestro   {eid, nombre, duracion, parametros, prediccion}
//   grupos/Gk/prediccion    grupo → maestro   {eid, th}                           predicción de otro experimento
//   grupos/Gk/retirar       grupo → maestro   {eid}                               retira uno propio pendiente
//   laboratorio/cola        maestro → todos   estado de la cola (retenido)
//   laboratorio/corrida/E   maestro → todos   datos completos de la corrida E (retenido)
// Los grupos solo pueden publicar bajo grupos/# (permiso del usuario publicar-grupos en HiveMQ).

import { ESTACIONES, parametrosPorDefecto } from './estaciones.js';

export const GRUPOS_POR_DEFECTO = 6;
export const MAX_GRUPOS = 30;
export const grupoValido = (g) => /^G([1-9]|[12]\d|30)$/.test(g);
// G1..Gn más cualquier otro grupo que aparezca en los experimentos.
export function listaGrupos(n, experimentos = []) {
  const set = new Set(Array.from({ length: n }, (_, i) => `G${i + 1}`));
  for (const x of experimentos) {
    if (x.grupo) set.add(x.grupo);
    for (const g of Object.keys(x.predicciones ?? {})) set.add(g);
  }
  return [...set].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}
export const DURACION = { min: 90, max: 600, def: 180 }; // s; los primeros 30 s son calentamiento
export const ESTADOS = {
  pendiente: 'Pendiente', aprobado: 'Aprobado', rechazado: 'Rechazado', ejecutando: 'En ejecución',
  terminado: 'Terminado', detenido: 'Detenido', fallido: 'Fallido', retirado: 'Retirado',
};

export const parametrosBase = () => Object.fromEntries(ESTACIONES.map((e) => [e.id, parametrosPorDefecto(e.id)]));

// Lleva un objeto {id: {param: valor}} a un juego completo y dentro de los límites de cada estación.
export function limpiarParametros(entrada) {
  const base = parametrosBase();
  if (!entrada || typeof entrada !== 'object') return base;
  for (const e of ESTACIONES) {
    const dado = entrada[e.id] ?? entrada[String(e.id)];
    if (!dado || typeof dado !== 'object') continue;
    for (const [k, lim] of Object.entries(e.params)) {
      const v = Number(dado[k]);
      if (Number.isFinite(v)) base[e.id][k] = Math.min(lim.max, Math.max(lim.min, v));
    }
  }
  return base;
}

// Diferencias respecto de los valores por defecto, para mostrar un experimento en una línea.
export function describirCambios(parametros) {
  const base = parametrosBase();
  const partes = [];
  for (const e of ESTACIONES) {
    for (const k of Object.keys(e.params)) {
      const v = parametros?.[e.id]?.[k];
      if (v !== undefined && Math.abs(v - base[e.id][k]) > 1e-9) partes.push(`${e.nombre} ${k} = ${v}`);
    }
  }
  return partes.length ? partes.join(' · ') : 'valores por defecto';
}

export const nuevoId = () => `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`;

export const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');

/* ---------- Archivos CSV ---------- */

// Punto decimal y coma como separador: lo leen sin configuración pandas (Python) y readtable (MATLAB).
const celda = (v) => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const lineas = (filas) => filas.map((f) => f.map(celda).join(',')).join('\n');

export function csvEventos(c) {
  return lineas([['t_s', 'cubo', 'estacion', 'evento', 'pid', 'etapa', 'edad_ms'],
    ...(c.eventos ?? []).map(([t, id, ev, pid, etapa, edad]) => [t, id, ESTACIONES[id]?.nombre ?? '', ev, pid, etapa, edad])]);
}
export function csvSerie(c) {
  return lineas([['t_s', 'salidas', 'rechazos', 'wip'], ...(c.serie ?? [])]);
}
export function csvEstados(c) {
  return lineas([['t_s', 'cubo', 'estacion', 'estado', 'ocupacion'],
    ...(c.estados ?? []).map(([t, id, e, ocup]) => [t, id, ESTACIONES[id]?.nombre ?? '', e, ocup])]);
}
export function csvParametros(c) {
  const filas = [['cubo', 'estacion', 'parametro', 'valor']];
  for (const e of ESTACIONES) for (const k of Object.keys(e.params)) filas.push([e.id, e.nombre, k, c.parametros?.[e.id]?.[k]]);
  return lineas(filas);
}
export function csvResumen(experimentos, n = GRUPOS_POR_DEFECTO) {
  const GRUPOS = listaGrupos(n, experimentos);
  const filas = [['experimento', 'grupo', 'nombre', 'estado', 'inicio', 'duracion_s', 'cambios', 'th_medido_min', 'th_modelo_min',
    'wip_promedio', 'w_s', 'salidas', 'rechazos', 'cuello', ...GRUPOS.map((g) => `prediccion_${g}`)]];
  for (const x of experimentos) {
    const r = x.resultado ?? {};
    filas.push([x.eid, x.grupo, x.nombre, x.estado, x.inicio ?? '', x.duracion, describirCambios(x.parametros), r.th, r.th_modelo,
      r.wip, r.w, r.salidas, r.rechazos, r.cuello, ...GRUPOS.map((g) => x.predicciones?.[g] ?? '')]);
  }
  return lineas(filas);
}

export function descargar(nombre, texto, tipo = 'text/csv') {
  const url = URL.createObjectURL(new Blob([texto], { type: `${tipo};charset=utf-8` }));
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Descarga los cuatro archivos de una corrida física.
export function descargarCorrida(c) {
  const base = `corrida_${c.grupo}_${c.eid}`;
  descargar(`${base}_eventos.csv`, csvEventos(c));
  setTimeout(() => descargar(`${base}_serie.csv`, csvSerie(c)), 300);
  setTimeout(() => descargar(`${base}_estados.csv`, csvEstados(c)), 600);
  setTimeout(() => descargar(`${base}_parametros.csv`, csvParametros(c)), 900);
}

export const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Aviso visible en la esquina de la pantalla. tipo: info | ok | alerta
export function avisar(texto, tipo = 'info', ms = 7000) {
  let caja = document.querySelector('#avisos');
  if (!caja) {
    caja = Object.assign(document.createElement('div'), { id: 'avisos' });
    document.body.append(caja);
  }
  const el = Object.assign(document.createElement('div'), { className: `toast ${tipo}` });
  el.innerHTML = texto;
  el.addEventListener('click', () => el.remove());
  caja.append(el);
  setTimeout(() => el.remove(), ms);
}
