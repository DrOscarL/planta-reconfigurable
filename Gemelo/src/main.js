// Gemelo digital de la planta reconfigurable: une la topología (cámara o editor manual), los cubos
// (MQTT), la simulación de productos virtuales y el modelo de capacidad.

import { DISPOSICION_INICIAL, ESTACIONES, MATRIZ, parametrosPorDefecto } from './estaciones.js';
import { construirGrafo, ordenTopologico } from './grafo.js';
import { crearSimulacion } from './simulacion.js';
import { crearObservador } from './observador.js';
import { predecir } from './modelo.js';
import { crearEscena } from './escena.js';
import { crearEnlace } from './enlace.js';

const $ = (sel) => document.querySelector(sel);
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
const FLECHA = { 0: '↓', 90: '→', 180: '↑', 270: '←' };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const leer = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };

/* ---------- Rol y avisos para otros módulos ---------- */

// La página del maestro (maestro.html) agrega el laboratorio y la cámara sobre este mismo gemelo.
const ROL = document.body.dataset.rol || 'completo';
const oyentes = new Map();
const emitir = (nombre, ...args) => oyentes.get(nombre)?.forEach((f) => f(...args));

/* ---------- Estado ---------- */

let disposicion = leer('gemelo:disposicion', DISPOSICION_INICIAL);
let fuente = 'manual';
let grafo = null;
const params = new Map(ESTACIONES.map((e) => [e.id, parametrosPorDefecto(e.id)]));
const pendientes = new Map(); // id → { cambio, temporizador }
const enLinea = new Map(); // id → bool (presencia MQTT del cubo)
let modo = 'sombra';
let corriendo = false;
let seleccion = null;
let seleccionEditor = null;
let dinamica = leer('gemelo:dinamica', 'planta'); // 'planta' (cubos) o 'simulacion' (respaldo)

const sim = crearSimulacion();
const obs = crearObservador();
const escena = crearEscena($('#escena'), { alSeleccionar: (id) => { seleccion = id; renderEstaciones(); } });

const enlace = crearEnlace({
  conexion(ok) {
    $('#pill-mqtt').textContent = ok ? 'MQTT conectado' : 'MQTT desconectado';
    $('#pill-mqtt').classList.toggle('ok', ok);
    $('#btn-conectar').textContent = ok ? 'Desconectar' : 'Conectar';
    evento(ok ? 'Conectado al broker MQTT' : 'Sin conexión con el broker');
    renderEstaciones();
    emitir('conexion', ok);
  },
  error: (m) => evento(`MQTT: ${m}`),
  otro: (t, texto) => emitir('otro', t, texto),
  topologia(msg) {
    if (!msg || !Array.isArray(msg.estaciones)) return;
    aplicarDisposicion(msg.estaciones, msg.fuente === 'camara' ? 'cámara' : msg.fuente ?? 'externa');
    evento(`Nueva disposición recibida desde la ${fuente}`);
    emitir('topologia', disposicion);
  },
  modo(m) {
    if ((m === 'sombra' || m === 'gemelo') && m !== modo) cambiarModo(m, false);
  },
  presencia(id, online) {
    if (!ESTACIONES[id] || enLinea.get(id) === online) return;
    enLinea.set(id, online);
    evento(`Cubo ${ESTACIONES[id].nombre}: ${online ? 'en línea' : 'desconectado'}`);
    renderEstaciones();
    emitir('presencia', id, online);
  },
  info() {},
  vivo(id) {
    if (!ESTACIONES[id] || enLinea.get(id) === true) return;
    enLinea.set(id, true);
    evento(`Cubo ${ESTACIONES[id].nombre}: en línea (envía datos)`);
    renderEstaciones();
    emitir('presencia', id, true);
  },
  control(orden) {
    if (dinamica !== 'planta') return;
    corriendo = orden === 'marcha';
    $('#btn-correr').textContent = corriendo ? 'Pausar' : 'Iniciar';
    emitir('control', orden);
  },
  estadoCubo(id, datos) { if (datos?.e) obs.estado(id, datos.e); emitir('estadoCubo', id, datos); },
  evento(id, ev) { obs.evento(id, ev); emitir('evento', id, ev); },
  params(id, valores) {
    if (!ESTACIONES[id] || !valores) return;
    const vigentes = params.get(id);
    let cambio = false;
    for (const [k, v] of Object.entries(valores)) {
      if (k in vigentes && Number.isFinite(Number(v)) && vigentes[k] !== Number(v)) { vigentes[k] = Number(v); cambio = true; }
    }
    if (cambio) { sim.reiniciarMedicion(); obs.reiniciarMedicion(); }
    emitir('params', id, valores);
    const p = pendientes.get(id);
    if (p) {
      clearTimeout(p.temporizador);
      pendientes.delete(id);
      evento(`${ESTACIONES[id].nombre} confirmó ${describir(p.cambio)}`);
    }
    renderEstaciones();
  },
});

