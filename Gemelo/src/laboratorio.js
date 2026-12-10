// Laboratorio en la página del maestro: recibe los experimentos de los grupos, los ejecuta en orden
// sobre la planta física y publica los resultados y los datos de cada corrida.
// Se monta sobre el gemelo de main.js (window.gemelo) y solo se activa con data-rol="maestro".

import { ESTACIONES } from './estaciones.js';
import {
  GRUPOS_POR_DEFECTO, MAX_GRUPOS, grupoValido, listaGrupos, DURACION, ESTADOS, limpiarParametros, describirCambios, fmt,
  csvResumen, descargar, descargarCorrida, escapar, avisar,
} from './laboratorio_comun.js';

const g = window.gemelo;
const $ = (s) => document.querySelector(s);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_PENDIENTES_POR_GRUPO = 3;
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio */ } };

const lab = {
  experimentos: leer('lab:experimentos', []),
  auto: leer('lab:auto', true), // los aprobados se ejecutan solos, en orden
  actual: null, // eid en ejecución
  grupos: leer('lab:grupos', GRUPOS_POR_DEFECTO), // número de grupos del curso
};
const corridas = new Map(); // eid → datos completos (propias o recibidas retenidas)
const vistos = new Map(); // grupo → último saludo (ms)
let registro = null; // corrida que se está grabando
let abortar = false;
let restaurado = lab.experimentos.length > 0;

// Una corrida interrumpida (por ejemplo, si se recargó la página) no puede continuar.
for (const x of lab.experimentos) if (x.estado === 'ejecutando') x.estado = 'detenido';

/* ---------- Mensajes de los grupos ---------- */

g.on('otro', (t, texto) => {
  let datos = null;
  try { datos = JSON.parse(texto); } catch { /* texto plano */ }
  const m = t.match(/^grupos\/(G\d{1,2})\/(hola|experimento|prediccion|retirar)$/);
  if (m && datos && grupoValido(m[1])) return mensajeGrupo(m[1], m[2], datos);
  if (t === 'laboratorio/cola' && !restaurado && datos?.experimentos) {
    restaurado = true;
    lab.experimentos = datos.experimentos.map((x) => ({ ...x, estado: x.estado === 'ejecutando' ? 'detenido' : x.estado }));
    if (datos.grupos) { lab.grupos = datos.grupos; $('#lab-ngrupos').value = lab.grupos; }
    g.evento(`Laboratorio: cola restaurada desde el broker (${lab.experimentos.length} experimentos)`);
    cambio();
  }
  const c = t.match(/^laboratorio\/corrida\/(\w+)$/);
  if (c && datos?.eid) corridas.set(datos.eid, datos);
});

function mensajeGrupo(grupo, tipo, d) {
  vistos.set(grupo, Date.now());
  if (tipo === 'hola') return renderGrupos();
  if (tipo === 'experimento') {
    const eid = String(d.eid ?? '').replace(/\W/g, '').slice(0, 16);
    if (!eid || lab.experimentos.some((x) => x.eid === eid)) return;
    const pendientes = lab.experimentos.filter((x) => x.grupo === grupo && (x.estado === 'pendiente' || x.estado === 'aprobado')).length;
    if (pendientes >= MAX_PENDIENTES_POR_GRUPO) {
      g.evento(`Laboratorio: ${grupo} ya tiene ${pendientes} experimentos en cola; se ignora el nuevo`);
      return;
    }
    const prediccion = Number(d.prediccion);
    lab.experimentos.push({
      eid, grupo,
      nombre: String(d.nombre ?? 'Sin nombre').slice(0, 60),
      duracion: Math.round(Math.min(DURACION.max, Math.max(DURACION.min, Number(d.duracion) || DURACION.def))),
      parametros: limpiarParametros(d.parametros),
      estado: 'pendiente',
      recibido: new Date().toISOString(),
      predicciones: Number.isFinite(prediccion) ? { [grupo]: +prediccion.toFixed(2) } : {},
    });
    g.evento(`Laboratorio: ${grupo} envió el experimento «${escapar(d.nombre)}»`);
    avisar(`${grupo} envió «${escapar(d.nombre)}». Apruébalo en «Laboratorio».`);
    return cambio();
  }
  const x = lab.experimentos.find((e) => e.eid === String(d.eid));
  if (!x) return;
  if (tipo === 'prediccion') {
    const th = Number(d.th);
    if (!Number.isFinite(th) || th < 0 || th > 1000) return;
    if (!['pendiente', 'aprobado'].includes(x.estado)) return; // se predice antes de que empiece
    x.predicciones = { ...(x.predicciones ?? {}), [grupo]: +th.toFixed(2) };
    return cambio();
  }
  if (tipo === 'retirar' && x.grupo === grupo && ['pendiente', 'aprobado'].includes(x.estado)) {
    x.estado = 'retirado';
    cambio();
  }
}

