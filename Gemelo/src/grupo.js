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
  GRUPOS_POR_DEFECTO, MAX_GRUPOS, DURACION, ESTADOS, describirCambios, nuevoId, fmt, csvResumen, descargar, descargarCorrida,
  escapar, avisar, limpiarParametros, parametrosBase,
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
let vista = BROKER ? 'fisica' : 'virtual';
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
let desfase = 0; // diferencia entre el reloj de este navegador y el del maestro (ms)
let expParams = limpiarParametros(leer('grupo:experimento', null)); // {id: {param: valor}}
const enviados = new Map(); // eid → nombre, a la espera de que el laboratorio confirme
const estadosVistos = new Map(); // eid → último estado conocido (para avisar los cambios)
let primeraCola = true;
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
    renderParametros();
    renderExperimento();
  },
  modo() {},
  control(orden) { fisica.corriendo = orden === 'marcha'; },
  presencia(id, online) { if (ESTACIONES[id]) { fisica.enLinea.set(id, online); renderEstaciones(); } },
  info() {},
  vivo(id) { if (ESTACIONES[id] && fisica.enLinea.get(id) !== true) { fisica.enLinea.set(id, true); renderEstaciones(); } },
  estadoCubo(id, d) { if (d?.e) obs.estado(id, d.e); },
  evento(id, ev) { obs.evento(id, ev); registrarEventoFisico(id, ev); },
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
    if (t === 'celda/tags' && d?.puntos) { ultimasTags = d; enviarTags(); return; }
    if (t === `grupos/${grupo}/orden` && d?.accion) { aplicarOrden(d); return; }
    if (t === 'laboratorio/latencia' && d?.cubos) { mostrarLatenciaPlanta(d); return; }
    if (t.startsWith('grupos/') && t.endsWith('/ping') && d?.n !== undefined && pingPendiente?.n === d.n) { pingPendiente.resolver(performance.now() - pingPendiente.t0); return; }
    if (t === 'laboratorio/cola' && d?.experimentos) {
      if (Number.isFinite(d.t)) desfase = Date.now() - d.t;
      if (d.grupos && d.grupos !== nGrupos) { nGrupos = d.grupos; llenarGrupos();
$('#sel-grupo').addEventListener('change', () => { if (ver.conectado() || pub) conectar(); }); }
      avisarCambios(d.experimentos);
      cola = d;
      renderCola();
      renderResultados();
      return;
    }
    const m = t.match(/^laboratorio\/corrida\/(\w+)$/);
    if (m && d?.eid) { corridas.set(d.eid, d); renderResultados(); }
  },
});

let pub = null; // cliente que solo publica (usuario publicar-grupos)
function conectar() {
  grupo = $('#sel-grupo').value;
  if (!BROKER) { evento('Falta la dirección del broker: abre la página desde el link que entregó el profesor'); return; }
  guardar('grupo:grupo', grupo);
  const clave = $('#clave').value;
  ver.conectar(BROKER, { prefijo: PREFIJO, usuario: USUARIO_VER, clave, extra: ['laboratorio/#', 'celda/#', 'grupos/+/ping', 'grupos/+/orden'], etiqueta: `ver-${grupo || 'sin-grupo'}` });
  pub?.end(true);
  pub = null;
  if (!grupo) {
    // Solo lectura: así llega la lista de grupos del curso; el grupo se elige después.
    avisar('Conectado en modo lectura. Elige tu grupo en la lista de arriba para poder enviar experimentos.', 'alerta', 10000);
    actualizarPill();
    return;
  }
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
  $('#pill-mqtt').textContent = a && b ? `Conectado · ${grupo}` : a ? (grupo ? 'Solo lectura (revisa la clave)' : 'Solo lectura · elige tu grupo') : 'Sin conexión';
  $('#pill-mqtt').classList.toggle('ok', a && b);
  $('#btn-conectar').textContent = a || b ? 'Desconectar' : 'Conectar';
}

$('#btn-conectar').addEventListener('click', () => (ver.conectado() || pub ? desconectar() : conectar()));

// Lista de grupos: el maestro publica cuántos hay; antes de conectar se usa la última conocida.
let nGrupos = Math.min(MAX_GRUPOS, Number(consulta.get('grupos')) || leer('grupo:n', GRUPOS_POR_DEFECTO));
function llenarGrupos() {
  guardar('grupo:n', nGrupos);
  const n = Math.max(nGrupos, Number(String(grupo).slice(1)) || 0);
  $('#sel-grupo').innerHTML = `<option value="">Grupo…</option>${Array.from({ length: n }, (_, i) => `<option>G${i + 1}</option>`).join('')}`;
  $('#sel-grupo').value = grupo;
}
llenarGrupos();

