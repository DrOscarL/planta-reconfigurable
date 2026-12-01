import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createSimulation } from './simulation.js';
import { createLayoutEditor } from './layout-editor.js';
import { DEFAULT_LAYOUT, GRID, STATION_ORDER, buildProcess, cellToWorld, normalizeLayout, pointAt } from './topology.js';
import { CELL_STATIONS, armTarget, assignCube, buildCellProcess, cellMessage, cubePose, CELL } from './cell.js';
import { buildCellScene } from './cell-scene.js';

// Catálogo de tipos de estación. `duration` es el tiempo (en segundos) que cada una procesa un cubo.
const CATALOG = {
  FEEDER: { id: 'FEEDER', label: 'Feeder', icon: '▽', color: 0x59a8ff, type: 'Alimentación de cubos', duration: () => 1.0 },
  CONVEYOR: { id: 'CONVEYOR', label: 'Conveyor', icon: '≋', color: 0xf1b94f, type: 'Transporte', duration: () => 0.8 },
  PROCESS: { id: 'PROCESS', label: 'Process', icon: '⚙', color: 0xae83ff, type: 'Proceso principal', duration: (random) => 2.0 + random() * 1.4 },
  QUALITY: { id: 'QUALITY', label: 'Quality', icon: '⌕', color: 0x49d59e, type: 'Control de calidad', duration: () => 1.6, doneMessage: (cube) => `Cubo #${cube.id} aprobó la inspección` },
  OUTPUT: { id: 'OUTPUT', label: 'Output', icon: '⬡', color: 0xf27c8f, type: 'Salida de producto', duration: () => 1.2 },
};

const container = document.querySelector('#scene-container');
const loading = document.querySelector('#scene-loading');
const stationList = document.querySelector('#station-list');
const eventList = document.querySelector('#event-list');
const runButton = document.querySelector('#run-button');
const statusPill = document.querySelector('#line-status');
const statusDetail = document.querySelector('#line-status-detail');
const graphView = document.querySelector('#graph-view');
const graphStats = document.querySelector('#graph-stats');
const counters = {
  active: document.querySelector('#active-count'),
  cubes: document.querySelector('#cube-count'),
  production: document.querySelector('#production-count'),
};
const stationViews = new Map();
const productViews = new Map();
const rollers = [];

let scene, camera, renderer, controls, clock, lineGroup;
let running = false;
let stations = []; // estaciones activas, en el orden del flujo
let process = null; // ruta y grafo calculados por topology.js
let sim = null;
let currentLayout = DEFAULT_LAYOUT;
let mode = 'modular'; // 'modular' (matriz editable) o 'celda' (celda de clasificación)
let cellScene = null; // { views, arm } mientras el modo celda está dibujado
const placed = []; // cubos ya dejados en una zona, que se retiran al cabo de unos segundos
const zoneCounts = { A: 0, B: 0 };
const armPose = { x: CELL.arm.home.x, z: CELL.arm.home.z, y: 1.7 };

const BELT_WIDTH = 1.28;
const VIEW_DIRECTION = new THREE.Vector3(11, 11, 13.8).normalize();
const HOME_TARGET = new THREE.Vector3(0, 0.3, 0);
const MAX_EVENTS = 6;
const STORAGE_KEY = 'planta-lab:disposicion:v1';

const statusClass = { READY: 'ready', RUN: 'run', WAIT: 'wait', WARN: 'warn', STOP: '', FAULT: 'fault' };
// Aspecto de la lámpara y del brillo de cada estación según su estado.
const LOOK = {
  RUN: { lamp: null, glow: 0.4 },
  READY: { lamp: 0x2bb3a6, glow: 0.18 },
  WAIT: { lamp: 0x6c7873, glow: 0.05 },
  WARN: { lamp: 0xe08a2e, glow: 0.3 },
  STOP: { lamp: 0x3a4541, glow: 0.04 },
  FAULT: { lamp: 0xe5534b, glow: 0.35 },
};
// El cubo cambia de color al pasar por Process y por Quality (aunque falte alguna estación).
const RAW_COLOR = new THREE.Color(0xd8e8fb);
const COLOR_AFTER = { PROCESS: new THREE.Color(0xc3adff), QUALITY: new THREE.Color(0x8fe5c3) };
const hexString = (color) => `#${color.toString(16).padStart(6, '0')}`;

/* ---------- Panel (DOM) ---------- */

function addStationRows() {
  stationList.innerHTML = stations.map((station) => `
    <div class="station-row" data-station="${station.id}">
      <div class="station-icon" style="--station-color:${hexString(station.color)}">${station.icon}</div>
      <div><div class="station-name">${station.label}</div><div class="station-type">${station.type}</div></div>
      <span class="state-tag ${statusClass[station.status]}">${station.status}</span>
    </div>`).join('');
  document.querySelectorAll('.station-total').forEach((el) => { el.textContent = `${String(stations.length).padStart(2, '0')} total`; });
  document.querySelector('#scene-legend').innerHTML = `<span class="legend-title">Colores en la vista 3D</span>${stations.map((station) => `<span><i class="legend-square" style="background:${hexString(station.color)}"></i>${station.label}</span>`).join('')}<span class="legend-cube"><i></i> Cubo de producto</span>`;
}

