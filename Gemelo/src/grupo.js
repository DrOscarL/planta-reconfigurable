// Página de los grupos: observa la planta física (solo lectura), trabaja una planta virtual propia,
// diseña experimentos para el laboratorio, predice los de otros grupos y descarga los históricos.
//
// Conexión con dos usuarios de HiveMQ y la misma clave del curso:
//   ver-planta       solo suscripción a {prefijo}/#           → ver la planta y el laboratorio
//   publicar-grupos  solo publicación en {prefijo}/grupos/#   → enviar experimentos y predicciones
// Los nombres se pueden cambiar en el link con ?ver=...&publicar=...
// Así ningún estudiante puede escribir en los tópicos de los cubos.

import { DISPOSICION_INICIAL, ESTACIONES, MATRIZ, parametrosPorDefecto } from './estaciones.js';
import { construirGrafo, ordenTopologico } from './grafo.js';
import { crearSimulacion } from './simulacion.js';
import { crearObservador } from './observador.js';
import { predecir } from './modelo.js';
import { crearEscena } from './escena.js';
import { crearEnlace } from './enlace.js';
import {
  GRUPOS, DURACION, ESTADOS, describirCambios, nuevoId, fmt, csvResumen, descargar, descargarCorrida, escapar,
} from './laboratorio_comun.js';

const $ = (s) => document.querySelector(s);
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
const FLECHA = { 0: '↓', 90: '→', 180: '↑', 270: '←' };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const consulta = new URLSearchParams(location.search);
const PREFIJO = (consulta.get('prefijo') ?? leer('grupo:prefijo', 'droscarl/planta')).replace(/\/+$/, '');
const BROKER = consulta.get('broker') ?? leer('grupo:broker', '');
if (consulta.get('broker')) guardar('grupo:broker', BROKER);
guardar('grupo:prefijo', PREFIJO);
const USUARIO_VER = consulta.get('ver') ?? 'ver-planta';
const USUARIO_PUBLICAR = consulta.get('publicar') ?? 'publicar-grupos';

/* ---------- Estado ---------- */

let grupo = leer('grupo:grupo', '');
let vista = 'fisica';
let seleccion = null;
let seleccionEditor = null;

const fisica = {
  disposicion: DISPOSICION_INICIAL,
  fuente: 'sin datos',
  params: new Map(ESTACIONES.map((e) => [e.id, parametrosPorDefecto(e.id)])),
  enLinea: new Map(),
  corriendo: false,
  grafo: null,
};
const guardados = leer('grupo:virtual', null);
const virtual = {
  disposicion: guardados?.disposicion ?? DISPOSICION_INICIAL,
  params: new Map(ESTACIONES.map((e) => [e.id, { ...parametrosPorDefecto(e.id), ...(guardados?.params?.[e.id] ?? {}) }])),
  corriendo: false,
  grafo: null,
  serie: [],
  ultimaMuestra: -1,
};
let cola = { experimentos: [], actual: null };
const corridas = new Map();

const obs = crearObservador();
const sim = crearSimulacion();
const escena = crearEscena($('#escena'), { alSeleccionar: (id) => { seleccion = id; renderEstaciones(); } });
const actual = () => (vista === 'fisica' ? fisica : virtual);

function guardarVirtual() {
  guardar('grupo:virtual', { disposicion: virtual.disposicion, params: Object.fromEntries(virtual.params) });
}

/* ---------- Conexión ---------- */