/* ---------- Publicación del estado ---------- */

let publicarPendiente = null;
function cambio() {
  guardar('lab:experimentos', lab.experimentos);
  render();
  clearTimeout(publicarPendiente);
  publicarPendiente = setTimeout(publicarCola, 300);
}
function publicarCola() {
  if (!g.enlace.conectado()) return;
  g.enlace.publicar('laboratorio/cola', { t: Date.now(), auto: lab.auto, actual: lab.actual, grupos: lab.grupos, experimentos: lab.experimentos }, true);
}
g.on('conexion', (ok) => { if (ok) setTimeout(publicarCola, 1500); });

/* ---------- Ejecución de una corrida ---------- */

// Solo cuentan los cubos que forman parte del flujo en la disposición actual de la cámara.
const enUso = () => (g.grafo?.valido ? [...g.grafo.activos].sort((a, b) => a - b) : []);

function faltantes() {
  const problemas = [];
  if (!g.enlace.conectado()) problemas.push('sin conexión al broker');
  if (!g.grafo?.valido) problemas.push('la disposición no forma un flujo válido de Alimentación a Salida');
  const sin = enUso().filter((id) => !g.enLinea.get(id));
  if (sin.length) problemas.push(`cubos sin conexión: ${sin.join(', ')}`);
  return problemas;
}

async function aplicarParametros(parametros) {
  const ids = enUso().filter((id) => Object.keys(ESTACIONES[id].params).length);
  const enviar = () => ids.forEach((id) => g.enlace.configurar(id, parametros[id]));
  const coincide = () => ids.every((id) => Object.entries(parametros[id] ?? {})
    .every(([k, v]) => Math.abs((g.params.get(id)?.[k] ?? NaN) - v) < 1e-3));
  enviar();
  for (let i = 0; i < 40; i++) { // hasta 8 s esperando la confirmación de los cubos
    if (coincide()) return true;
    await esperar(200);
    if (i === 20) enviar();
  }
  return coincide();
}