function renderGraph() {
  graphView.innerHTML = stations.map((station, index) => `
    <span class="graph-node" style="--station-color:${hexString(station.color)}"><i class="cell-swatch"></i>${String(index + 1).padStart(2, '0')} ${station.label}</span>${index < stations.length - 1 ? '<span class="graph-edge" aria-hidden="true">→</span>' : ''}`).join('');
  const { nodes, edges } = process.graph;
  graphStats.textContent = `G = (V, E) · |V| = ${nodes.length} · |E| = ${edges.length}`;
}

function addEvent(message, tone = '') {
  const now = new Date().toLocaleTimeString('es-CL', { hour12: false });
  const item = document.createElement('div');
  item.className = `event-item ${tone}`;
  item.innerHTML = `<span class="event-time">${now}</span><i class="event-mark"></i><span>${message}</span>`;
  eventList.prepend(item);
  while (eventList.children.length > MAX_EVENTS) eventList.lastElementChild.remove();
}

function setStationStatus(id, status) {
  const station = stations.find((item) => item.id === id);
  if (!station || station.status === status) return;
  station.status = status;
  const tag = stationList.querySelector(`[data-station="${id}"] .state-tag`);
  if (!tag) return;
  tag.textContent = status;
  tag.className = `state-tag ${statusClass[status] ?? ''}`;
}

let lastCounters = '';
let lastDetail = '';
function updateCounters() {
  const active = stations.filter((station) => station.status !== 'STOP').length;
  const key = `${active}|${stations.length}|${sim.products.length}|${sim.completed}|${mode}`;
  if (key !== lastCounters) {
    lastCounters = key;
    counters.active.textContent = active;
    document.querySelector('#station-max').textContent = `/ ${stations.length}`;
    counters.cubes.textContent = sim.products.length;
    counters.production.textContent = sim.completed;
    document.querySelector('#production-foot').textContent = mode === 'celda' ? `Zona A: ${zoneCounts.A} · Zona B: ${zoneCounts.B}` : 'Salieron por Output desde el inicio';
  }
  let detail = running ? 'Ciclo de producción activo' : 'Lista para iniciar';
  const warn = stations.find((station) => station.status === 'WARN');
  if (running && warn) detail = `Advertencia: cola en ${warn.label}`;
  if (detail !== lastDetail) {
    lastDetail = detail;
    statusDetail.textContent = detail;
  }
}

function syncStationStatuses() {
  stations.forEach((station, index) => setStationStatus(station.id, sim.statusOf(index)));
}

function applyIdleStatuses() {
  stations.forEach((station, index) => setStationStatus(station.id, index === 0 ? 'READY' : 'STOP'));
}

function handleSimulationEvent(event) {
  const cell = mode === 'celda';
  if (event.type === 'spawn') {
    if (cell) assignCube(event.product); // color del cubo y su zona de destino
    createProduct(event.product);
  }
  if (event.type === 'complete') {
    if (cell) {
      zoneCounts[event.product.zone] += 1;
      placed.push({ id: event.product.id, until: clock.elapsedTime + 3 }); // el cubo queda unos segundos en su zona
    } else {
      removeProductView(event.product.id);
    }
  }
  addEvent(cell ? cellMessage(event) : event.message, event.tone);
}

/* ---------- Disposición (topología) ---------- */

function loadLayout() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const result = normalizeLayout(JSON.parse(saved));
      if (result.ok) return result.layout;
    }
  } catch {
    // sin almacenamiento o datos dañados: se usa la disposición por defecto
  }
  return DEFAULT_LAYOUT;
}

function saveLayout(layout) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // modo privado o sin permiso: la disposición simplemente no se recuerda
  }
}

// Aplica una disposición: recalcula el proceso, reconstruye la escena y reinicia la simulación.
// Devuelve { ok, issues }; si no es válida, no cambia nada.
function applyTopology(rawLayout, { silent = false } = {}) {
  const result = normalizeLayout(rawLayout);
  if (!result.ok) {
    console.warn('Disposición no válida:', result.issues);
    return { ok: false, issues: result.issues };
  }
  currentLayout = result.layout;
  const nextProcess = buildProcess(currentLayout);
  installProcess(nextProcess, nextProcess.order.map((place) => ({ ...CATALOG[place.type], status: 'STOP', place })), { spawnEvery: 4 });
  renderGraph();
  editor.setLayout(currentLayout);
  saveLayout(currentLayout);
  if (!silent) addEvent(`Disposición actualizada: ${stations.length} estaciones`, 'ok');
  return { ok: true, issues: result.issues };
}