const ver = crearEnlace({
  conexion(ok) {
    actualizarPill();
    evento(ok ? 'Conectado: viendo la planta física' : 'Sin conexión de lectura con el broker');
    if (!ok) fisica.enLinea.clear();
    renderEstaciones();
  },
  error: (m) => evento(`Conexión de lectura: ${m}`),
  topologia(msg) {
    if (!msg || !Array.isArray(msg.estaciones)) return;
    fisica.disposicion = msg.estaciones.map(({ id, row, col, rotation }) => ({ id, row, col, rotation }));
    fisica.fuente = msg.fuente === 'camara' ? 'cámara' : msg.fuente ?? 'externa';
    fisica.grafo = construirGrafo(fisica.disposicion);
    obs.reiniciarMedicion();
    evento(`Disposición de la planta física recibida desde la ${fisica.fuente}`);
    if (vista === 'fisica') redibujar();
    renderExperimento();
  },
  modo() {},
  control(orden) { fisica.corriendo = orden === 'marcha'; },
  presencia(id, online) { if (ESTACIONES[id]) { fisica.enLinea.set(id, online); renderEstaciones(); } },
  info() {},
  vivo(id) { if (ESTACIONES[id] && fisica.enLinea.get(id) !== true) { fisica.enLinea.set(id, true); renderEstaciones(); } },
  estadoCubo(id, d) { if (d?.e) obs.estado(id, d.e); },
  evento(id, ev) { obs.evento(id, ev); },
  params(id, valores) {
    if (!ESTACIONES[id] || !valores) return;
    const p = fisica.params.get(id);
    let cambio = false;
    for (const [k, v] of Object.entries(valores)) if (k in p && Number(v) !== p[k]) { p[k] = Number(v); cambio = true; }
    if (cambio) obs.reiniciarMedicion();
    if (vista === 'fisica') renderEstaciones();
  },
  otro(t, texto) {
    let d = null;
    try { d = JSON.parse(texto); } catch { return; }
    if (t === 'laboratorio/cola' && d?.experimentos) { cola = d; renderCola(); renderResultados(); return; }
    const m = t.match(/^laboratorio\/corrida\/(\w+)$/);
    if (m && d?.eid) { corridas.set(d.eid, d); renderResultados(); }
  },
});

let pub = null; // cliente que solo publica (usuario publicar-grupos)
function conectar() {
  grupo = $('#sel-grupo').value;
  if (!grupo) { evento('Elige tu grupo antes de conectar'); return; }
  if (!BROKER) { evento('Falta la dirección del broker: abre la página desde el link que entregó el profesor'); return; }
  guardar('grupo:grupo', grupo);
  const clave = $('#clave').value;
  ver.conectar(BROKER, { prefijo: PREFIJO, usuario: USUARIO_VER, clave, extra: ['laboratorio/#'], etiqueta: `ver-${grupo}` });
  pub?.end(true);
  pub = window.mqtt.connect(BROKER, {
    clientId: `${PREFIJO}-pub-${grupo}-${Math.random().toString(16).slice(2, 8)}`,
    username: USUARIO_PUBLICAR, password: clave, reconnectPeriod: 4000, connectTimeout: 8000, keepalive: 30,
  });
  pub.on('connect', () => { actualizarPill(); hola(); });
  pub.on('close', actualizarPill);
  pub.on('error', (e) => evento(`Conexión de envío: ${e.message}`));
  evento(`Conectando como ${grupo}…`);
}
function desconectar() {
  ver.desconectar();
  pub?.end(true);
  pub = null;
  actualizarPill();
}
const puedePublicar = () => Boolean(pub?.connected);
function enviar(tipo, datos) {
  if (!puedePublicar()) { evento('No hay conexión para enviar: revisa la clave y vuelve a conectar'); return false; }
  pub.publish(`${PREFIJO}/grupos/${grupo}/${tipo}`, JSON.stringify(datos), { qos: 1 });
  return true;
}
function hola() { if (puedePublicar()) enviar('hola', { grupo, t: Date.now() }); }
setInterval(hola, 20000);

function actualizarPill() {
  const a = ver.conectado();
  const b = puedePublicar();
  $('#pill-mqtt').textContent = a && b ? `Conectado · ${grupo}` : a ? 'Solo lectura' : 'Sin conexión';
  $('#pill-mqtt').classList.toggle('ok', a && b);
  $('#btn-conectar').textContent = a || b ? 'Desconectar' : 'Conectar';
}

$('#btn-conectar').addEventListener('click', () => (ver.conectado() || pub ? desconectar() : conectar()));
$('#sel-grupo').value = grupo;

/* ---------- Vistas ---------- */