/* ---------- Topología ---------- */

function aplicarDisposicion(nueva, origen) {
  disposicion = nueva.map(({ id, row, col, rotation }) => ({ id, row, col, rotation }));
  fuente = origen;
  if (origen === 'manual') guardar('gemelo:disposicion', disposicion);
  grafo = construirGrafo(disposicion);
  sim.configurar(grafo, params);
  obs.reiniciarMedicion();
  escena.dibujar(grafo);
  escena.limpiarProductos();
  $('#fuente').textContent = fuente;
  renderGrafo();
  renderEstaciones();
  renderEditor();
}

function renderGrafo() {
  const nombre = (id) => ESTACIONES[id].nombre;
  const orden = ordenTopologico(grafo);
  $('#grafo').innerHTML = `
    <div>|V| = ${grafo.nodos.size} · |E| = ${grafo.aristas.length} · estaciones en el flujo: ${grafo.activos.size}</div>
    ${grafo.aristas.map(([a, b]) => `<span class="arista">${nombre(a)} → ${nombre(b)}</span>`).join('')}
    ${orden.length ? `<div>Orden del flujo: ${orden.map(nombre).join(' · ')}</div>` : ''}`;
  $('#problemas').innerHTML = grafo.problemas.map((p) => `<li>${p}</li>`).join('');
}

/* ---------- Estaciones y parámetros ---------- */

function describir(cambio) {
  return Object.entries(cambio).map(([k, v]) => `${k} = ${v}`).join(', ');
}

function renderEstaciones() {
  if (!grafo) return;
  const mqttOk = enlace.conectado();
  const editable = modo === 'gemelo';
  $('#nota-params').textContent = editable ? 'parámetros editables: se envían al cubo' : 'parámetros de solo lectura (modo sombra)';
  const ids = [...grafo.nodos.keys()].sort((a, b) => a - b);
  $('#lista-estaciones').innerHTML = ids.map((id) => {
    const def = ESTACIONES[id];
    const n = grafo.nodos.get(id);
    const online = enLinea.get(id) === true;
    const punto = mqttOk ? `<i class="punto ${online ? 'on' : 'off'}" title="${online ? 'cubo en línea' : 'cubo sin conexión'}"></i>` : '<i class="punto" title="sin MQTT"></i>';
    const pend = pendientes.get(id)?.cambio ?? {};
    const campos = Object.entries(def.params).map(([k, p]) => `
      <label title="${p.texto}">${k}
        <input type="number" data-id="${id}" data-k="${k}" min="${p.min}" max="${p.max}" step="${p.paso}"
          value="${pend[k] ?? params.get(id)[k]}" ${editable ? '' : 'readonly'} class="${k in pend ? 'pendiente' : ''}">${p.unidad}
      </label>`).join('');
    return `
      <div class="estacion ${seleccion === id ? 'sel' : ''}" data-id="${id}">
        <div class="est-cabeza">
          <div class="est-icono" style="background:${hex(def.color)}">${def.icono}</div>
          <div><div class="est-nombre">${def.nombre}</div><div class="est-pos">ID ${id} · F${n.row + 1} C${n.col + 1} · frente ${FLECHA[n.rotation]}</div></div>
          <div class="est-derecha">
            ${punto}
            ${editable && mqttOk && online ? `<button class="mini" data-localizar="${id}">Localizar</button>` : ''}
            <span class="estado STOP" data-estado="${id}">STOP</span>
          </div>
        </div>
        ${campos ? `<div class="params">${campos}${Object.keys(pend).length ? '<span class="pendiente">esperando confirmación del cubo…</span>' : ''}</div>` : ''}
      </div>`;
  }).join('');
}