// Instala un proceso (ruta + estaciones) nuevo: reinicia la simulación y reconstruye la escena y el panel.
function installProcess(nextProcess, nextStations, { spawnEvery }) {
  setRunning(false, { silent: true });
  process = nextProcess;
  stations = nextStations;
  sim = createSimulation({
    stations,
    xs: process.stationS,
    entryX: process.entryS,
    exitX: process.exitS,
    speed: 2.2,
    spawnEvery,
    warnAfter: 1,
    onEvent: handleSimulationEvent,
  });
  clearProductViews();
  zoneCounts.A = 0;
  zoneCounts.B = 0;
  lastCounters = '';
  lastDetail = '';
  if (scene) {
    rebuildLine();
    frameCamera();
  }
  addStationRows();
  applyIdleStatuses();
  updateCounters();
}

/* ---------- Modo: planta modular o celda de clasificación ---------- */

const MODE_KEY = 'planta-lab:modo:v1';
const MODE_TEXT = {
  modular: {
    eyebrow: 'Vista 3D · el flujo sigue la disposición de la matriz',
    title: 'Distribución de planta',
    subheading: 'Cinco estaciones en serie. Los cubos entran por Feeder y salen por Output.',
  },
  celda: {
    eyebrow: 'Vista 3D · layout físico de la primera implementación',
    title: 'Celda de clasificación',
    subheading: 'Magazín, Cinta 1 con sensores, cámara y RFID, brazo pick-and-place y Cinta 2 con Zona A y Zona B.',
  },
};

function applyMode(next, { silent = false } = {}) {
  mode = next;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // sin almacenamiento: el modo simplemente no se recuerda
  }
  const text = MODE_TEXT[mode];
  document.querySelector('#line-eyebrow').textContent = text.eyebrow;
  document.querySelector('#line-title').textContent = text.title;
  document.querySelector('#page-subheading').textContent = text.subheading;
  document.querySelector('.config-panel').hidden = mode === 'celda'; // la matriz editable solo aplica al modo modular
  document.querySelectorAll('.mode-switch button').forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active);
  });
  if (mode === 'celda') {
    const cellProcess = buildCellProcess();
    installProcess(cellProcess, cellProcess.order.map((place) => ({ ...CELL_STATIONS.find((station) => station.id === place.type), status: 'STOP', place })), { spawnEvery: 4.7 });
    if (!silent) addEvent('Modo celda de clasificación', 'ok');
  } else {
    applyTopology(currentLayout, { silent });
  }
}

function loadMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'celda' ? 'celda' : 'modular';
  } catch {
    return 'modular';
  }
}

/* ---------- Escena 3D ---------- */

function makeMaterial(color, roughness = 0.72, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.12, ...extra });
}

function box(parent, size, position, material, options = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  if (options.rotation) mesh.rotation.set(...options.rotation);
  parent.add(mesh);
  return mesh;
}

function disposeGroup(group) {
  group.traverse((object) => {
    object.geometry?.dispose();
    const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    materials.forEach((material) => {
      material.map?.dispose();
      material.dispose();
    });
  });
}

// Etiqueta de texto que siempre mira a la cámara.
function makeLabel(text, accent = '#2bb3a6', scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(11, 13, 12, 0.9)';
  ctx.fillRect(0, 0, 320, 72);
  ctx.strokeStyle = '#36413d';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 318, 70);
  ctx.fillStyle = accent;
  ctx.fillRect(14, 26, 20, 20);
  ctx.fillStyle = '#e8eeec';
  ctx.font = '500 28px "IBM Plex Mono", ui-monospace, Consolas, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 48, 37);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, toneMapped: false }));
  sprite.scale.set(1.5 * scale, 0.34 * scale, 1);
  sprite.renderOrder = 10;
  return sprite;
}

/* Equipos de la planta modular. Sistema local de cada uno: x = sentido de la cinta,
   z = a lo ancho (el frente mira a +z), y = altura. La cinta tiene su cara superior en y = 0.1
   y los cubos viajan a y = 0.51 (arriba a 0.72), así que nada puede ocupar esa franja sobre la cinta. */