const EXPLICACION = {
  fisica: '<b>Planta física.</b> Lo que ocurre en los cubos reales, en vivo. Es compartida por todo el curso y solo el '
    + 'laboratorio la opera: para probar algo en ella, diseña un experimento y envíalo a la cola.',
  virtual: '<b>Mi planta virtual.</b> Una simulación que corre en tu navegador, independiente de la de los otros grupos. '
    + 'Cambia la disposición y los parámetros, compara con el modelo y prepara tus experimentos.',
};

function cambiarVista(nueva) {
  vista = nueva;
  document.querySelectorAll('.vista').forEach((b) => b.classList.toggle('activo', b.dataset.vista === vista));
  document.querySelectorAll('.solo-virtual').forEach((el) => { el.hidden = vista !== 'virtual'; });
  $('#explicacion-vista').innerHTML = EXPLICACION[vista];
  $('#titulo-kpi').textContent = vista === 'fisica' ? 'Modelo frente a planta física' : 'Modelo frente a mi planta virtual';
  redibujar();
}
document.querySelectorAll('.vista').forEach((b) => b.addEventListener('click', () => cambiarVista(b.dataset.vista)));

function redibujar() {
  const a = actual();
  if (a === fisica) fisica.grafo = construirGrafo(fisica.disposicion);
  else if (virtual.sucio) {
    virtual.grafo = construirGrafo(virtual.disposicion);
    sim.configurar(virtual.grafo, virtual.params);
    virtual.sucio = false;
  }
  escena.dibujar(a.grafo);
  escena.limpiarProductos();
  renderGrafo();
  renderEstaciones();
  renderEditor();
}

/* ---------- Grafo y estaciones ---------- */

function renderGrafo() {
  const { grafo } = actual();
  const nombre = (id) => ESTACIONES[id].nombre;
  const orden = ordenTopologico(grafo);
  $('#nota-grafo').textContent = vista === 'fisica' ? `· planta física (fuente: ${fisica.fuente})` : '· mi planta virtual';
  $('#grafo').innerHTML = `
    <div>|V| = ${grafo.nodos.size} · |E| = ${grafo.aristas.length} · estaciones en el flujo: ${grafo.activos.size}</div>
    ${grafo.aristas.map(([a, b]) => `<span class="arista">${nombre(a)} → ${nombre(b)}</span>`).join('')}
    ${orden.length ? `<div>Orden del flujo: ${orden.map(nombre).join(' · ')}</div>` : ''}`;
  $('#problemas').innerHTML = grafo.problemas.map((p) => `<li>${p}</li>`).join('');
}

function renderEstaciones() {
  const a = actual();
  if (!a.grafo) return;
  const editable = vista === 'virtual';
  $('#nota-params').textContent = editable ? 'parámetros de mi planta virtual (editables)' : 'planta física (solo lectura)';
  const ids = [...a.grafo.nodos.keys()].sort((x, y) => x - y);
  $('#lista-estaciones').innerHTML = ids.map((id) => {
    const def = ESTACIONES[id];
    const n = a.grafo.nodos.get(id);
    const punto = vista === 'fisica' && ver.conectado()
      ? `<i class="punto ${fisica.enLinea.get(id) ? 'on' : 'off'}" title="${fisica.enLinea.get(id) ? 'cubo en línea' : 'cubo sin conexión'}"></i>` : '';
    const campos = Object.entries(def.params).map(([k, p]) => `
      <label title="${p.texto}">${k}
        <input type="number" data-id="${id}" data-k="${k}" min="${p.min}" max="${p.max}" step="${p.paso}"
          value="${a.params.get(id)[k]}" ${editable ? '' : 'readonly'}>${p.unidad}
      </label>`).join('');
    return `
      <div class="estacion ${seleccion === id ? 'sel' : ''}" data-id="${id}">
        <div class="est-cabeza">
          <div class="est-icono" style="background:${hex(def.color)}">${def.icono}</div>
          <div><div class="est-nombre">${def.nombre}</div><div class="est-pos">ID ${id} · F${n.row + 1} C${n.col + 1} · frente ${FLECHA[n.rotation]}</div></div>
          <div class="est-derecha">${punto}<span class="estado STOP" data-estado="${id}">STOP</span></div>
        </div>
        ${campos ? `<div class="params">${campos}</div>` : ''}
      </div>`;
  }).join('');
}