$('#lista-estaciones').addEventListener('change', (e) => {
  const input = e.target.closest('input[data-k]');
  if (!input || modo !== 'gemelo') return;
  const id = Number(input.dataset.id);
  const k = input.dataset.k;
  const lim = ESTACIONES[id].params[k];
  const valor = Math.min(lim.max, Math.max(lim.min, Number(input.value)));
  if (!Number.isFinite(valor)) return;
  const cambio = { [k]: valor };

  if (enlace.conectado() && enLinea.get(id)) {
    const previo = pendientes.get(id);
    if (previo) clearTimeout(previo.temporizador);
    const temporizador = setTimeout(() => {
      pendientes.delete(id);
      evento(`${ESTACIONES[id].nombre} no confirmó ${describir(cambio)}: el cambio no se aplicó`);
      renderEstaciones();
    }, 4000);
    pendientes.set(id, { cambio: { ...(previo?.cambio ?? {}), ...cambio }, temporizador });
    enlace.configurar(id, cambio);
    evento(`Enviado a ${ESTACIONES[id].nombre}: ${describir(cambio)}`);
  } else {
    params.get(id)[k] = valor;
    sim.reiniciarMedicion();
    evento(`${ESTACIONES[id].nombre}: ${describir(cambio)} aplicado solo en el gemelo (cubo sin conexión)`);
  }
  renderEstaciones();
});

$('#lista-estaciones').addEventListener('click', (e) => {
  const boton = e.target.closest('[data-localizar]');
  if (boton) {
    enlace.localizar(Number(boton.dataset.localizar));
    return;
  }
  const fila = e.target.closest('.estacion');
  if (fila && !e.target.closest('input')) {
    seleccion = Number(fila.dataset.id);
    renderEstaciones();
  }
});

/* ---------- Modo ---------- */

const EXPLICACION = {
  sombra: '<b>Sombra digital.</b> La planta actualiza el gemelo de forma automática: la cámara entrega la disposición y cada cubo, '
    + 'que ejecuta su propio proceso, informa su estado y sus productos (físico → digital). El gemelo observa y compara con el modelo, '
    + 'pero no modifica la planta.',
  gemelo: '<b>Gemelo digital.</b> Flujo automático en ambos sentidos. Además de observar, el gemelo actúa sobre la planta: '
    + 'envía nuevos parámetros a los cubos, que los guardan y confirman antes de aplicarlos, y puede localizar cada cubo.',
};

function cambiarModo(nuevo, publicar = true) {
  modo = nuevo;
  document.querySelectorAll('.modo').forEach((b) => b.classList.toggle('activo', b.dataset.modo === modo));
  $('#explicacion-modo').innerHTML = EXPLICACION[modo];
  if (publicar) enlace.modo(modo);
  evento(`Modo ${modo === 'gemelo' ? 'gemelo digital' : 'sombra digital'}`);
  renderEstaciones();
}
document.querySelectorAll('.modo').forEach((b) => b.addEventListener('click', () => cambiarModo(b.dataset.modo)));

/* ---------- Controles ---------- */

$('#btn-correr').addEventListener('click', () => {
  if (dinamica === 'planta' && !enlace.conectado()) {
    evento('Para operar la planta de cubos, primero conecta el broker MQTT');
    return;
  }
  corriendo = !corriendo;
  $('#btn-correr').textContent = corriendo ? 'Pausar' : 'Iniciar';
  if (dinamica === 'planta') enlace.control(corriendo ? 'marcha' : 'pausa');
  evento(`${dinamica === 'planta' ? 'Planta' : 'Simulación'} ${corriendo ? 'en marcha' : 'en pausa'}`);
});
$('#btn-reiniciar').addEventListener('click', () => {
  if (dinamica === 'planta') { enlace.reiniciar(); obs.reiniciar(); } else sim.reiniciar();
  escena.limpiarProductos();
  evento(dinamica === 'planta' ? 'Planta reiniciada: los cubos descartan sus productos' : 'Simulación reiniciada');
});
$('#btn-conectar').addEventListener('click', () => {
  if (enlace.conectado()) {
    enlace.desconectar();
    guardar('gemelo:autoconectar', false);
    $('#pill-mqtt').textContent = 'MQTT desconectado';
    $('#pill-mqtt').classList.remove('ok');
    $('#btn-conectar').textContent = 'Conectar';
    enLinea.clear();
    renderEstaciones();
    return;
  }
  guardar('gemelo:conexion', opcionesConexion());
  guardar('gemelo:autoconectar', true);
  conectarBroker();
});

function opcionesConexion() {
  // La clave no se guarda en el navegador.
  return { url: $('#url-broker').value.trim(), prefijo: $('#prefijo').value.trim() || 'droscarl/planta', usuario: $('#usuario').value.trim() };
}
function conectarBroker() {
  const o = opcionesConexion();
  enlace.conectar(o.url, {
    prefijo: o.prefijo, usuario: o.usuario, clave: $('#clave').value,
    extra: ROL === 'maestro' ? ['grupos/#', 'laboratorio/#'] : [], etiqueta: ROL === 'maestro' ? 'maestro' : 'gemelo',
  });
  evento(`Conectando a ${o.url} (prefijo ${o.prefijo})…`);
}

