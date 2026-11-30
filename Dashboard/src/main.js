import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const STATIONS = [
  { id: 'FEEDER', label: 'Feeder', icon: '▽', color: 0x59a8ff, status: 'READY', type: 'Alimentación de cubos' },
  { id: 'CONVEYOR', label: 'Conveyor', icon: '≋', color: 0xf1b94f, status: 'STOP', type: 'Transporte' },
  { id: 'PROCESS', label: 'Process', icon: '⚙', color: 0xae83ff, status: 'STOP', type: 'Proceso principal' },
  { id: 'QUALITY', label: 'Quality', icon: '⌕', color: 0x49d59e, status: 'WAIT', type: 'Control de calidad' },
  { id: 'OUTPUT', label: 'Output', icon: '⬡', color: 0xf27c8f, status: 'WAIT', type: 'Salida de producto' },
];

const container = document.querySelector('#scene-container');
const loading = document.querySelector('#scene-loading');
const stationList = document.querySelector('#station-list');
const eventList = document.querySelector('#event-list');
const runButton = document.querySelector('#run-button');
const statusPill = document.querySelector('#line-status');
const statusDetail = document.querySelector('#line-status-detail');
const stationViews = new Map();
const products = [];

let scene, camera, renderer, controls, clock;
let running = false;
let nextProductAt = 0;
let completed = 0;
let productSequence = 0;
const laneLength = 11.3;
const laneStart = -laneLength / 2;
const laneEnd = laneLength / 2;
const speed = 1.35;
const statusClass = { READY: 'ready', RUN: 'run', WAIT: 'wait', STOP: '', FAULT: 'fault' };

function addStationRows() {
  stationList.innerHTML = STATIONS.map((station) => `
    <div class="station-row" data-station="${station.id}">
      <div class="station-icon" style="--station-color:#${station.color.toString(16).padStart(6, '0')}">${station.icon}</div>
      <div><div class="station-name">${station.label}</div><div class="station-type">${station.type}</div></div>
      <span class="state-tag ${statusClass[station.status]}">${station.status}</span>
    </div>`).join('');
}

function addEvent(message, tone = '') {
  const now = new Date().toLocaleTimeString('es-CL', { hour12: false });
  const item = document.createElement('div');
  item.className = `event-item ${tone}`;
  item.innerHTML = `<span class="event-time">${now}</span><i class="event-mark"></i><span>${message}</span>`;
  eventList.prepend(item);
  while (eventList.children.length > 4) eventList.lastElementChild.remove();
}

function setStationStatus(id, status) {
  const row = stationList.querySelector(`[data-station="${id}"] .state-tag`);
  if (!row) return;
  row.textContent = status;
  row.className = `state-tag ${statusClass[status] ?? ''}`;
  const station = STATIONS.find((item) => item.id === id);
  if (station) station.status = status;
}

function makeMaterial(color, roughness = 0.72) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.12 });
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

function createStation(station, x, group) {
  const color = station.color;
  const base = makeMaterial(0x344354);
  const dark = makeMaterial(0x202c39);
  const accent = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.1, emissive: color, emissiveIntensity: 0.12 });
  const g = new THREE.Group();
  g.position.x = x;
  group.add(g);
  box(g, [1.14, 0.13, 1.08], [0, 0.31, 0], base);
  box(g, [0.08, 0.58, 0.08], [-0.43, 0.03, -0.39], dark);
  box(g, [0.08, 0.58, 0.08], [0.43, 0.03, -0.39], dark);
  box(g, [0.08, 0.58, 0.08], [-0.43, 0.03, 0.39], dark);
  box(g, [0.08, 0.58, 0.08], [0.43, 0.03, 0.39], dark);
  box(g, [0.89, 0.08, 0.89], [0, 0.39, 0], accent);
  box(g, [0.77, 0.12, 0.77], [0, 0.49, 0], makeMaterial(0x182431));
  const pillar = box(g, [0.12, 0.72, 0.12], [0, 0.87, 0], accent);
  const cap = box(g, [0.48, 0.13, 0.48], [0, 1.29, 0], accent);
  box(g, [0.34, 0.22, 0.035], [0, 1.06, 0.073], makeMaterial(0x101821));
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), new THREE.MeshBasicMaterial({ color }));
  lamp.position.set(0, 1.06, 0.11);
  g.add(lamp);
  stationViews.set(station.id, { group: g, pillar, cap, lamp, material: accent, color });
}

function createFactory() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111c29);
  scene.fog = new THREE.Fog(0x111c29, 15, 26);
  camera = new THREE.PerspectiveCamera(37, 1, 0.1, 100);
  camera.position.set(8.8, 8.6, 10.8);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  container.appendChild(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.5, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 7;
  controls.maxDistance = 20;

  scene.add(new THREE.HemisphereLight(0xb9d5ff, 0x27303a, 2.0));
  const key = new THREE.DirectionalLight(0xfff0d7, 3.4);
  key.position.set(-4, 9, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x7aaeff, 1.2);
  fill.position.set(6, 6, -6);
  scene.add(fill);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 20), makeMaterial(0x172330));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.34;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(20, 40, 0x36485b, 0x253546);
  grid.position.y = -0.32;
  grid.material.transparent = true;
  grid.material.opacity = 0.52;
  scene.add(grid);

  const line = new THREE.Group();
  scene.add(line);
  const rollerMaterial = makeMaterial(0x718092, 0.38);
  const beltMaterial = makeMaterial(0x273442);
  box(line, [laneLength + 0.3, 0.22, 1.28], [0, -0.01, 0], beltMaterial);
  box(line, [laneLength + 0.3, 0.09, 0.08], [0, 0.145, -0.59], makeMaterial(0x56687a));
  box(line, [laneLength + 0.3, 0.09, 0.08], [0, 0.145, 0.59], makeMaterial(0x56687a));
  for (let x = laneStart; x <= laneEnd; x += 0.43) {
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.12, 12), rollerMaterial);
    roller.rotation.x = Math.PI / 2;
    roller.position.set(x, 0.14, 0);
    roller.castShadow = true;
    line.add(roller);
  }
  const xPositions = [-5.4, -2.7, 0, 2.7, 5.4];
  STATIONS.forEach((station, index) => createStation(station, xPositions[index], line));
  clock = new THREE.Clock();
  resizeRenderer();
  window.addEventListener('resize', resizeRenderer);
  loading.classList.add('hidden');
  animate();
}