$('#lista-estaciones').addEventListener('change', (e) => {
  const input = e.target.closest('input[data-k]');
  if (!input || vista !== 'virtual') return;
  const id = Number(input.dataset.id);
  const lim = ESTACIONES[id].params[input.dataset.k];
  const valor = Math.min(lim.max, Math.max(lim.min, Number(input.value)));
  if (!Number.isFinite(valor)) return;
  virtual.params.get(id)[input.dataset.k] = valor;
  sim.reiniciarMedicion();
  guardarVirtual();
  renderEstaciones();
  renderExperimento();
});
$('#lista-estaciones').addEventListener('click', (e) => {
  const fila = e.target.closest('.estacion');
  if (fila && !e.target.closest('input')) { seleccion = Number(fila.dataset.id); renderEstaciones(); }
});

/* ---------- Editor de la planta virtual ---------- */

function renderEditor() {
  const porCelda = new Map(virtual.disposicion.map((e) => [`${e.row},${e.col}`, e]));
  let html = '';
  for (let r = 0; r < MATRIZ.rows; r++) {
    for (let c = 0; c < MATRIZ.cols; c++) {
      const e = porCelda.get(`${r},${c}`);
      html += e
        ? `<button class="celda ${seleccionEditor === e.id ? 'sel' : ''}" data-r="${r}" data-c="${c}" style="background:${hex(ESTACIONES[e.id].color)}" title="${ESTACIONES[e.id].nombre}">${e.id}<span class="giro" style="transform:translate(${e.rotation === 90 ? 13 : e.rotation === 270 ? -13 : 0}px, ${e.rotation === 0 ? 13 : e.rotation === 180 ? -13 : 0}px)">${FLECHA[e.rotation]}</span></button>`
        : `<button class="celda" data-r="${r}" data-c="${c}"></button>`;
    }
  }
  $('#matriz').innerHTML = html;
  const colocados = new Set(virtual.disposicion.map((e) => e.id));
  $('#paleta').innerHTML = ESTACIONES.map((e) => `<button data-id="${e.id}" class="${seleccionEditor === e.id ? 'sel' : ''} ${colocados.has(e.id) ? 'colocado' : ''}" style="border-left:4px solid ${hex(e.color)}">${e.id} ${e.nombre}</button>`).join('');
}
function nuevaDisposicionVirtual(d) {
  virtual.disposicion = d;
  virtual.sucio = true;
  guardarVirtual();
  virtual.serie = [];
  virtual.ultimaMuestra = -1;
  sim.reiniciar();
  if (vista === 'virtual') redibujar();
  else { virtual.grafo = construirGrafo(d); sim.configurar(virtual.grafo, virtual.params); virtual.sucio = false; }
}
$('#paleta').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (b) { seleccionEditor = Number(b.dataset.id); renderEditor(); }
});
$('#matriz').addEventListener('click', (e) => {
  const b = e.target.closest('.celda');
  if (!b) return;
  const row = Number(b.dataset.r);
  const col = Number(b.dataset.c);
  const ocupante = virtual.disposicion.find((x) => x.row === row && x.col === col);
  if (ocupante) { seleccionEditor = ocupante.id; renderEditor(); return; }
  if (seleccionEditor === null) return;
  const previo = virtual.disposicion.find((x) => x.id === seleccionEditor);
  nuevaDisposicionVirtual([...virtual.disposicion.filter((x) => x.id !== seleccionEditor), { id: seleccionEditor, row, col, rotation: previo?.rotation ?? 90 }]);
});
$('#btn-girar').addEventListener('click', () => {
  if (seleccionEditor === null) return;
  nuevaDisposicionVirtual(virtual.disposicion.map((x) => (x.id === seleccionEditor ? { ...x, rotation: (x.rotation + 90) % 360 } : x)));
});
$('#btn-quitar').addEventListener('click', () => {
  if (seleccionEditor !== null) nuevaDisposicionVirtual(virtual.disposicion.filter((x) => x.id !== seleccionEditor));
});
$('#btn-igual-fisica').addEventListener('click', () => nuevaDisposicionVirtual(fisica.disposicion.map((x) => ({ ...x }))));
$('#btn-descargar-virtual').addEventListener('click', () => {
  const filas = [['t_s', 'salidas', 'rechazos', 'wip'], ...virtual.serie].map((f) => f.join(',')).join('\n');
  descargar(`virtual_${grupo || 'grupo'}_${Date.now().toString(36)}.csv`,
    `# parametros: ${describirCambios(Object.fromEntries(virtual.params))}\n${filas}`);
});