/* ---------- Editor manual ---------- */

function renderEditor() {
  const porCelda = new Map(disposicion.map((e) => [`${e.row},${e.col}`, e]));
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
  const colocados = new Set(disposicion.map((e) => e.id));
  $('#paleta').innerHTML = ESTACIONES.filter((e) => e.disponible !== false).map((e) => `<button data-id="${e.id}" class="${seleccionEditor === e.id ? 'sel' : ''} ${colocados.has(e.id) ? 'colocado' : ''}" style="border-left:4px solid ${hex(e.color)}">${e.id} ${e.nombre}</button>`).join('');
}

$('#paleta').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  seleccionEditor = Number(b.dataset.id);
  renderEditor();
});
$('#matriz').addEventListener('click', (e) => {
  const b = e.target.closest('.celda');
  if (!b) return;
  const row = Number(b.dataset.r);
  const col = Number(b.dataset.c);
  const ocupante = disposicion.find((x) => x.row === row && x.col === col);
  if (ocupante) {
    seleccionEditor = ocupante.id;
    renderEditor();
    return;
  }
  if (seleccionEditor === null) return;
  const previo = disposicion.find((x) => x.id === seleccionEditor);
  const nueva = disposicion.filter((x) => x.id !== seleccionEditor);
  nueva.push({ id: seleccionEditor, row, col, rotation: previo?.rotation ?? 90 });
  aplicarDisposicion(nueva, 'manual');
});
$('#btn-girar').addEventListener('click', () => {
  if (seleccionEditor === null) return;
  aplicarDisposicion(disposicion.map((x) => (x.id === seleccionEditor ? { ...x, rotation: (x.rotation + 90) % 360 } : x)), 'manual');
});
$('#btn-quitar').addEventListener('click', () => {
  if (seleccionEditor === null) return;
  aplicarDisposicion(disposicion.filter((x) => x.id !== seleccionEditor), 'manual');
});
$('#btn-inicial').addEventListener('click', () => aplicarDisposicion(DISPOSICION_INICIAL, 'manual'));

/* ---------- Eventos ---------- */

function evento(texto) {
  const li = document.createElement('li');
  li.innerHTML = `<time>${new Date().toLocaleTimeString('es-CL', { hour12: false })}</time>${texto}`;
  $('#eventos').prepend(li);
  while ($('#eventos').children.length > 40) $('#eventos').lastElementChild.remove();
}

/* ---------- Indicadores ---------- */

const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
let ultimoKpi = 0;
let ultimoPublicado = 0;

function actualizarIndicadores(ahora) {
  if (ahora - ultimoKpi < 500) return;
  ultimoKpi = ahora;
  const k = (dinamica === 'planta' ? obs : sim).indicadores();
  $('#k-th-titulo').textContent = dinamica === 'planta' ? 'Throughput de la planta' : 'Throughput simulado';
  const pred = grafo?.valido ? predecir(grafo, params) : null;
  const listo = k.listo;
  const e = pred && listo && pred.th > 0 ? Math.abs(k.th - pred.th) / pred.th : NaN;
  const nombres = pred ? pred.cuello.map((id) => ESTACIONES[id].nombre).join(' + ') : '';

  $('#k-th').textContent = listo ? fmt(k.th * 60) : k.calentando > 0 ? `régimen en ${fmt(k.calentando, 0)} s` : 'midiendo…';
  $('#k-th-nota').textContent = listo ? `productos/min · promedio de ${fmt(k.periodo, 0)} s en régimen` : 'productos/min';
  $('#k-thp').textContent = pred ? fmt(pred.th * 60) : '–';
  $('#k-cuello').textContent = pred ? `cuello de botella ${nombres}` : 'configuración no válida';
  $('#k-e').textContent = Number.isFinite(e) ? `${fmt(e * 100)} %` : '–';
  const lw = k.thTotal * k.w;
  // Little necesita un periodo largo frente al tiempo en el sistema para que el sesgo inicial sea pequeño.
  $('#k-little').textContent = k.periodo >= Math.max(120, 6 * k.w) ? `${fmt(k.wipPromedio)} ≈ ${fmt(lw)}` : 'midiendo…';
  $('#k-t').textContent = `${fmt(k.t, 0)} s`;
  $('#k-t-titulo').textContent = dinamica === 'planta' ? 'Tiempo en marcha' : 'Tiempo simulado';
  $('#k-wip').textContent = k.wip;
  $('#k-salidas').textContent = k.salidas;
  $('#k-rechazos').textContent = k.rechazos;

  if (enlace.conectado() && ahora - ultimoPublicado > 1000) {
    ultimoPublicado = ahora;
    enlace.kpi({
      th: +(k.th * 60).toFixed(2), th_pred: pred ? +(pred.th * 60).toFixed(2) : null,
      e_th: Number.isFinite(e) ? +e.toFixed(3) : null, wip: +k.wipPromedio.toFixed(2), w: +k.w.toFixed(2),
      rechazos: k.rechazos, salidas: k.salidas, fuente: dinamica, cuello: pred ? pred.cuello.map((id) => ESTACIONES[id].type).join('+') : null,
    });
  }
}