// Pantalla con la marca verde de «inspección aprobada».
function checkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0d2219';
  ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(78, 84);
  ctx.lineTo(112, 116);
  ctx.lineTo(182, 44);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const EQUIPMENT = {
  // Tolva sobre cuatro patas: el cubo cae por la boquilla a la cinta.
  FEEDER({ g, body, steel, accent, put }) {
    [[-0.6, -0.85], [0.6, -0.85], [-0.6, 0.85], [0.6, 0.85]].forEach(([lx, lz]) => put([0.08, 1.3, 0.08], [lx, 0.31, lz], steel));
    const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.32, 0.75, 4, 1, true), body);
    funnel.material = body.clone();
    funnel.material.side = THREE.DoubleSide;
    funnel.rotation.y = Math.PI / 4;
    funnel.position.y = 1.35;
    funnel.castShadow = true;
    g.add(funnel);
    [-0.67, 0.67].forEach((o) => {
      put([1.4, 0.05, 0.05], [0, 1.73, o], accent);
      put([0.05, 0.05, 1.4], [o, 1.73, 0], accent);
    });
    put([0.34, 0.36, 0.34], [0, 0.98, 0], steel);
    const cap = put([0.3, 0.05, 0.3], [0, 0.82, 0], accent);
    return { cap, capBaseY: 0.82, stroke: 0.04, lamp: [0.67, 1.86, 0.67] };
  },
  // Módulo de cinta: guardas laterales, motor y caja de control.
  CONVEYOR({ g, steel, dark, accent, put }) {
    [-0.72, 0.72].forEach((lz) => {
      put([1.3, 0.24, 0.06], [0, 0.3, lz], steel);
      put([1.3, 0.03, 0.07], [0, 0.43, lz], accent);
    });
    [[-0.5, -0.62], [0.5, -0.62], [-0.5, 0.62], [0.5, 0.62]].forEach(([lx, lz]) => put([0.08, 0.3, 0.08], [lx, -0.2, lz], dark));
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 18), steel);
    motor.rotation.x = Math.PI / 2;
    motor.position.set(0, 0.05, -1.0);
    motor.castShadow = true;
    g.add(motor);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.07, 18), accent);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.05, -1.28);
    g.add(ring);
    put([0.08, 0.6, 0.08], [0.35, 0.0, 0.95], dark);
    const cap = put([0.32, 0.26, 0.16], [0.35, 0.4, 0.95], steel);
    return { cap, capBaseY: 0.4, stroke: 0, lamp: [0.35, 0.62, 0.95] };
  },
  // Máquina con túnel: la cinta pasa por dentro; un pistón golpea el cubo y una pantalla muestra su estado.
  PROCESS({ g, body, steel, dark, accent, put }) {
    [-0.9, 0.9].forEach((lz) => put([1.1, 1.44, 0.4], [0, 0.38, lz], body));
    put([1.1, 0.4, 2.2], [0, 1.3, 0], body);
    put([1.14, 0.05, 2.24], [0, 1.52, 0], accent);
    put([0.5, 0.34, 0.03], [0, 0.75, 1.11], dark);
    const screen = put([0.44, 0.28, 0.02], [0, 0.75, 1.13], new THREE.MeshStandardMaterial({ color: 0x3b82f6, emissive: 0x3b82f6, emissiveIntensity: 0.7, roughness: 0.3 }));
    screen.castShadow = false;
    const cap = put([0.34, 0.2, 0.34], [0, 0.95, 0], steel);
    const rod = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.4, 0.1), steel);
    rod.position.y = 0.25;
    cap.add(rod);
    return { cap, capBaseY: 0.95, stroke: 0.12, lamp: [0.45, 1.64, 0.85] };
  },
  // Pórtico con cámara sobre la cinta y monitor con la marca verde al frente.
  QUALITY({ g, steel, dark, accent, put }) {
    [-0.78, 0.78].forEach((lz) => put([0.1, 1.5, 0.1], [0, 0.41, lz], steel));
    put([0.12, 0.12, 1.7], [0, 1.15, 0], steel);
    put([0.13, 0.03, 1.7], [0, 1.22, 0], accent);
    const cap = put([0.34, 0.26, 0.34], [0, 0.98, 0], dark);
    put([0.12, 0.05, 0.12], [0, 0.83, 0], accent);
    // monitor
    put([0.6, 0.04, 0.4], [0, -0.32, 1.4], dark);
    put([0.07, 0.6, 0.07], [0, -0.02, 1.4], steel);
    const monitor = new THREE.Group();
    monitor.position.set(0, 0.55, 1.4);
    monitor.rotation.x = -0.12;
    g.add(monitor);
    put([0.86, 0.58, 0.05], [0, 0, 0], dark, monitor);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.46), new THREE.MeshBasicMaterial({ map: checkTexture(), toneMapped: false }));
    face.position.z = 0.03;
    monitor.add(face);
    return { cap, capBaseY: 0.98, stroke: 0.05, lamp: [0.5, 0.95, 1.4], scanner: true };
  },
  // Portal de salida y una tarima con cajas naranjas.
  OUTPUT({ steel, dark, accent, put }) {
    [-0.78, 0.78].forEach((lz) => put([0.1, 1.4, 0.1], [0, 0.36, lz], steel));
    put([0.12, 0.12, 1.7], [0, 1.0, 0], steel);
    put([0.13, 0.03, 1.7], [0, 1.07, 0], accent);
    const cap = put([0.28, 0.16, 0.2], [0, 1.18, 0], dark);
    const wood = new THREE.MeshStandardMaterial({ color: 0x9a7b4f, roughness: 0.8 });
    const crate = new THREE.MeshStandardMaterial({ color: 0xe8a15a, roughness: 0.6 });
    put([0.95, 0.08, 0.95], [0, -0.3, 1.55], wood);
    [[-0.23, -0.05], [0.23, -0.05]].forEach(([cx, cy]) => put([0.42, 0.42, 0.42], [cx, cy, 1.55], crate));
    put([0.42, 0.42, 0.42], [0, 0.37, 1.55], crate);
    return { cap, capBaseY: 1.18, stroke: 0.04, lamp: [0, 1.36, 0] };
  },
};