/* ---------- Controles de la planta virtual ---------- */

$('#btn-correr').addEventListener('click', () => {
  virtual.corriendo = !virtual.corriendo;
  $('#btn-correr').textContent = virtual.corriendo ? 'Pausar' : 'Iniciar';
});
$('#btn-reiniciar').addEventListener('click', () => {
  sim.reiniciar();
  virtual.serie = [];
  virtual.ultimaMuestra = -1;
  escena.limpiarProductos();
});

/* ---------- Experimentos ---------- */

function prediccionModelo() {
  const g = fisica.grafo ?? construirGrafo(fisica.disposicion);
  return g.valido ? predecir(g, virtual.params) : null;
}
let ultimaSugerida = null;
function renderExperimento() {
  $('#exp-cambios').textContent = describirCambios(Object.fromEntries(virtual.params));
  const p = prediccionModelo();
  const th = p ? +(p.th * 60).toFixed(1) : null;
  $('#exp-modelo').textContent = p
    ? `${fmt(th)} productos/min en la disposición física · cuello de botella ${p.cuello.map((id) => ESTACIONES[id].nombre).join(' + ')}`
    : 'la disposición física no forma un flujo válido';
  const campo = $('#exp-prediccion');
  if (th !== null && (campo.value === '' || Number(campo.value) === ultimaSugerida)) campo.value = th;
  ultimaSugerida = th;
  $('#exp-aviso').innerHTML = !grupo || !puedePublicar() ? '<p class="aviso">Conéctate con tu grupo para enviar experimentos.</p>' : '';
}

$('#exp-enviar').addEventListener('click', () => {
  const nombre = $('#exp-nombre').value.trim();
  if (!nombre) { evento('Ponle un nombre al experimento'); return; }
  const duracion = Math.min(DURACION.max, Math.max(DURACION.min, Number($('#exp-duracion').value) || DURACION.def));
  const prediccion = Number($('#exp-prediccion').value);
  const datos = { eid: nuevoId(), nombre, duracion, parametros: Object.fromEntries(virtual.params), prediccion: Number.isFinite(prediccion) ? prediccion : null };
  if (enviar('experimento', datos)) {
    evento(`Experimento «${escapar(nombre)}» enviado; aparecerá en la cola cuando el profesor lo reciba`);
    $('#exp-nombre').value = '';
  }
});