let ultimoProblema = '';
async function ejecutar(x) {
  const problemas = faltantes();
  if (problemas.length) {
    const texto = `Laboratorio: no se puede iniciar «${escapar(x.nombre)}»: ${problemas.join('; ')}`;
    if (texto !== ultimoProblema) { g.evento(texto); avisar(texto, 'alerta'); ultimoProblema = texto; }
    return false;
  }
  ultimoProblema = '';
  abortar = false;
  lab.actual = x.eid;
  x.estado = 'ejecutando';
  x.inicio = new Date().toISOString();
  cambio();
  g.evento(`Laboratorio: preparando «${escapar(x.nombre)}» de ${x.grupo}`);

  if (g.dinamica !== 'planta') g.cambiarDinamica('planta');
  if (g.modo !== 'gemelo') g.cambiarModo('gemelo'); // los cubos solo aceptan parámetros en modo gemelo
  g.enlace.control('pausa');
  await esperar(600);
  g.enlace.reiniciar();
  const ok = await aplicarParametros(x.parametros);
  if (!ok) {
    x.estado = 'fallido';
    x.nota = 'Los cubos no confirmaron los parámetros';
    lab.actual = null;
    g.evento(`Laboratorio: «${escapar(x.nombre)}» falló: los cubos no confirmaron los parámetros`);
    cambio();
    return true;
  }
  g.enlace.reiniciar();
  g.obs.reiniciar();
  await esperar(800);

  registro = { t0: performance.now(), eventos: [], estados: [], serie: [] };
  x.inicioMs = Date.now(); // para la barra de tiempo restante en las páginas de los grupos
  cambio();
  const rel = () => +((performance.now() - registro.t0) / 1000).toFixed(2);
  g.enlace.control('marcha');
  g.evento(`Laboratorio: «${escapar(x.nombre)}» en marcha durante ${x.duracion} s`);

  const fin = performance.now() + x.duracion * 1000;
  while (performance.now() < fin && !abortar) {
    const k = g.obs.indicadores();
    registro.serie.push([rel(), k.salidas, k.rechazos, k.wip]);
    renderActual(x, Math.max(0, (fin - performance.now()) / 1000), k);
    await esperar(2000);
  }
  g.enlace.control('pausa');
  const k = g.obs.indicadores();
  const tFin = rel();
  registro.serie.push([tFin, k.salidas, k.rechazos, k.wip]);
  const pred = g.predecir();
  x.resultado = {
    ...medir(registro.eventos, tFin),
    th_modelo: pred ? +(pred.th * 60).toFixed(2) : null,
    cuello: pred ? pred.cuello.map((id) => ESTACIONES[id].nombre).join(' + ') : null,
  };
  x.estado = abortar ? 'detenido' : 'terminado';
  x.fin = new Date().toISOString();
  lab.actual = null;

  const corrida = {
    eid: x.eid, grupo: x.grupo, nombre: x.nombre, inicio: x.inicio, fin: x.fin, duracion: x.duracion, estado: x.estado,
    parametros: Object.fromEntries([...g.params.entries()].map(([id, p]) => [id, { ...p }])),
    disposicion: g.disposicion, resultado: x.resultado, predicciones: x.predicciones,
    serie: registro.serie, eventos: registro.eventos, estados: registro.estados,
  };
  registro = null;
  corridas.set(x.eid, corrida);
  g.enlace.publicar(`laboratorio/corrida/${x.eid}`, corrida, true);
  g.evento(`Laboratorio: «${escapar(x.nombre)}» ${ESTADOS[x.estado].toLowerCase()} · TH ${fmt(x.resultado.th)} prod/min`);
  cambio();
  return true;
}

// Indicadores calculados solo con los eventos registrados y sus marcas de tiempo, para que no dependan
// de que la pestaña esté visible (el navegador frena las animaciones de las pestañas ocultas).
const CALENTAMIENTO = 30; // s
function medir(eventos, tFin) {
  const desde = Math.min(CALENTAMIENTO, tFin / 3);
  const periodo = tFin - desde;
  const vivos = new Set();
  let area = 0;
  let tPrevio = 0;
  let salidas = 0;
  let rechazos = 0;
  let salidasVentana = 0;
  let sumaW = 0;
  let dejan = 0;
  const avanzar = (t) => {
    const a = Math.max(tPrevio, desde);
    if (t > a) area += vivos.size * (t - a);
    tPrevio = Math.max(tPrevio, t);
  };
  for (const [t, , tipo, pid, , edad] of eventos) {
    avanzar(t);
    if (tipo === 'entra') vivos.add(pid);
    else if (tipo === 'completa' || tipo === 'rechazo') {
      vivos.delete(pid);
      if (tipo === 'completa') salidas++; else rechazos++;
      if (t >= desde) {
        if (tipo === 'completa') salidasVentana++;
        dejan++;
        sumaW += Number(edad) > 0 ? Number(edad) / 1000 : 0;
      }
    }
  }
  avanzar(tFin);
  return {
    th: periodo > 0 && salidasVentana > 0 ? +((salidasVentana / periodo) * 60).toFixed(2) : null,
    wip: periodo > 0 ? +(area / periodo).toFixed(2) : null,
    w: dejan ? +(sumaW / dejan).toFixed(2) : null,
    salidas, rechazos,
    periodo: +periodo.toFixed(1),
  };
}