function resizeRenderer() {
  if (!renderer) return;
  const width = container.clientWidth;
  const height = container.clientHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

function createProduct() {
  const material = new THREE.MeshStandardMaterial({ color: 0xd8e8fb, roughness: 0.35, metalness: 0.08, emissive: 0x26394b, emissiveIntensity: 0.15 });
  const cube = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), material);
  cube.position.set(laneStart - 0.6, 0.51, 0);
  cube.castShadow = true;
  cube.receiveShadow = true;
  scene.add(cube);
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(cube.geometry), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.58 }));
  cube.add(edge);
  const product = { mesh: cube, x: laneStart - 0.6, id: ++productSequence };
  products.push(product);
  document.querySelector('#cube-count').textContent = products.length;
  addEvent(`Cubo #${product.id} ingresó a la línea`, 'ok');
}

function updateProducts(delta) {
  for (let i = products.length - 1; i >= 0; i -= 1) {
    const product = products[i];
    product.x += speed * delta;
    product.mesh.position.x = product.x;
    product.mesh.position.y = 0.51 + Math.sin(product.x * 1.35) * 0.025;
    product.mesh.rotation.y += delta * 0.5;
    const progress = (product.x - laneStart) / (laneEnd - laneStart);
    const stationIndex = Math.min(4, Math.max(0, Math.floor(progress * 5)));
    const station = STATIONS[stationIndex];
    if (station) {
      if (stationIndex > 0) setStationStatus(STATIONS[stationIndex - 1].id, 'READY');
      setStationStatus(station.id, 'RUN');
      const view = stationViews.get(station.id);
      if (view) view.material.emissiveIntensity = 0.12 + Math.sin(performance.now() * 0.006) * 0.08;
    }
    if (product.x > laneEnd + 0.8) {
      scene.remove(product.mesh);
      product.mesh.geometry.dispose();
      product.mesh.material.dispose();
      products.splice(i, 1);
      completed += 1;
      document.querySelector('#production-count').textContent = completed;
      document.querySelector('#cube-count').textContent = products.length;
      setStationStatus('OUTPUT', 'READY');
      addEvent(`Cubo #${product.id} completó el proceso`, 'ok');
    }
  }
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  controls.update();
  if (running) {
    nextProductAt += delta;
    if (nextProductAt >= 3.5 && products.length < 3) {
      nextProductAt = 0;
      createProduct();
    }
    updateProducts(delta);
  }
  renderer.render(scene, camera);
}

function setRunning(value) {
  running = value;
  runButton.innerHTML = running ? '<span class="button-icon">Ⅱ</span> Pausar simulación' : '<span class="button-icon">▶</span> Iniciar simulación';
  statusPill.classList.toggle('running', running);
  statusPill.innerHTML = running ? '<i></i> EN MARCHA' : '<i></i> DETENIDA';
  statusDetail.textContent = running ? 'Ciclo de producción activo' : 'Lista para iniciar';
  document.querySelector('#active-count').textContent = running ? '5' : '1';
  if (running) {
    setStationStatus('CONVEYOR', 'RUN');
    setStationStatus('PROCESS', 'RUN');
    addEvent('Simulación de línea iniciada', 'ok');
  } else {
    STATIONS.forEach((station, index) => setStationStatus(station.id, index === 0 ? 'READY' : 'STOP'));
    addEvent('Simulación pausada');
  }
}

function resetSimulation() {
  setRunning(false);
  for (const product of products) {
    scene.remove(product.mesh);
    product.mesh.geometry.dispose();
    product.mesh.material.dispose();
  }
  products.length = 0;
  nextProductAt = 0;
  completed = 0;
  productSequence = 0;
  document.querySelector('#cube-count').textContent = '0';
  document.querySelector('#production-count').textContent = '0';
  eventList.innerHTML = '';
  addEvent('Simulación reiniciada');
}

function setClock() {
  document.querySelector('#clock').textContent = new Date().toLocaleTimeString('es-CL', { hour12: false });
}

addStationRows();
setClock();
window.setInterval(setClock, 1000);
runButton.addEventListener('click', () => setRunning(!running));
document.querySelector('#reset-button').addEventListener('click', resetSimulation);
document.querySelector('#home-camera').addEventListener('click', () => {
  camera.position.set(8.8, 8.6, 10.8);
  controls.target.set(0, 0.5, 0);
  controls.update();
});

try {
  createFactory();
  addEvent('Vista 3D inicializada', 'ok');
} catch (error) {
  console.error(error);
  loading.textContent = 'No se pudo iniciar Three.js. Revisa la conexión al CDN y abre esta página desde un servidor local.';
}