// Dirección de la cinta en la posición de la estación (la del tramo por el que llega el cubo).
function beltDirectionAt(s) {
  const seg = process.segments.find((item) => s > item.startS + 1e-6 && s <= item.startS + item.len + 1e-6) ?? process.segments[0];
  return seg;
}

function createStation(station, index, group) {
  const color = station.color;
  const body = makeMaterial(0xc5ced3, 0.55);
  const steel = makeMaterial(0x7f8d93, 0.4);
  const dark = makeMaterial(0x1c2321);
  const accent = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.1, emissive: color, emissiveIntensity: 0.05 });
  const { x, z } = cellToWorld(station.place);
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  // El equipo se alinea con la cinta; la orientación detectada solo decide hacia qué lado mira su frente.
  const belt = beltDirectionAt(process.stationS[index]);
  const turn = THREE.MathUtils.degToRad(station.place.rotation);
  let angle = Math.atan2(-belt.dz, belt.dx);
  if (Math.sin(turn) * -belt.dz + Math.cos(turn) * belt.dx < -1e-6) angle += Math.PI;
  g.rotation.y = angle;
  group.add(g);

  // base marcada en el piso
  box(g, [1.7, 0.02, 1.7], [0, -0.325, 0], makeMaterial(0x1a2321, 0.9), { castShadow: false });
  box(g, [1.7, 0.022, 0.03], [0, -0.322, 0.835], accent, { castShadow: false });

  const put = (size, position, material, parent = g) => box(parent, size, position, material);
  const parts = EQUIPMENT[station.id]({ g, body, steel, dark, accent, put });

  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), new THREE.MeshBasicMaterial({ color }));
  lamp.position.set(...parts.lamp);
  g.add(lamp);

  const label = makeLabel(`${String(index + 1).padStart(2, '0')} ${station.label.toUpperCase()}`, hexString(color));
  label.position.set(0, 2.15, 0);
  g.add(label);

  // barra de escaneo de la estación de calidad: cruza la cinta y recorre al cubo
  let scanner = null;
  if (parts.scanner) {
    scanner = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.95), new THREE.MeshBasicMaterial({ color: 0x7ef0c4, toneMapped: false }));
    scanner.position.set(0, 0.8, 0);
    scanner.visible = false;
    g.add(scanner);
  }

  stationViews.set(station.id, { group: g, cap: parts.cap, lamp, material: accent, color, scanner, capBaseY: parts.capBaseY, stroke: parts.stroke });
}

// Cinta transportadora: un tramo por segmento de la ruta, con rodillos que giran.
function buildBelt(group, segments = process.segments) {
  const rollerMaterial = makeMaterial(0x7d8b87, 0.4, { flatShading: true });
  const beltMaterial = makeMaterial(0x232b29);
  const railMaterial = makeMaterial(0x4d5b57);
  const last = segments.length - 1;
  segments.forEach((seg, k) => {
    const extendStart = k === 0 ? 0.15 : seg.cornerStart ? BELT_WIDTH / 2 : 0;
    const extendEnd = k === last ? 0.15 : seg.cornerEnd ? BELT_WIDTH / 2 : 0;
    const length = seg.len + extendStart + extendEnd;
    const shift = (extendEnd - extendStart) / 2;
    const g = new THREE.Group();
    g.position.set((seg.a.x + seg.b.x) / 2 + seg.dx * shift, 0, (seg.a.z + seg.b.z) / 2 + seg.dz * shift);
    g.rotation.y = Math.atan2(-seg.dz, seg.dx);
    box(g, [length, 0.22, BELT_WIDTH], [0, -0.01, 0], beltMaterial);
    box(g, [length, 0.09, 0.08], [0, 0.145, -0.59], railMaterial);
    box(g, [length, 0.09, 0.08], [0, 0.145, 0.59], railMaterial);
    const start = -seg.len / 2 - shift;
    for (let offset = 0.2; offset <= seg.len - 0.1; offset += 0.43) {
      // pocas caras para que se note el giro de los rodillos
      const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.12, 6), rollerMaterial);
      roller.rotation.x = Math.PI / 2;
      roller.position.set(start + offset, 0.14, 0);
      roller.castShadow = true;
      g.add(roller);
      rollers.push(roller);
    }
    group.add(g);
  });
}