g.on('evento', (id, ev) => {
  if (registro && ev?.pid) registro.eventos.push([+((performance.now() - registro.t0) / 1000).toFixed(2), id, ev.t, ev.pid, ev.etapa ?? '', ev.edad ?? '']);
});
g.on('estadoCubo', (id, d) => {
  if (registro && d?.e) registro.estados.push([+((performance.now() - registro.t0) / 1000).toFixed(2), id, d.e, d.ocup ?? '']);
});

// Bucle de la cola: con la ejecución automática activa, toma el primer experimento aprobado.
let ocupado = false;
async function revisarCola() {
  if (ocupado) return;
  const siguiente = lab.experimentos.find((x) => x.estado === 'aprobado');
  if (!lab.auto || !siguiente) return;
  ocupado = true;
  try {
    const inicio = await ejecutar(siguiente);
    if (inicio) await esperar(4000); // pausa entre corridas
  } finally { ocupado = false; }
}
setInterval(revisarCola, 2000);
setInterval(() => { if (g.enlace.conectado()) publicarCola(); }, 30000); // por si alguien entra tarde

/* ---------- Interfaz ---------- */

function renderGrupos() {
  const ahora = Date.now();
  const lista = listaGrupos(lab.grupos, lab.experimentos);
  for (const gr of vistos.keys()) if (!lista.includes(gr)) lista.push(gr);
  $('#lab-grupos').innerHTML = lista.map((gr) => {
    const on = ahora - (vistos.get(gr) ?? 0) < 45000;
    return `<span class="chip ${on ? 'on' : ''}" title="${on ? 'conectado' : 'sin señal en los últimos 45 s'}">${gr}</span>`;
  }).join('');
}
setInterval(renderGrupos, 5000);

function renderActual(x, resta, k) {
  $('#lab-actual').innerHTML = x
    ? `<div class="lab-actual">En ejecución: <b>${escapar(x.nombre)}</b> (${x.grupo}) · quedan ${fmt(resta, 0)} s ·
       salidas ${k?.salidas ?? 0} · rechazos ${k?.rechazos ?? 0}</div>`
    : '';
}