/* ---------- Estado de cada estación ---------- */

function estadosActuales() {
  const estados = new Map();
  for (const id of grafo.nodos.keys()) {
    if (!grafo.activos.has(id) || !grafo.valido) estados.set(id, 'CONFIG');
    else if (dinamica === 'planta') estados.set(id, enLinea.get(id) ? obs.estadoDe(id) : 'STOP');
    else estados.set(id, corriendo ? sim.estadoDe(id) : 'STOP');
  }
  return estados;
}

/* ---------- Bucle principal ---------- */

const velocidad = $('#velocidad');
let anterior = performance.now();
function cuadro(ahora) {
  const dt = Math.min(0.1, (ahora - anterior) / 1000);
  anterior = ahora;
  if (dinamica === 'planta') obs.paso(dt, corriendo);
  else if (corriendo) sim.paso(dt * Number(velocidad.value));
  const estados = estadosActuales();
  escena.actualizarProductos(dinamica === 'planta' ? obs.productos : sim.productos, dt);
  escena.actualizarEstaciones({
    estados, modoGemelo: true, enLinea: enlace.conectado() ? enLinea : null, activos: grafo.activos, seleccion, dt,
  });
  for (const [id, estado] of estados) {
    const tag = document.querySelector(`[data-estado="${id}"]`);
    if (tag && tag.textContent !== estado) { tag.textContent = estado; tag.className = `estado ${estado}`; }
  }
  actualizarIndicadores(ahora);
  escena.render();
  requestAnimationFrame(cuadro);
}

/* ---------- Fuente de la dinámica ---------- */

function cambiarDinamica(nueva) {
  dinamica = nueva;
  guardar('gemelo:dinamica', dinamica);
  $('#dinamica').value = dinamica;
  velocidad.disabled = dinamica === 'planta'; // la planta corre en tiempo real
  if (dinamica === 'simulacion') corriendo = false;
  $('#btn-correr').textContent = corriendo ? 'Pausar' : 'Iniciar';
  escena.limpiarProductos();
  evento(dinamica === 'planta' ? 'Dinámica: los cubos ejecutan el proceso y el gemelo observa' : 'Dinámica: simulación en el gemelo (respaldo sin cubos)');
}
$('#dinamica').addEventListener('change', (e) => cambiarDinamica(e.target.value));

/* ---------- Inicio ---------- */

// Conexión: parámetros de la URL (?broker=&prefijo=&usuario=) o la última usada en este navegador.
const consulta = new URLSearchParams(location.search);
const previa = leer('gemelo:conexion', {});
$('#url-broker').value = consulta.get('broker') ?? previa.url ?? 'wss://broker.emqx.io:8084/mqtt';
$('#prefijo').value = consulta.get('prefijo') ?? previa.prefijo ?? 'droscarl/planta';
$('#usuario').value = consulta.get('usuario') ?? previa.usuario ?? '';
cambiarModo('sombra', false);
cambiarDinamica(dinamica);
aplicarDisposicion(disposicion, 'manual');
if (leer('gemelo:autoconectar', false) || consulta.has('broker')) conectarBroker();
requestAnimationFrame(cuadro);

// Acceso desde la consola del navegador
window.gemelo = {
  sim, obs, params, enlace, enLinea, rol: ROL,
  get grafo() { return grafo; },
  get disposicion() { return disposicion; },
  get fuente() { return fuente; },
  get modo() { return modo; },
  get corriendo() { return corriendo; },
  get dinamica() { return dinamica; },
  aplicarDisposicion, cambiarModo, cambiarDinamica, evento,
  predecir: () => (grafo?.valido ? predecir(grafo, params) : null),
  on(nombre, f) { if (!oyentes.has(nombre)) oyentes.set(nombre, []); oyentes.get(nombre).push(f); },
};