function rebuildLine() {
  if (lineGroup) {
    scene.remove(lineGroup);
    disposeGroup(lineGroup);
  }
  stationViews.clear();
  rollers.length = 0;
  cellScene = null;
  lineGroup = new THREE.Group();
  scene.add(lineGroup);

  if (mode === 'celda') {
    cellScene = buildCellScene({ group: lineGroup, box, makeMaterial, makeLabel, buildBelt, process });
    cellScene.views.forEach((view, id) => stationViews.set(id, view));
    return;
  }

  buildBelt(lineGroup);

  // contenedor de salida, alineado con el último tramo
  const end = process.segments[process.segments.length - 1];
  const bin = new THREE.Group();
  bin.position.set(end.b.x + end.dx * 0.15, 0, end.b.z + end.dz * 0.15);
  bin.rotation.y = Math.atan2(-end.dz, end.dx);
  box(bin, [0.9, 0.34, 1.3], [0, 0.02, 0], makeMaterial(0x1a2321));
  box(bin, [0.78, 0.02, 1.18], [0, 0.2, 0], makeMaterial(0x0b0f0e), { castShadow: false });
  lineGroup.add(bin);

  stations.forEach((station, index) => createStation(station, index, lineGroup));

  const begin = process.segments[0];
  const entry = makeLabel('ENTRADA →', '#98a5a1', 0.8);
  entry.position.set(begin.a.x + begin.dx * 0.35, 1.15, begin.a.z + 0.95);
  lineGroup.add(entry);
  const exit = makeLabel('SALIDA', '#98a5a1', 0.8);
  exit.position.set(end.b.x + end.dx * 0.15, 1.15, end.b.z + 0.95);
  lineGroup.add(exit);
}

// Líneas de la matriz de celdas sobre el piso, con una cruz en el centro de cada una.
function buildMatrix() {
  const width = GRID.cols * GRID.cell;
  const depth = GRID.rows * GRID.cell;
  const y = -0.325;
  const points = [];
  for (let i = 0; i <= GRID.cols; i += 1) {
    const x = -width / 2 + i * GRID.cell;
    points.push(x, y, -depth / 2, x, y, depth / 2);
  }
  for (let j = 0; j <= GRID.rows; j += 1) {
    const z = -depth / 2 + j * GRID.cell;
    points.push(-width / 2, y, z, width / 2, y, z);
  }
  const arm = 0.16;
  for (let row = 0; row < GRID.rows; row += 1) {
    for (let col = 0; col < GRID.cols; col += 1) {
      const { x, z } = cellToWorld({ row, col });
      points.push(x - arm, y, z, x + arm, y, z, x, y, z - arm, x, y, z + arm);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  scene.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x2f3b37, transparent: true, opacity: 0.8 })));
}

function createFactory() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e1312);
  scene.fog = new THREE.Fog(0x0e1312, 20, 42);
  camera = new THREE.PerspectiveCamera(37, 1, 0.1, 100);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  container.appendChild(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 8;
  controls.maxDistance = 30;

  scene.add(new THREE.HemisphereLight(0xcfe3df, 0x1a2220, 1.9));
  const key = new THREE.DirectionalLight(0xfff4e0, 3.2);
  key.position.set(-5, 11, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -13, right: 13, top: 10, bottom: -10, near: 0.5, far: 35 });
  key.shadow.bias = -0.0004;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x4fd1c5, 0.9);
  fill.position.set(8, 7, -8);
  scene.add(fill);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(44, 30), makeMaterial(0x121817, 0.9));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.34;
  floor.receiveShadow = true;
  scene.add(floor);
  buildMatrix();

  rebuildLine();

  clock = new THREE.Clock();
  resizeRenderer();
  frameCamera();
  window.addEventListener('resize', resizeRenderer);
  loading.classList.add('hidden');
  animate();
}