function render() {
  if (!lab.actual) $('#lab-actual').innerHTML = '';
  const avisos = lab.experimentos.some((x) => x.estado === 'aprobado') ? faltantes() : [];
  $('#lab-nota').textContent = avisos.length ? `en espera: ${avisos.join('; ')}` : '';
  const orden = ['ejecutando', 'aprobado', 'pendiente'];
  const activos = lab.experimentos.filter((x) => orden.includes(x.estado))
    .sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado));
  $('#lab-cola').innerHTML = activos.length ? activos.map((x) => `
    <div class="exp ${x.estado}">
      <div class="exp-cabeza"><b>${escapar(x.nombre)}</b> <span class="sutil">${x.grupo} · ${x.duracion} s</span>
        <span class="etq ${x.estado}">${ESTADOS[x.estado]}</span></div>
      <div class="sutil">${escapar(describirCambios(x.parametros))}</div>
      <div class="fila-botones">
        ${x.estado === 'pendiente' ? `<button class="mini" data-acc="aprobar" data-eid="${x.eid}">Aprobar</button>
          <button class="mini" data-acc="rechazar" data-eid="${x.eid}">Rechazar</button>` : ''}
        ${x.estado === 'aprobado' ? `<button class="mini" data-acc="ahora" data-eid="${x.eid}">Ejecutar ahora</button>
          <button class="mini" data-acc="pendiente" data-eid="${x.eid}">Volver a pendiente</button>` : ''}
        ${x.estado === 'ejecutando' ? '<button class="mini" data-acc="detener">Detener</button>' : ''}
      </div>
    </div>`).join('') : '<p class="sutil">No hay experimentos en cola.</p>';

  const hechos = lab.experimentos.filter((x) => x.resultado);
  const GRUPOS = listaGrupos(lab.grupos, lab.experimentos);
  $('#lab-pred').innerHTML = hechos.length ? `
    <table class="tabla"><thead><tr><th>Experimento</th><th>Medido</th><th>Modelo</th>${GRUPOS.map((gr) => `<th>${gr}</th>`).join('')}<th></th></tr></thead>
    <tbody>${hechos.slice().reverse().map((x) => `<tr>
      <td title="${escapar(describirCambios(x.parametros))}">${escapar(x.nombre)}<br><span class="sutil">${x.grupo} · ${ESTADOS[x.estado]}</span></td>
      <td><b>${fmt(x.resultado.th)}</b></td><td>${fmt(x.resultado.th_modelo)}</td>
      ${GRUPOS.map((gr) => {
        const p = x.predicciones?.[gr];
        if (p === undefined) return '<td class="sutil">–</td>';
        const e = x.resultado.th ? Math.abs(p - x.resultado.th) / x.resultado.th : NaN;
        return `<td title="error ${fmt(e * 100)} %">${fmt(p)}<br><span class="sutil">${fmt(e * 100, 0)} %</span></td>`;
      }).join('')}
      <td><button class="mini" data-acc="descargar" data-eid="${x.eid}">CSV</button></td></tr>`).join('')}</tbody></table>
    <p class="sutil">Throughput en productos/min, medido después de 30 s de calentamiento. Bajo cada predicción, el error relativo.</p>`
    : '<p class="sutil">Aún no hay corridas terminadas.</p>';
  $('#lab-auto').checked = lab.auto;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-acc]');
  if (!b || !b.closest('#panel-lab, #panel-pred')) return;
  const x = lab.experimentos.find((y) => y.eid === b.dataset.eid);
  const acc = b.dataset.acc;
  if (acc === 'aprobar' && x) x.estado = 'aprobado';
  else if (acc === 'rechazar' && x) x.estado = 'rechazado';
  else if (acc === 'pendiente' && x) x.estado = 'pendiente';
  else if (acc === 'detener') { abortar = true; return; }
  else if (acc === 'ahora' && x) {
    if (ocupado) { g.evento('Laboratorio: espera a que termine la corrida en curso'); return; }
    ocupado = true;
    ejecutar(x).finally(() => { ocupado = false; });
    return;
  } else if (acc === 'descargar' && x) {
    const c = corridas.get(x.eid);
    if (c) descargarCorrida(c); else g.evento('Laboratorio: los datos de esa corrida no están en esta página');
    return;
  }
  cambio();
});

$('#lab-auto').addEventListener('change', (e) => {
  lab.auto = e.target.checked;
  guardar('lab:auto', lab.auto);
  g.evento(`Laboratorio: ejecución automática ${lab.auto ? 'activada' : 'desactivada'}`);
  cambio();
});
$('#lab-descargar').addEventListener('click', () => {
  descargar(`laboratorio_resumen_${new Date().toISOString().slice(0, 10)}.csv`, csvResumen(lab.experimentos, lab.grupos));
  setTimeout(() => descargar(`laboratorio_corridas_${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify([...corridas.values()]), 'application/json'), 400);
});
$('#lab-limpiar').addEventListener('click', () => {
  if (lab.actual) return;
  const antes = lab.experimentos.length;
  lab.experimentos = lab.experimentos.filter((x) => ['pendiente', 'aprobado'].includes(x.estado) || x.resultado);
  g.evento(`Laboratorio: se quitaron ${antes - lab.experimentos.length} experimentos rechazados o retirados`);
  cambio();
});

$('#lab-ngrupos').value = lab.grupos;
$('#lab-ngrupos').addEventListener('change', (e) => {
  lab.grupos = Math.min(MAX_GRUPOS, Math.max(1, Math.round(Number(e.target.value)) || GRUPOS_POR_DEFECTO));
  e.target.value = lab.grupos;
  guardar('lab:grupos', lab.grupos);
  renderGrupos();
  cambio();
});

render();
renderGrupos();
window.laboratorio = { lab, corridas, ejecutar };