function renderCola() {
  const orden = ['ejecutando', 'aprobado', 'pendiente'];
  const activos = (cola.experimentos ?? []).filter((x) => orden.includes(x.estado))
    .sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado));
  $('#cola-nota').textContent = cola.auto ? '· ejecución automática activa' : '';
  $('#cola').innerHTML = activos.length ? activos.map((x) => {
    const propio = x.grupo === grupo;
    const mia = x.predicciones?.[grupo];
    const abierto = ['pendiente', 'aprobado'].includes(x.estado);
    return `
      <div class="exp ${x.estado}">
        <div class="exp-cabeza"><b>${escapar(x.nombre)}</b> <span class="sutil">${x.grupo} · ${x.duracion} s</span>
          <span class="etq ${x.estado}">${ESTADOS[x.estado]}</span></div>
        <div class="sutil">${escapar(describirCambios(x.parametros))}</div>
        ${abierto && !propio ? `<div class="fila-botones">
            <input type="number" min="0" step="0.1" placeholder="TH prod/min" data-pred="${x.eid}" value="${mia ?? ''}" style="width:110px">
            <button class="mini" data-enviar-pred="${x.eid}">${mia === undefined ? 'Enviar predicción' : 'Actualizar predicción'}</button></div>` : ''}
        ${abierto && propio ? `<div class="fila-botones"><span class="sutil">Tu predicción: ${fmt(mia)} prod/min</span>
            <button class="mini" data-retirar="${x.eid}">Retirar</button></div>` : ''}
      </div>`;
  }).join('') : '<p class="sutil">No hay experimentos en cola.</p>';
}
$('#cola').addEventListener('click', (e) => {
  const b = e.target.closest('[data-enviar-pred]');
  if (b) {
    const eid = b.dataset.enviarPred;
    const th = Number(document.querySelector(`[data-pred="${eid}"]`).value);
    if (!Number.isFinite(th) || th < 0) { evento('Escribe tu predicción en productos/min'); return; }
    if (enviar('prediccion', { eid, th })) evento('Predicción enviada');
    return;
  }
  const r = e.target.closest('[data-retirar]');
  if (r && enviar('retirar', { eid: r.dataset.retirar })) evento('Solicitud de retiro enviada');
});

function renderResultados() {
  const hechos = (cola.experimentos ?? []).filter((x) => x.resultado).slice().reverse();
  $('#resultados').innerHTML = hechos.length ? `
    <table class="tabla"><thead><tr><th>Experimento</th><th>Medido</th><th>Modelo</th><th>Tu predicción</th><th>Datos</th></tr></thead>
    <tbody>${hechos.map((x) => {
      const mia = x.predicciones?.[grupo];
      const e = mia !== undefined && x.resultado.th ? Math.abs(mia - x.resultado.th) / x.resultado.th : NaN;
      return `<tr>
        <td title="${escapar(describirCambios(x.parametros))}">${escapar(x.nombre)}<br><span class="sutil">${x.grupo} · ${ESTADOS[x.estado]}</span></td>
        <td><b>${fmt(x.resultado.th)}</b></td><td>${fmt(x.resultado.th_modelo)}</td>
        <td>${mia === undefined ? '–' : `${fmt(mia)}<br><span class="sutil">error ${fmt(e * 100, 0)} %</span>`}</td>
        <td>${corridas.has(x.eid) ? `<button class="mini" data-csv="${x.eid}">CSV</button>` : '<span class="sutil">…</span>'}</td></tr>`;
    }).join('')}</tbody></table>
    <p class="sutil">Throughput en productos/min, medido después de 30 s de calentamiento. «CSV» descarga cuatro archivos: eventos de cada producto, serie de tiempo, estados de los cubos y parámetros.</p>
    <button class="mini" id="btn-resumen">Descargar resumen de todas las corridas</button>`
    : '<p class="sutil">Aún no hay corridas terminadas.</p>';
}
$('#resultados').addEventListener('click', (e) => {
  const b = e.target.closest('[data-csv]');
  if (b && corridas.get(b.dataset.csv)) descargarCorrida(corridas.get(b.dataset.csv));
  if (e.target.id === 'btn-resumen') descargar('laboratorio_resumen.csv', csvResumen(cola.experimentos ?? []));
});

/* ---------- Eventos ---------- */

function evento(texto) {
  const li = document.createElement('li');
  li.innerHTML = `<time>${new Date().toLocaleTimeString('es-CL', { hour12: false })}</time>${texto}`;
  $('#eventos').prepend(li);
  while ($('#eventos').children.length > 40) $('#eventos').lastElementChild.remove();
}

/* ---------- Indicadores y bucle ---------- */