/* ---------- Vistas ---------- */

const EXPLICACION = {
  fisica: '<b>Planta física.</b> Lo que ocurre en los cubos reales, en vivo. Es compartida por todo el curso y solo el '
    + 'laboratorio la opera: para probar algo en ella, diseña un experimento y envíalo a la cola.',
  virtual: '<b>Mi planta virtual.</b> Una simulación que corre en tu navegador, independiente de la de los otros grupos. '
    + 'Cambia la disposición (abajo) y los parámetros (a la derecha), pulsa Iniciar y compara con el modelo. '
    + '',
};

function cambiarVista(nueva) {
  document.querySelectorAll('.vista').forEach((b) => b.classList.toggle('activo', b.dataset.vista === nueva));
  const robot = nueva === 'robot';
  $('#vista-robot').hidden = !robot;
  document.querySelector('main').hidden = robot;
  document.querySelectorAll('.solo-virtual').forEach((el) => { el.hidden = nueva !== 'virtual'; });
  document.querySelectorAll('.solo-fisica').forEach((el) => { el.hidden = nueva !== 'fisica'; });
  if (robot) {
    const marco = $('#marco-robot');
    if (!marco.src) { marco.src = 'robot.html?embebida'; marco.addEventListener('load', enviarTags); }
    return;
  }
  vista = nueva;
  // En la planta virtual, sus parámetros van primero para que el grupo pruebe sin enviar nada al laboratorio.
  const aside = document.querySelector('.columna-panel');
  const panelEst = $('#panel-estaciones');
  if (vista === 'virtual') aside.prepend(panelEst); else $('#ancla-estaciones').after(panelEst);
  $('#titulo-estaciones').firstChild.textContent = vista === 'virtual' ? 'Parámetros de mi planta virtual ' : 'Estaciones ';
  document.querySelectorAll('.solo-virtual').forEach((el) => { el.hidden = vista !== 'virtual'; });
  document.querySelectorAll('.solo-fisica').forEach((el) => { el.hidden = vista !== 'fisica'; });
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
  // Matriz de adyacencia y corte mínimo (estaciones que forman el cuello de botella)
  const ids = [...grafo.nodos.keys()].sort((x, y) => x - y);
  const hay = new Set(grafo.aristas.map(([i, j]) => `${i}-${j}`));
  const pred = grafo.valido ? predecir(grafo, actual().params) : null;
  const corte = new Set(pred?.cuello ?? []);
  $('#grafo').insertAdjacentHTML('beforeend', ids.length ? `
    <table class="tabla matriz-ady"><thead><tr><th></th>${ids.map((j) => `<th>${j}</th>`).join('')}</tr></thead>
    <tbody>${ids.map((i) => `<tr><th class="${corte.has(i) ? 'corte' : ''}" title="${nombre(i)}">${i}</th>${ids.map((j) => `<td class="${hay.has(`${i}-${j}`) ? 'uno' : ''}">${hay.has(`${i}-${j}`) ? 1 : 0}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <div class="sutil">Matriz de adyacencia: a<sub>ij</sub> = 1 si el producto pasa de i a j.${corte.size ? ` Corte mínimo (cuello de botella): ${[...corte].map(nombre).join(' + ')}.` : ''}</div>` : '');
}

function renderEstaciones() {
  const a = actual();
  if (!a.grafo) return;
  const editable = vista === 'virtual';
  $('#nota-params').textContent = editable ? '· editables, corren solo en tu navegador' : 'planta física (solo lectura)';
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
  renderGrafo();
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
  $('#paleta').innerHTML = ESTACIONES.filter((e) => e.disponible !== false).map((e) => `<button data-id="${e.id}" class="${seleccionEditor === e.id ? 'sel' : ''} ${colocados.has(e.id) ? 'colocado' : ''}" style="border-left:4px solid ${hex(e.color)}">${e.id} ${e.nombre}</button>`).join('');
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

$('#btn-correr').addEventListener('click', () => fijarCorriendo(!virtual.corriendo));
$('#btn-reiniciar').addEventListener('click', () => {
  sim.reiniciar();
  virtual.serie = [];
  virtual.ultimaMuestra = -1;
  escena.limpiarProductos();
});

/* ---------- Experimentos ---------- */

function prediccionModelo() {
  const g = fisica.grafo ?? construirGrafo(fisica.disposicion);
  return g.valido ? predecir(g, new Map(Object.entries(expParams).map(([id, p]) => [Number(id), p]))) : null;
}

function renderParametros() {
  const base = parametrosBase();
  // Solo las estaciones que están en la planta física (si aún no llega la disposición, todas).
  const presentes = fisica.grafo?.nodos?.size ? fisica.grafo.nodos : null;
  $('#exp-params').innerHTML = ESTACIONES.filter((e) => Object.keys(e.params).length && (!presentes || presentes.has(e.id))).map((e) => `
    <span class="est">${e.nombre}</span>
    <span>${Object.entries(e.params).map(([k, p]) => `<label title="${p.texto}">${k}
      <input type="number" data-exp-id="${e.id}" data-exp-k="${k}" min="${p.min}" max="${p.max}" step="${p.paso}"
        value="${expParams[e.id][k]}" class="${Math.abs(expParams[e.id][k] - base[e.id][k]) > 1e-9 ? 'cambiado' : ''}"> ${p.unidad}</label>`).join('')}</span>`).join('');
}
$('#exp-params').addEventListener('change', (e) => {
  const input = e.target.closest('input[data-exp-k]');
  if (!input) return;
  const id = Number(input.dataset.expId);
  const k = input.dataset.expK;
  const lim = ESTACIONES[id].params[k];
  const v = Number(input.value);
  if (Number.isFinite(v)) expParams[id][k] = Math.min(lim.max, Math.max(lim.min, v));
  guardar('grupo:experimento', expParams);
  renderParametros();
  renderExperimento();
});
$('#exp-copiar').addEventListener('click', () => {
  expParams = limpiarParametros(Object.fromEntries(virtual.params));
  guardar('grupo:experimento', expParams);
  renderParametros();
  renderExperimento();
  evento('Parámetros copiados desde tu planta virtual');
});
$('#exp-defecto').addEventListener('click', () => {
  expParams = parametrosBase();
  guardar('grupo:experimento', expParams);
  renderParametros();
  renderExperimento();
});

let ultimaSugerida = null;
function renderExperimento() {
  const p = prediccionModelo();
  const th = p ? +(p.th * 60).toFixed(1) : null;
  $('#exp-modelo').textContent = p
    ? `${fmt(th)} productos/min con estos parámetros en la disposición física · cuello de botella ${p.cuello.map((id) => ESTACIONES[id].nombre).join(' + ')}`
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
  const datos = { eid: nuevoId(), nombre, duracion, parametros: expParams, prediccion: Number.isFinite(prediccion) ? prediccion : null };
  if (enviar('experimento', datos)) {
    enviados.set(datos.eid, nombre);
    evento(`Experimento «${escapar(nombre)}» enviado (${escapar(describirCambios(expParams))})`);
    avisar(`Experimento «${escapar(nombre)}» enviado. Esperando que el laboratorio lo reciba…`);
    $('#exp-nombre').value = '';
    setTimeout(() => {
      if (!enviados.has(datos.eid)) return;
      avisar(`El laboratorio no confirmó «${escapar(nombre)}». Revisa la conexión (clave del curso) y que la página del profesor esté abierta.`, 'alerta', 12000);
    }, 10000);
  }
});

// Avisos cuando cambia el estado de un experimento propio, y cuando empieza uno de cualquier grupo.
function avisarCambios(experimentos) {
  for (const x of experimentos) {
    const previo = estadosVistos.get(x.eid);
    estadosVistos.set(x.eid, x.estado);
    const propio = x.grupo === grupo;
    const n = `«${escapar(x.nombre)}»`;
    if (enviados.has(x.eid)) {
      enviados.delete(x.eid);
      avisar(`El laboratorio recibió ${n}. Queda pendiente de aprobación.`, 'ok');
    }
    if (primeraCola || previo === x.estado) continue;
    if (x.estado === 'ejecutando') {
      avisar(propio ? `Tu experimento ${n} está en ejecución en la planta física (${x.duracion} s).`
        : `Comienza ${n} de ${x.grupo}: mira la planta física.`, propio ? 'ok' : 'info');
    } else if (!propio) continue;
    else if (x.estado === 'aprobado') avisar(`${n} fue aprobado y está en la cola.`, 'ok');
    else if (x.estado === 'rechazado') avisar(`${n} fue rechazado por el profesor.`, 'alerta');
    else if (x.estado === 'terminado' && x.resultado) {
      const mia = x.predicciones?.[grupo];
      const e = mia !== undefined && x.resultado.th ? ` · error de tu predicción ${fmt((Math.abs(mia - x.resultado.th) / x.resultado.th) * 100, 0)} %` : '';
      avisar(`${n} terminó: medido ${fmt(x.resultado.th)} prod/min, modelo ${fmt(x.resultado.th_modelo)}${e}. Los datos están en «Resultados e históricos».`, 'ok', 15000);
    } else if (['fallido', 'detenido'].includes(x.estado)) avisar(`${n} se detuvo (${ESTADOS[x.estado].toLowerCase()}).`, 'alerta');
  }
  primeraCola = false;
}

// Barra de tiempo restante de la corrida en curso (se actualiza sin redibujar la cola).
function restante(x) {
  if (!x.inicioMs) return null;
  return Math.max(0, x.duracion - (Date.now() - desfase - x.inicioMs) / 1000);
}
setInterval(() => {
  document.querySelectorAll('[data-progreso]').forEach((el) => {
    const x = (cola.experimentos ?? []).find((y) => y.eid === el.dataset.progreso);
    const r = x ? restante(x) : null;
    if (r === null) return;
    el.querySelector('i').style.width = `${(100 * (1 - r / x.duracion)).toFixed(1)}%`;
    el.nextElementSibling.textContent = `quedan ${fmt(r, 0)} s`;
  });
}, 1000);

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
        ${x.estado === 'ejecutando' ? `<div class="progreso" data-progreso="${x.eid}"><i></i></div><span class="sutil"></span>` : ''}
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
  if (e.target.id === 'btn-resumen') descargar('laboratorio_resumen.csv', csvResumen(cola.experimentos ?? [], nGrupos));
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


/* ---------- Enlace de la planta virtual con el controlador del grupo ---------- */
// Publica en grupos/<grupo>/virtual/estado cada segundo (sirve de latido) y en grupos/<grupo>/virtual/evento
// cada cambio de ocupación de una estación. Recibe órdenes en grupos/<grupo>/orden: {accion: "detener" | "marcha"}.
const enlaceVirtual = { activo: false, ocupacion: new Map(), seq: 0 };
function fijarCorriendo(v) {
  virtual.corriendo = v;
  $('#btn-correr').textContent = v ? 'Pausar' : 'Iniciar';
}
function aplicarOrden(d) {
  if (!enlaceVirtual.activo) return;
  if (d.accion === 'detener' && virtual.corriendo) { fijarCorriendo(false); evento(`Mi controlador detuvo la planta virtual${d.motivo ? ': ' + d.motivo : ''}`); }
  if (d.accion === 'marcha' && !virtual.corriendo) { fijarCorriendo(true); evento('Mi controlador reanudó la planta virtual'); }
}
$('#chk-enlace').addEventListener('change', (e) => {
  enlaceVirtual.activo = e.target.checked;
  if (enlaceVirtual.activo) {
    $('#velocidad').value = '1';
    evento(puedePublicar() ? `Planta virtual enlazada: publica en grupos/${grupo}/virtual` : 'Enlace activado, pero falta conectar con la clave del curso');
  } else evento('Enlace de la planta virtual desactivado');
  $('#velocidad').disabled = enlaceVirtual.activo;
  enlaceVirtual.ocupacion.clear();
});
function publicarEstadoVirtual() {
  if (!enlaceVirtual.activo || !puedePublicar() || !virtual.grafo) return;
  const estaciones = {};
  for (const id of virtual.grafo.activos) {
    estaciones[id] = { e: virtual.corriendo ? sim.estadoDe(id) : 'STOP', ocup: sim.ocupacion(id), cap: sim.capacidadDe(id) };
  }
  const k = sim.indicadores();
  pub.publish(`${PREFIJO}/grupos/${grupo}/virtual/estado`, JSON.stringify({
    t: Date.now(), corriendo: virtual.corriendo, estaciones,
    kpi: { salidas: k.salidas, rechazos: k.rechazos, wip: k.wip, th_por_min: +(k.th * 60).toFixed(2) },
  }), { qos: 0 });
}
function revisarOcupacionVirtual() {
  if (!enlaceVirtual.activo || !puedePublicar() || !virtual.grafo) return;
  for (const id of virtual.grafo.activos) {
    const ocup = sim.ocupacion(id);
    const previa = enlaceVirtual.ocupacion.get(id);
    enlaceVirtual.ocupacion.set(id, ocup);
    if (previa === undefined || previa === ocup) continue;
    const base = { id, ocup, ts: Date.now() };
    if (ocup > previa) pub.publish(`${PREFIJO}/grupos/${grupo}/virtual/evento`, JSON.stringify({ t: 'entra', ...base, seq: ++enlaceVirtual.seq }), { qos: 0 });
    if ((previa === 0) !== (ocup === 0)) {
      pub.publish(`${PREFIJO}/grupos/${grupo}/virtual/evento`, JSON.stringify({ t: 'sensor', v: ocup > 0 ? 1 : 0, ...base, seq: ++enlaceVirtual.seq }), { qos: 0 });
    }
  }
}
setInterval(publicarEstadoVirtual, 1000);
setInterval(revisarOcupacionVirtual, 100);

/* ---------- Inicio ---------- */

virtual.grafo = construirGrafo(virtual.disposicion);
sim.configurar(virtual.grafo, virtual.params);
fisica.grafo = construirGrafo(fisica.disposicion);
cambiarVista(new URLSearchParams(location.search).get('vista') === 'robot' ? 'robot' : vista);
renderParametros();
renderCola();
renderResultados();
if (!BROKER) evento('Modo sin conexión: trabaja tu planta virtual a mano o con tu cámara y las etiquetas impresas');
else evento('Elige tu grupo, escribe la clave del curso y pulsa «Conectar»');
requestAnimationFrame(cuadro);
window.grupoPagina = { fisica, virtual, get cola() { return cola; }, corridas, obs, sim };

// Planta tangible: camara.js entrega aquí la disposición estable de las etiquetas impresas.
window.camaraDestino = (estaciones) => {
  if (vista !== 'virtual') cambiarVista('virtual');
  nuevaDisposicionVirtual(estaciones.map((e) => ({ id: e.id, row: e.row, col: e.col, rotation: e.rotation })));
  evento(`Disposición leída por la cámara: ${estaciones.map((e) => `${e.id}→F${e.row + 1}C${e.col + 1}/${e.rotation}°`).join(' ')}`);
};

// Posiciones de la celda robotizada que publica la cámara del maestro (tópico celda/tags).
let ultimasTags = null;
function enviarTags() {
  const marco = $('#marco-robot');
  if (ultimasTags && marco?.contentWindow) marco.contentWindow.postMessage({ tipo: 'celda-tags', puntos: ultimasTags.puntos }, '*');
}

/* ---------- Sincronización: captura de eventos de la planta física ---------- */
// Entre «Iniciar captura» y «Detener y descargar», cada evento de un cubo se guarda con su hora de origen (ts,
// del reloj NTP del cubo) y la hora en que llegó a este navegador. Con ambas el grupo calcula su latencia.
const registroFisico = [];
const ultimoSeq = new Map();
let totalPerdidos = 0;
let capturando = false;
let T0_REGISTRO = Date.now();
function registrarEventoFisico(id, ev) {
  if (!capturando) return;
  const ahora = Date.now();
  // Firmware 2.3.0 o superior: ts es la hora del cubo (NTP) al ocurrir el evento y seq su número de secuencia.
  const ts = Number(ev?.ts) || null;
  const latencia = ts ? ahora - ts : null;
  const seq = Number.isFinite(Number(ev?.seq)) ? Number(ev.seq) : null;
  let perdidos = 0;
  if (seq !== null) {
    const previo = ultimoSeq.get(id);
    if (previo !== undefined && seq > previo + 1) perdidos = seq - previo - 1;
    if (previo === undefined || seq > previo) ultimoSeq.set(id, seq);
    totalPerdidos += perdidos;
  }
  registroFisico.push({ llegada: ahora, rel: (ahora - T0_REGISTRO) / 1000, id, estacion: ESTACIONES[id]?.nombre ?? '', t: ev?.t ?? '', pid: ev?.pid ?? '', etapa: ev?.etapa ?? '', edad: ev?.edad ?? '', sensor: ev?.t === 'sensor' ? ev.v : '', ts: ts ?? '', seq: seq ?? '', latencia: latencia ?? '' });
  if (registroFisico.length > 50000) registroFisico.splice(0, registroFisico.length - 50000);
  mostrarCuenta();
}
function mostrarCuenta() {
  const n = document.querySelector('#reg-cuenta');
  if (!n) return;
  const lats = registroFisico.map((e) => e.latencia).filter((x) => x !== '');
  const media = lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : null;
  const duracion = registroFisico.length ? ((Date.now() - T0_REGISTRO) / 1000).toFixed(0) : 0;
  n.textContent = (capturando ? `Capturando · ${duracion} s · ` : 'Captura detenida · ')
    + `${registroFisico.length} eventos`
    + (media !== null ? ` · latencia media ${media.toFixed(0)} ms` : '')
    + (lats.length ? ` · perdidos ${totalPerdidos}` : '');
}
function descargarCaptura() {
  const filas = ['llegada_iso,t_rel_s,cubo,estacion,evento,pieza,etapa,edad_ms,sensor,ts_cubo_ms,seq,latencia_ms',
    ...registroFisico.map((e) => [new Date(e.llegada).toISOString(), e.rel.toFixed(3), e.id, `"${e.estacion}"`, e.t, e.pid, e.etapa, e.edad, e.sensor, e.ts, e.seq, e.latencia].join(','))];
  const blob = new Blob([filas.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `captura_${grupo || 'grupo'}_${new Date(T0_REGISTRO).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
document.querySelector('#btn-captura')?.addEventListener('click', () => {
  const b = document.querySelector('#btn-captura');
  if (!capturando) {
    registroFisico.length = 0;
    ultimoSeq.clear();
    totalPerdidos = 0;
    T0_REGISTRO = Date.now();
    capturando = true;
    b.textContent = 'Detener y descargar CSV';
    b.classList.remove('primario');
  } else {
    capturando = false;
    b.textContent = 'Iniciar captura';
    b.classList.add('primario');
    descargarCaptura();
  }
  mostrarCuenta();
});
setInterval(() => { if (capturando) mostrarCuenta(); }, 1000);

function mostrarLatenciaPlanta(m) {
  const caja = document.querySelector('#lat-planta');
  if (!caja) return;
  const filas = Object.entries(m.cubos).map(([id, r]) => r.media === undefined
    ? `<tr><td>${id} · ${ESTACIONES[id]?.nombre ?? ''}</td><td colspan="3">${r.sinParametros ? 'sin parámetros: no se mide' : 'sin respuesta'}</td></tr>`
    : `<tr><td>${id} · ${ESTACIONES[id]?.nombre ?? ''}</td><td>${r.media}</td><td>${r.de}</td><td>${(r.media / 2).toFixed(1)}</td></tr>`).join('');
  caja.innerHTML = `<table class="tabla-lat"><thead><tr><th>Cubo</th><th>RTT [ms]</th><th>Desv. [ms]</th><th>≈ un sentido [ms]</th></tr></thead><tbody>${filas}</tbody></table>`
    + `<p class="sutil">Medido por el maestro a las ${new Date(m.t).toLocaleTimeString('es-CL')}</p>`;
}

// Latencia propia: el grupo publica un mensaje y mide cuánto tarda en recibirlo de vuelta desde el broker.
let pingPendiente = null;
async function medirLatenciaPropia() {
  if (!grupo || !pub?.connected) { document.querySelector('#lat-propia').textContent = 'Conéctate y elige tu grupo primero.'; return; }
  const muestras = [];
  for (let n = 0; n < 10; n++) {
    const rtt = await new Promise((resolver) => {
      const limite = setTimeout(() => { pingPendiente = null; resolver(null); }, 3000);
      pingPendiente = { n, t0: performance.now(), resolver: (x) => { clearTimeout(limite); pingPendiente = null; resolver(x); } };
      pub.publish(`${PREFIJO}/grupos/${grupo}/ping`, JSON.stringify({ n }), { qos: 0 });
    });
    if (rtt !== null) muestras.push(rtt);
    await new Promise((r) => setTimeout(r, 120));
  }
  const media = muestras.reduce((s, x) => s + x, 0) / (muestras.length || 1);
  const de = Math.sqrt(muestras.reduce((s, x) => s + (x - media) ** 2, 0) / Math.max(1, muestras.length - 1));
  document.querySelector('#lat-propia').textContent = muestras.length
    ? `Navegador → broker → navegador: ${media.toFixed(1)} ± ${de.toFixed(1)} ms (${muestras.length} de 10 mediciones) · ≈ un sentido ${(media / 2).toFixed(1)} ms`
    : 'Sin respuesta del broker.';
}
document.querySelector('#btn-lat-propia')?.addEventListener('click', medirLatenciaPropia);