function resizeRenderer() {
  if (!renderer) return;
  const width = container.clientWidth;
  const height = container.clientHeight;
  camera.aspect = width / height;
  // en pantallas estrechas se aleja un poco para que la matriz completa quepa
  camera.zoom = Math.min(1, camera.aspect / 1.55);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

// Encuadra la cámara sobre la línea actual: la centra y la aleja lo justo para que quepa completa.
function frameCamera() {
  if (!camera || !process) return;
  const xs = process.vertices.map((vertex) => vertex.x);
  const zs = process.vertices.map((vertex) => vertex.z);
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  HOME_TARGET.set((minX + maxX) / 2, 0.3, (minZ + maxZ) / 2);
  // tamaño de la línea tal como se ve desde la cámara (ancho y alto en pantalla)
  const horizontal = new THREE.Vector2(VIEW_DIRECTION.x, VIEW_DIRECTION.z).normalize();
  const sizeX = maxX - minX + 3;
  const sizeZ = maxZ - minZ + 3;
  const screenWidth = sizeX * Math.abs(horizontal.y) + sizeZ * Math.abs(horizontal.x);
  const screenHeight = (sizeX * Math.abs(horizontal.x) + sizeZ * Math.abs(horizontal.y)) * VIEW_DIRECTION.y + 3;
  // cuánto abarca la vista por cada unidad de distancia, según la proporción actual del recuadro
  const viewPerUnit = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / camera.zoom;
  const fill = 0.82;
  const distance = THREE.MathUtils.clamp(Math.max(screenWidth / (viewPerUnit * camera.aspect * fill), screenHeight / (viewPerUnit * fill)), 12, 30);
  camera.position.copy(HOME_TARGET).addScaledVector(VIEW_DIRECTION, distance);
  controls.target.copy(HOME_TARGET);
  controls.update();
}

/* ---------- Cubos ---------- */

const cubeGeometry = new THREE.BoxGeometry(0.42, 0.42, 0.42);
const cubeEdges = new THREE.EdgesGeometry(cubeGeometry);
const BASE_EMISSIVE = new THREE.Color(0x26394b);

function createProduct(product) {
  const cell = mode === 'celda';
  // en la celda el cubo trae su propio color (azul, rojo o verde); en el modo modular parte blanco azulado
  const color = cell ? new THREE.Color(product.kind.color) : RAW_COLOR.clone();
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.08, emissive: BASE_EMISSIVE.clone(), emissiveIntensity: 0.15, transparent: true });
  const cube = new THREE.Mesh(cubeGeometry, material);
  const { x, z } = cell ? cubePose(product) : pointAt(process, product.x);
  cube.position.set(x, 0.51, z);
  cube.castShadow = true;
  cube.receiveShadow = true;
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.58 });
  cube.add(new THREE.LineSegments(cubeEdges, edgeMaterial));
  scene.add(cube);
  productViews.set(product.id, { mesh: cube, material, edgeMaterial, target: RAW_COLOR });
}

function removeProductView(id) {
  const view = productViews.get(id);
  if (!view) return;
  scene.remove(view.mesh);
  view.material.dispose();
  view.edgeMaterial.dispose();
  productViews.delete(id);
}

function clearProductViews() {
  for (const id of [...productViews.keys()]) removeProductView(id);
  placed.length = 0;
}

// `product.x` es la distancia recorrida sobre la ruta; pointAt la convierte en posición 3D.
function updateProducts(delta, time) {
  sim.update(delta);
  const pulse = 0.5 + 0.5 * Math.sin(time * 7);
  const lastStation = process.stationS[process.stationS.length - 1];
  for (const product of sim.products) {
    const view = productViews.get(product.id);
    if (!view) continue;
    const { mesh, material, edgeMaterial } = view;
    if (mode === 'celda') {
      const pose = cubePose(product);
      mesh.position.set(pose.x, pose.y, pose.z);
    } else {
      const { x, z } = pointAt(process, product.x);
      mesh.position.x = x;
      mesh.position.z = z;
      const done = product.stage > 0 ? stations[product.stage - 1].id : null;
      if (COLOR_AFTER[done]) view.target = COLOR_AFTER[done];
      material.color.lerp(view.target, Math.min(1, delta * 6));
    }
    if (product.phase === 'processing' && mode !== 'celda') { // en la celda el cubo conserva su color de identificación
      material.emissive.setHex(stations[product.station].color);
      material.emissiveIntensity = 0.25 + pulse * 0.3;
    } else {
      material.emissive.copy(BASE_EMISSIVE);
      material.emissiveIntensity = 0.15;
    }
    // al salir, el cubo se desvanece dentro del contenedor (en la celda queda en su zona)
    const fade = mode !== 'celda' && product.phase === 'exiting' ?THREE.MathUtils.clamp((process.exitS - product.x) / (process.exitS - lastStation) + 0.1, 0, 1) : 1;
    material.opacity = fade;
    edgeMaterial.opacity = 0.58 * fade;
    mesh.scale.setScalar(0.6 + 0.4 * fade);
  }
}

/* ---------- Animación de estaciones ---------- */