let ultimoKpi = 0;
function actualizarIndicadores(ahora) {
  if (ahora - ultimoKpi < 500) return;
  ultimoKpi = ahora;
  const a = actual();
  const k = (vista === 'fisica' ? obs : sim).indicadores();
  const pred = a.grafo?.valido ? predecir(a.grafo, a.params) : null;
  const e = pred && k.listo && pred.th > 0 ? Math.abs(k.th - pred.th) / pred.th : NaN;
  $('#k-th-titulo').textContent = vista === 'fisica' ? 'Throughput de la planta' : 'Throughput simulado';
  $('#k-th').textContent = k.listo ? fmt(k.th * 60) : k.calentando > 0 && k.t > 0 ? `régimen en ${fmt(k.calentando, 0)} s` : 'midiendo…';
  $('#k-th-nota').textContent = k.listo ? `productos/min · promedio de ${fmt(k.periodo, 0)} s en régimen` : 'productos/min';
  $('#k-thp').textContent = pred ? fmt(pred.th * 60) : '–';
  $('#k-cuello').textContent = pred ? `cuello de botella ${pred.cuello.map((id) => ESTACIONES[id].nombre).join(' + ')}` : 'configuración no válida';
  $('#k-e').textContent = Number.isFinite(e) ? `${fmt(e * 100)} %` : '–';
  $('#k-little').textContent = k.periodo >= Math.max(120, 6 * k.w) ? `${fmt(k.wipPromedio)} ≈ ${fmt(k.thTotal * k.w)}` : 'midiendo…';
  $('#k-t').textContent = `${fmt(k.t, 0)} s`;
  $('#k-t-titulo').textContent = vista === 'fisica' ? 'Tiempo en marcha' : 'Tiempo simulado';
  $('#k-wip').textContent = k.wip;
  $('#k-salidas').textContent = k.salidas;
  $('#k-rechazos').textContent = k.rechazos;
  renderExperimento();
}

function estadosActuales() {
  const a = actual();
  const estados = new Map();
  for (const id of a.grafo.nodos.keys()) {
    if (!a.grafo.activos.has(id) || !a.grafo.valido) estados.set(id, 'CONFIG');
    else if (vista === 'fisica') estados.set(id, fisica.enLinea.get(id) ? obs.estadoDe(id) : 'STOP');
    else estados.set(id, virtual.corriendo ? sim.estadoDe(id) : 'STOP');
  }
  return estados;
}

let anterior = performance.now();
function cuadro(ahora) {
  const dt = Math.min(0.1, (ahora - anterior) / 1000);
  anterior = ahora;
  obs.paso(dt, fisica.corriendo); // la planta física se sigue midiendo aunque se mire la virtual
  if (virtual.corriendo && virtual.grafo) {
    sim.paso(dt * Number($('#velocidad').value));
    const t = Math.floor(sim.tiempo);
    if (t > virtual.ultimaMuestra) {
      virtual.ultimaMuestra = t;
      const k = sim.indicadores();
      virtual.serie.push([t, k.salidas, k.rechazos, k.wip]);
    }
  }
  const a = actual();
  if (a.grafo) {
    const estados = estadosActuales();
    escena.actualizarProductos(vista === 'fisica' ? obs.productos : sim.productos, dt);
    escena.actualizarEstaciones({
      estados, modoGemelo: true, enLinea: vista === 'fisica' && ver.conectado() ? fisica.enLinea : null, activos: a.grafo.activos, seleccion, dt,
    });
    for (const [id, estado] of estados) {
      const tag = document.querySelector(`[data-estado="${id}"]`);
      if (tag && tag.textContent !== estado) { tag.textContent = estado; tag.className = `estado ${estado}`; }
    }
    actualizarIndicadores(ahora);
  }
  escena.render();
  requestAnimationFrame(cuadro);
}

/* ---------- Inicio ---------- */

virtual.grafo = construirGrafo(virtual.disposicion);
sim.configurar(virtual.grafo, virtual.params);
fisica.grafo = construirGrafo(fisica.disposicion);
cambiarVista('fisica');
renderCola();
renderResultados();
if (!BROKER) evento('Abre esta página desde el link que entregó el profesor (incluye la dirección del broker)');
else evento('Elige tu grupo, escribe la clave del curso y pulsa «Conectar»');
requestAnimationFrame(cuadro);
window.grupoPagina = { fisica, virtual, cola, corridas, obs, sim, GRUPOS };