function animateStations(delta, time) {
  const blink = Math.sin(time * 9) > 0 ? 1 : 0.35;
  const smooth = Math.min(1, delta * 14);
  stations.forEach((station, index) => {
    const view = stationViews.get(station.id);
    if (!view) return;
    const look = LOOK[station.status] ?? LOOK.STOP;
    const pulse = 0.5 + 0.5 * Math.sin(time * 6);

    view.lamp.material.color.setHex(look.lamp ?? station.color);
    let glow = look.glow;
    if (station.status === 'RUN') glow += pulse * 0.14;
    if (station.status === 'WARN') glow *= blink;
    view.material.emissiveIntensity = glow;

    const cube = sim.productAt(index);
    const working = running && cube && cube.phase === 'processing';
    const progress = working ? cube.progress : 0;

    // el cabezal baja mientras trabaja (`stroke` es cuánto puede bajar); en Process da tres golpes
    let drop = 0;
    if (working) {
      const stroke = view.stroke ?? 0.08;
      drop = station.id === 'PROCESS' ? (0.5 - 0.5 * Math.cos(progress * Math.PI * 6)) * stroke : Math.sin(progress * Math.PI) * stroke;
    }
    view.cap.position.y += (view.capBaseY - drop - view.cap.position.y) * smooth;

    if (view.scanner) {
      view.scanner.visible = working;
      if (working) view.scanner.position.x = Math.sin(progress * Math.PI * 4) * 0.3;
    }
    if (view.beam) view.beam.visible = Boolean(working);
  });

  if (running) for (const roller of rollers) roller.rotateY(-delta * 10);
  if (cellScene) animateArm(delta);
}

// El brazo sigue la punta que calcula cell.js; mientras lleva el cubo la sigue sin retraso, y en el resto se suaviza.
function animateArm(delta) {
  const target = armTarget(sim.productAt(stations.length - 1));
  const follow = target.exact ? 1 : 1 - Math.exp(-8 * delta);
  armPose.x += (target.x - armPose.x) * follow;
  armPose.z += (target.z - armPose.z) * follow;
  armPose.y += (target.y - armPose.y) * follow;
  cellScene.arm.update({ x: armPose.x, z: armPose.z, y: armPose.y, closed: target.closed });
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;
  controls.update();
  if (running) {
    updateProducts(delta, time);
    syncStationStatuses();
  }
  animateStations(delta, time);
  for (let i = placed.length - 1; i >= 0; i -= 1) {
    if (time >= placed[i].until) removeProductView(placed.splice(i, 1)[0].id);
  }
  updateCounters();
  renderer.render(scene, camera);
}

/* ---------- Controles ---------- */

function setRunning(value, { silent = false } = {}) {
  running = value;
  runButton.innerHTML = running ? '<span class="button-icon">Ⅱ</span> Pausar simulación' : '<span class="button-icon">▶</span> Iniciar simulación';
  statusPill.classList.toggle('running', running);
  statusPill.innerHTML = running ? '<i></i> EN MARCHA' : '<i></i> DETENIDA';
  if (running) {
    syncStationStatuses();
    if (!silent) addEvent('Simulación de línea iniciada', 'ok');
  } else {
    applyIdleStatuses();
    if (!silent) addEvent('Simulación pausada');
  }
  if (sim) updateCounters();
}

function resetSimulation() {
  setRunning(false, { silent: true });
  sim.reset();
  clearProductViews();
  zoneCounts.A = 0;
  zoneCounts.B = 0;
  lastCounters = '';
  eventList.innerHTML = '';
  addEvent('Simulación reiniciada');
  updateCounters();
}

function setClock() {
  document.querySelector('#clock').textContent = new Date().toLocaleTimeString('es-CL', { hour12: false });
}

const editor = createLayoutEditor({
  matrixEl: document.querySelector('#layout-matrix'),
  selectedEl: document.querySelector('#layout-selected'),
  rotateButton: document.querySelector('#layout-rotate'),
  removeButton: document.querySelector('#layout-remove'),
  paletteEl: document.querySelector('#layout-palette'),
  catalog: CATALOG,
  onChange: (layout) => applyTopology(layout),
});

currentLayout = loadLayout();
applyMode(loadMode(), { silent: true });
document.querySelectorAll('.mode-switch button').forEach((button) => {
  button.addEventListener('click', () => {
    if (button.dataset.mode !== mode) applyMode(button.dataset.mode);
  });
});
setClock();
window.setInterval(setClock, 1000);
runButton.addEventListener('click', () => setRunning(!running));
document.querySelector('#reset-button').addEventListener('click', resetSimulation);
document.querySelector('#layout-reset').addEventListener('click', () => applyTopology(DEFAULT_LAYOUT));
document.querySelector('#home-camera').addEventListener('click', frameCamera);

// Punto de entrada para integraciones futuras (detección por cámara, MQTT):
//   plantTwin.applyTopology([{ type: 'FEEDER', row: 2, col: 1, rotation: 0 }, ...])
window.plantTwin = {
  applyTopology: (layout) => {
    if (mode !== 'modular') applyMode('modular', { silent: true });
    return applyTopology(layout);
  },
  getTopology: () => JSON.parse(JSON.stringify(currentLayout)),
  stationOrder: STATION_ORDER,
};

try {
  createFactory();
  addEvent('Vista 3D inicializada', 'ok');
} catch (error) {
  console.error(error);
  loading.textContent = 'No se pudo iniciar Three.js. Revisa la conexión al CDN y abre esta página desde un servidor local.';
}
