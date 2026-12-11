// Celda robotizada: una cinta trae piezas ya clasificadas por la Inspección de la línea y un manipulador
// de seis articulaciones con la cinemática del UR3 las toma y las deja en el depósito. Las rechazadas se
// descartan con un empujador neumático en la cinta o las lleva el mismo robot a una posición de descarte.
//
// Coordenadas de la celda en metros, con el origen en la base del robot, x e y sobre la mesa y z hacia arriba.
// Las posiciones de toma, depósito y descarte se arrastran con el mouse o llegan desde las etiquetas de la
// mesa del profesor (AprilTags 9 a 12, detectados por la cámara de la página del maestro).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (s) => document.querySelector(s);
const RAD = Math.PI / 180;
const num = (id) => Number($(id).value);
if (new URLSearchParams(location.search).has('embebida')) document.body.classList.add('embebida');

/* ---------- Cinemática del UR3 (parámetros de Denavit-Hartenberg estándar del fabricante) ---------- */

const DH = {
  d: [0.1519, 0, 0, 0.11235, 0.08535, 0.0819],
  a: [0, -0.24365, -0.21325, 0, 0, 0],
  alfa: [Math.PI / 2, 0, 0, Math.PI / 2, -Math.PI / 2, 0],
};
const HERRAMIENTA = 0.09; // largo de la pinza, desde la brida hasta el punto de agarre [m]
const NOMBRES_ART = ['base', 'hombro', 'codo', 'muñeca 1', 'muñeca 2', 'muñeca 3'];
const COLORES_ART = ['#3fa3ff', '#ff7a00', '#2fc27a', '#ffd400', '#d46bff', '#ff4d6d'];

// Producto de matrices 4×4 guardadas por filas.
function mult(A, B) {
  const C = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) { const a = A[i * 4 + k]; if (a) for (let j = 0; j < 4; j++) C[i * 4 + j] += a * B[k * 4 + j]; }
  return C;
}
function matrizDH(q, i) {
  const ct = Math.cos(q), st = Math.sin(q), ca = Math.cos(DH.alfa[i]), sa = Math.sin(DH.alfa[i]);
  return [ct, -st * ca, st * sa, DH.a[i] * ct, st, ct * ca, -ct * sa, DH.a[i] * st, 0, sa, ca, DH.d[i], 0, 0, 0, 1];
}
// Devuelve las siete transformaciones T0..T6 desde la base.
function marcos(q) {
  const T = [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]];
  for (let i = 0; i < 6; i++) T.push(mult(T[i], matrizDH(q[i], i)));
  return T;
}
const origen = (T) => [T[3], T[7], T[11]];
const ejeZ = (T) => [T[2], T[6], T[10]];
function puntoHerramienta(q) {
  const T = marcos(q)[6];
  const z = ejeZ(T);
  return [T[3] + z[0] * HERRAMIENTA, T[7] + z[1] * HERRAMIENTA, T[11] + z[2] * HERRAMIENTA];
}

const envolver = (q) => Math.atan2(Math.sin(q), Math.cos(q));

// Jacobiano geométrico 6×6 en el punto de agarre: para la articulación i, Jv = z(i−1) × (p − o(i−1)) y Jω = z(i−1).
function jacobiano(q) {
  const T = marcos(q);
  const z6 = ejeZ(T[6]);
  const p = origen(T[6]).map((v, k) => v + z6[k] * HERRAMIENTA);
  const J = Array.from({ length: 6 }, () => new Array(6).fill(0));
  for (let i = 0; i < 6; i++) {
    const z = ejeZ(T[i]);
    const o = origen(T[i]);
    const r = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const v = [z[1] * r[2] - z[2] * r[1], z[2] * r[0] - z[0] * r[2], z[0] * r[1] - z[1] * r[0]];
    for (let k = 0; k < 3; k++) { J[k][i] = v[k]; J[k + 3][i] = z[k]; }
  }
  return J;
}
function determinante(A) {
  const M = A.map((f) => [...f]);
  const n = M.length;
  let d = 1;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-15) return 0;
    if (p !== c) { [M[c], M[p]] = [M[p], M[c]]; d = -d; }
    d *= M[c][c];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k < n; k++) M[r][k] -= f * M[c][k]; }
  }
  return d;
}
// Índice de manipulabilidad de Yoshikawa: w = √det(J Jᵀ). Para J cuadrada, w = |det J|; vale 0 en una singularidad.
const manipulabilidad = (q) => Math.abs(determinante(jacobiano(q)));

// Error de la tarea: posición del punto de agarre y eje de la herramienta apuntando hacia abajo.
function errorTarea(q, p) {
  const T = marcos(q)[6];
  const z = ejeZ(T);
  const t = [T[3] + z[0] * HERRAMIENTA, T[7] + z[1] * HERRAMIENTA, T[11] + z[2] * HERRAMIENTA];
  // z × (0, 0, −1) mide la desalineación del eje de la herramienta.
  return [p[0] - t[0], p[1] - t[1], p[2] - t[2], 0.5 * -z[1], 0.5 * z[0], 0];
}

// Resuelve un sistema 6×6 por eliminación de Gauss con pivoteo parcial.
function resolver(A, b) {
  const n = b.length;
  const M = A.map((fila, i) => [...fila, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

// Cinemática inversa numérica por mínimos cuadrados amortiguados: Δq = Jᵀ (J Jᵀ + λ² I)⁻¹ e.
// La semilla fija la configuración (hombro y codo hacia arriba, muñeca hacia abajo).
function inversa(p, semilla) {
  let q = semilla ? [...semilla] : [Math.atan2(p[1], p[0]) + Math.PI, -120 * RAD, 100 * RAD, -70 * RAD, -90 * RAD, 0].map(envolver);
  const lambda2 = 0.02 ** 2;
  let e = errorTarea(q, p);
  for (let it = 0; it < 300; it++) {
    if (Math.hypot(...e) < 1e-5) break;
    const J = Array.from({ length: 6 }, () => new Array(6).fill(0));
    for (let j = 0; j < 6; j++) {
      const q2 = [...q];
      q2[j] += 1e-6;
      const e2 = errorTarea(q2, p);
      for (let i = 0; i < 6; i++) J[i][j] = (e[i] - e2[i]) / 1e-6;
    }
    const JJt = J.map((fi) => J.map((fj) => fi.reduce((s, v, k) => s + v * fj[k], 0)));
    for (let i = 0; i < 6; i++) JJt[i][i] += lambda2;
    const y = resolver(JJt, e);
    let dq = q.map((_, j) => J.reduce((s, fila, i) => s + fila[j] * y[i], 0));
    const m = Math.max(...dq.map(Math.abs));
    if (m > 0.2) dq = dq.map((v) => (v * 0.2) / m);
    q = q.map((v, j) => envolver(v + dq[j]));
    e = errorTarea(q, p);
  }
  return Math.hypot(...e.slice(0, 3)) < 1e-3 ? q : null;
}

// Elige, para cada articulación, la vuelta más cercana a la posición actual.
const cercano = (q, ref) => q.map((v, i) => ref[i] + envolver(v - ref[i]));

// Trayectoria articular de quinto orden, s(τ) = 10τ³ − 15τ⁴ + 6τ⁵, coordinada entre las seis articulaciones.
function planificar(q0, q1, wMax, aMax) {
  const delta = q1.map((q, i) => q - q0[i]);
  const T = Math.max(0.05, ...delta.map((d) => Math.max((1.875 * Math.abs(d)) / wMax, Math.sqrt((5.7735 * Math.abs(d)) / aMax))));
  return { q0, delta, T, t: 0 };
}
const perfil = (tau) => tau * tau * tau * (10 - 15 * tau + 6 * tau * tau);

/* ---------- Geometría de la celda ---------- */

const Z_CINTA = 0.05; // superficie de la cinta
const Z_PIEZA = 0.012; // media altura de la pieza
const Z_CONTENEDOR = 0.06; // altura a la que se suelta la pieza en un contenedor
const LARGO_CINTA = 0.75;
const DIST_EMPUJADOR = 0.28; // distancia del empujador antes del punto de toma
const SEPARACION = 0.07;
const PUNTOS_INICIALES = { toma: [0.26, 0.12], deposito: [-0.06, 0.32], descarte: [0.12, -0.30] };
let puntos = structuredClone(PUNTOS_INICIALES);
let fuentePuntos = 'mano';

function geometriaCinta() {
  const [x, y] = puntos.toma;
  const r = Math.hypot(x, y) || 1;
  const u = [x / r, y / r]; // la cinta llega desde afuera hacia la base
  const v = [-u[1], u[0]];
  const enS = (s) => [x + u[0] * (LARGO_CINTA - s), y + u[1] * (LARGO_CINTA - s)];
  const empujador = enS(LARGO_CINTA - DIST_EMPUJADOR);
  const rampa = [empujador[0] + v[0] * 0.13, empujador[1] + v[1] * 0.13];
  return { u, v, enS, empujador, rampa };
}

/* ---------- Estado ---------- */

let st;
let corriendo = false;
let modo = 'auto';
let reloj = 0;
const historiaAng = [];
const historiaProd = [];
let cacheIK = new Map();
const Q_INICIO = [-30 * RAD, -100 * RAD, 100 * RAD, -90 * RAD, -90 * RAD, 0];

function nuevoEstado() {
  return {
    t: 0,
    piezas: [],
    siguienteId: 1,
    proxima: 0,
    empujador: { pieza: null, fin: 0, ocupado: 0 },
    robot: { q: [...Q_INICIO], tarea: null, ocupado: 0, aviso: '' },
    cuenta: { llegadas: 0, depositadas: 0, descartadas: 0 },
    ciclos: { conforme: [], rechazada: [] },
    eventos: [],
  };
}

function params() {
  return {
    ta: Math.max(0.3, num('#p-ta')), p: Math.min(1, Math.max(0, num('#p-p'))), v: Math.max(0.01, num('#p-v')),
    modo: $('#p-modo').value, temp: Math.max(0.05, num('#p-temp')),
    w: num('#m-w') * RAD, a: num('#m-a') * RAD, g: Math.max(0, num('#m-g')), h: Math.max(0.02, num('#m-h')),
  };
}

function evento(tipo, pieza, detalle = '') {
  st.eventos.push({ t: st.t, tipo, pieza: pieza?.id ?? '', detalle });
  const li = document.createElement('li');
  li.textContent = `${st.t.toFixed(2).padStart(8)} s  ${tipo}${pieza ? ` · pieza ${pieza.id}` : ''}${detalle ? ` · ${detalle}` : ''}`;
  const lista = $('#eventos');
  lista.prepend(li);
  while (lista.children.length > 200) lista.lastChild.remove();
}

function ik(nombre, z) {
  const clave = `${nombre}:${z.toFixed(3)}`;
  if (!cacheIK.has(clave)) {
    const [x, y] = puntos[nombre];
    cacheIK.set(clave, inversa([x, y, z]));
  }
  return cacheIK.get(clave);
}

/* ---------- Simulación ---------- */

function paso(dt, p) {
  st.t += dt;
  const g = geometriaCinta();

  // Llegadas desde la Inspección de la línea, ya clasificadas.
  if (st.t >= st.proxima && !st.piezas.some((x) => x.s < SEPARACION)) {
    const pieza = { id: st.siguienteId++, s: 0, rechazada: Math.random() < p.p, estado: 'cinta' };
    st.piezas.push(pieza);
    st.cuenta.llegadas++;
    evento('llegada', pieza, pieza.rechazada ? 'rechazada en la Inspección' : 'conforme');
    st.proxima = st.t + p.ta * (0.9 + 0.2 * Math.random());
  }

  // Empujador.
  const emp = st.empujador;
  if (emp.pieza) {
    emp.ocupado += dt;
    if (st.t >= emp.fin) {
      emp.pieza.estado = 'descartada';
      st.cuenta.descartadas++;
      evento('pieza descartada por el empujador', emp.pieza);
      st.piezas = st.piezas.filter((x) => x !== emp.pieza);
      emp.pieza = null;
    }
  }

  // Cinta, de adelante hacia atrás.
  const sEmp = LARGO_CINTA - DIST_EMPUJADOR;
  let tope = Infinity;
  for (const pieza of st.piezas.filter((x) => x.estado === 'cinta').sort((a, b) => b.s - a.s)) {
    let limite = Math.min(LARGO_CINTA, tope - SEPARACION);
    const desviar = p.modo === 'empujador' && pieza.rechazada;
    if (desviar) limite = Math.min(limite, sEmp);
    pieza.s = Math.min(pieza.s + p.v * dt, Math.max(pieza.s, limite));
    if (desviar && pieza.s >= sEmp - 1e-9 && !emp.pieza) {
      emp.pieza = pieza;
      emp.fin = st.t + p.temp;
      pieza.estado = 'empujada';
      evento('empujador activado', pieza);
    }
    if (pieza.estado === 'cinta' && pieza.s >= LARGO_CINTA - 1e-9 && !pieza.enToma) { pieza.enToma = true; evento('pieza en el punto de toma', pieza); }
    tope = pieza.s;
  }
  if (emp.pieza) tope = Math.min(tope, emp.pieza.s);

  pasoRobot(dt, p, g);
}

function pasoRobot(dt, p, g) {
  const r = st.robot;
  if (!r.tarea) {
    const pieza = st.piezas.find((x) => x.enToma && x.estado === 'cinta');
    if (!pieza) return;
    const destino = pieza.rechazada ? 'descarte' : 'deposito';
    const zToma = Z_CINTA + Z_PIEZA;
    const plan = [
      ['aproximación', ik('toma', zToma + p.h)], ['aproximación', ik('toma', zToma)], ['agarre', null],
      ['traslado', ik('toma', zToma + p.h)], ['traslado', ik(destino, Z_CONTENEDOR + p.h)], ['traslado', ik(destino, Z_CONTENEDOR)],
      ['soltar', null], ['retirada', ik(destino, Z_CONTENEDOR + p.h)],
    ];
    if (plan.some(([n, q], i) => n !== 'agarre' && n !== 'soltar' && !q)) {
      const aviso = `posición fuera del alcance del robot (toma o ${destino})`;
      if (r.aviso !== aviso) { r.aviso = aviso; evento(aviso); }
      return;
    }
    r.aviso = '';
    pieza.estado = 'robot';
    r.tarea = { pieza, destino, plan, i: -1, inicio: st.t, tramos: {}, seg: null };
    evento('robot inicia el ciclo', pieza, `destino ${destino === 'deposito' ? 'depósito' : 'descarte'}`);
  }
  const tarea = r.tarea;
  r.ocupado += dt;
  const nombreSeg = tarea.i >= 0 ? tarea.plan[tarea.i][0] : null;
  if (nombreSeg) tarea.tramos[nombreSeg] = (tarea.tramos[nombreSeg] || 0) + dt;
  if (tarea.seg) {
    const s = tarea.seg;
    s.t += dt;
    if (s.mov) {
      const tau = Math.min(1, s.t / s.mov.T);
      r.q = s.mov.q0.map((q, i) => q + s.mov.delta[i] * perfil(tau));
      if (tau < 1) return;
    } else if (s.t < p.g) return;
    if (nombreSeg === 'agarre') { tarea.agarrada = true; evento('agarre', tarea.pieza); }
    if (nombreSeg === 'soltar') {
      tarea.agarrada = false;
      const pieza = tarea.pieza;
      if (tarea.destino === 'deposito') st.cuenta.depositadas++; else st.cuenta.descartadas++;
      pieza.estado = 'depositada';
      evento('pieza soltada', pieza, tarea.destino === 'deposito' ? 'depósito' : 'descarte por el robot');
      st.piezas = st.piezas.filter((x) => x !== pieza);
    }
  }
  tarea.i++;
  if (tarea.i >= tarea.plan.length) {
    const ciclo = st.t - tarea.inicio;
    st.ciclos[tarea.pieza.rechazada ? 'rechazada' : 'conforme'].push({ ciclo, ...tarea.tramos });
    evento('fin del ciclo del robot', tarea.pieza, `${ciclo.toFixed(2)} s`);
    r.tarea = null;
    return;
  }
  const [, qObj] = tarea.plan[tarea.i];
  tarea.seg = { t: 0, mov: qObj ? planificar(r.q, cercano(qObj, r.q), p.w, p.a) : null };
}

/* ---------- Escena 3D ---------- */

const contenedor = $('#vista3d');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
contenedor.appendChild(renderer.domElement);
const escena = new THREE.Scene();
escena.background = new THREE.Color(0x0b0f14);
const camara = new THREE.PerspectiveCamera(40, 1, 0.01, 20);
camara.position.set(0.8, 0.8, 1.0);
const controles = new OrbitControls(camara, renderer.domElement);
controles.target.set(0.12, 0.08, -0.05);
controles.enableDamping = true;
controles.maxPolarAngle = Math.PI * 0.48;
escena.add(new THREE.HemisphereLight(0xdde8ff, 0x1a1f26, 1.5));
const sol = new THREE.DirectionalLight(0xffffff, 1.6);
sol.position.set(2, 4, 2);
escena.add(sol);

// Todo se construye en coordenadas de la celda (z hacia arriba) dentro de un grupo girado.
const celda = new THREE.Group();
celda.rotation.x = -Math.PI / 2;
escena.add(celda);

const mesa = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 0.04), new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.9 }));
mesa.position.set(0.15, 0, -0.02);
celda.add(mesa);
const rejilla = new THREE.GridHelper(1.8, 18, 0x2c3846, 0x222c38);
rejilla.rotation.x = Math.PI / 2;
rejilla.position.set(0.15, 0, 0.001);
celda.add(rejilla);

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2, ...extra });
const matGris = mat(0xd5d9de);
const matAzul = mat(0x3a7bd5);
const Y = new THREE.Vector3(0, 1, 0);

function cilindroEntre(mesh, a, b) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const d = vb.clone().sub(va);
  const L = d.length();
  mesh.visible = L > 1e-4;
  if (!mesh.visible) return;
  mesh.position.copy(va).add(vb).multiplyScalar(0.5);
  mesh.scale.set(1, L, 1);
  mesh.quaternion.setFromUnitVectors(Y, d.normalize());
}

// Robot: carcasas de las articulaciones orientadas según su eje y eslabones entre los orígenes de los marcos.
const robot = new THREE.Group();
celda.add(robot);
const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.03, 32), matGris);
pedestal.rotation.x = Math.PI / 2;
pedestal.position.z = 0.015;
robot.add(pedestal);
const RADIOS = [0.045, 0.045, 0.038, 0.032, 0.032, 0.032];
const carcasas = RADIOS.map((r) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, r * 2.4, 32), matAzul);
  robot.add(m);
  return m;
});
const eslabones = [0.04, 0.035, 0.03, 0.028, 0.028, 0.026].map((r) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 24), matGris);
  robot.add(m);
  return m;
});
const pinza = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 1, 16), mat(0x444c56));
const dedos = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.035, 0.03), mat(0x2b3138)); robot.add(m); return m; });
robot.add(pinza);

function actualizarRobot(q, abierta) {
  const T = marcos(q);
  for (let i = 0; i < 6; i++) {
    const o = origen(T[i]);
    const z = ejeZ(T[i]);
    carcasas[i].position.set(...o);
    carcasas[i].quaternion.setFromUnitVectors(Y, new THREE.Vector3(...z));
    cilindroEntre(eslabones[i], o, origen(T[i + 1]));
  }
  const o6 = origen(T[6]);
  const z6 = ejeZ(T[6]);
  const x6 = [T[6][0], T[6][4], T[6][8]];
  const tcp = o6.map((v, k) => v + z6[k] * HERRAMIENTA);
  cilindroEntre(pinza, o6, o6.map((v, k) => v + z6[k] * (HERRAMIENTA - 0.02)));
  const ab = abierta ? 0.03 : 0.016;
  dedos.forEach((d, k) => {
    const s = k ? 1 : -1;
    d.position.set(...tcp.map((v, j) => v - z6[j] * 0.0 + x6[j] * s * ab));
    d.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x6), new THREE.Vector3(...z6).cross(new THREE.Vector3(...x6)), new THREE.Vector3(...z6)));
  });
  return tcp;
}

// Cinta, empujador, rampa de descarte y contenedores.
const cinta = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, Z_CINTA), mat(0x1c2632));
celda.add(cinta);
const empujador = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.03), mat(0xffb400));
celda.add(empujador);
const rampa = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.02), mat(0x5a2b2b));
celda.add(rampa);
const marcas = {};
const COLOR_PUNTO = { toma: 0x3fa3ff, deposito: 0x2fc27a, descarte: 0xff4d4d };
for (const nombre of ['toma', 'deposito', 'descarte']) {
  const g = new THREE.Group();
  const disco = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.004, 32), new THREE.MeshStandardMaterial({ color: COLOR_PUNTO[nombre], transparent: true, opacity: 0.55 }));
  disco.rotation.x = Math.PI / 2;
  disco.position.z = 0.003;
  disco.userData.punto = nombre;
  g.add(disco);
  if (nombre !== 'toma') {
    const caja = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.05), new THREE.MeshStandardMaterial({ color: COLOR_PUNTO[nombre], transparent: true, opacity: 0.25 }));
    caja.position.z = 0.025;
    caja.userData.punto = nombre;
    g.add(caja);
  }
  celda.add(g);
  marcas[nombre] = g;
}
const geoPieza = new THREE.CylinderGeometry(0.022, 0.022, 2 * Z_PIEZA, 24);
const matConforme = mat(0xcfd5dc);
const matRechazo = mat(0xd9534f);
const mallasPieza = new Map();
const pilas = { deposito: [], descarte: [] };

function actualizarGeometria() {
  const g = geometriaCinta();
  const a = g.enS(0);
  const b = g.enS(LARGO_CINTA + 0.04);
  cinta.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Z_CINTA / 2);
  cinta.scale.set(Math.hypot(b[0] - a[0], b[1] - a[1]), 1, 1);
  cinta.rotation.z = Math.atan2(g.u[1], g.u[0]);
  rampa.position.set(g.rampa[0], g.rampa[1], 0.01);
  rampa.rotation.z = cinta.rotation.z;
  const usaEmpujador = params().modo === 'empujador';
  rampa.visible = empujador.visible = usaEmpujador;
  marcas.descarte.visible = !usaEmpujador;
  for (const [n, m] of Object.entries(marcas)) m.position.set(puntos[n][0], puntos[n][1], 0);
  $('#pos-texto').textContent = Object.entries(puntos).map(([n, [x, y]]) => `${n === 'deposito' ? 'depósito' : n} (${x.toFixed(3)}, ${y.toFixed(3)}) m · r = ${Math.hypot(x, y).toFixed(3)} m`).join(' · ');
}

function dibujar3D(tcp) {
  const g = geometriaCinta();
  const vivas = new Set();
  for (const pieza of st.piezas) {
    let malla = mallasPieza.get(pieza.id);
    if (!malla) {
      malla = new THREE.Mesh(geoPieza, pieza.rechazada ? matRechazo : matConforme);
      malla.rotation.x = Math.PI / 2;
      celda.add(malla);
      mallasPieza.set(pieza.id, malla);
    }
    vivas.add(pieza.id);
    if (pieza.estado === 'robot' && st.robot.tarea?.agarrada) malla.position.set(tcp[0], tcp[1], tcp[2] - Z_PIEZA * 0.2);
    else if (pieza.estado === 'empujada') {
      const f = Math.min(1, Math.max(0, 1 - (st.empujador.fin - st.t) / params().temp) * 2);
      const [x, y] = g.enS(pieza.s);
      malla.position.set(x + g.v[0] * 0.13 * f, y + g.v[1] * 0.13 * f, Z_CINTA + Z_PIEZA - 0.04 * f);
    } else { const [x, y] = g.enS(pieza.s); malla.position.set(x, y, Z_CINTA + Z_PIEZA); }
  }
  for (const [id, malla] of mallasPieza) if (!vivas.has(id)) { celda.remove(malla); mallasPieza.delete(id); }
  // Empujador: se extiende mientras actúa.
  const f = st.empujador.pieza ? Math.sin(Math.PI * Math.min(1, 1 - (st.empujador.fin - st.t) / params().temp)) : 0;
  const [ex, ey] = g.empujador;
  empujador.position.set(ex - g.v[0] * (0.07 - 0.06 * f), ey - g.v[1] * (0.07 - 0.06 * f), Z_CINTA + 0.015);
  empujador.rotation.z = Math.atan2(g.u[1], g.u[0]);
}

/* ---------- Arrastre de las marcas ---------- */

const rayo = new THREE.Raycaster();
const plano = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let arrastrando = null;
function ndc(e) {
  const r = renderer.domElement.getBoundingClientRect();
  return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
}
renderer.domElement.addEventListener('pointerdown', (e) => {
  rayo.setFromCamera(ndc(e), camara);
  const hit = rayo.intersectObjects(Object.values(marcas).flatMap((g) => g.children), false).find((h) => h.object.parent.visible);
  if (hit) { arrastrando = hit.object.userData.punto; controles.enabled = false; }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!arrastrando) return;
  rayo.setFromCamera(ndc(e), camara);
  const p = new THREE.Vector3();
  if (!rayo.ray.intersectPlane(plano, p)) return;
  // Mundo (x, y, z) → celda (x, −z) porque la celda está girada −90° en torno a x.
  fijarPunto(arrastrando, [p.x, -p.z], 'mano');
});
window.addEventListener('pointerup', () => { arrastrando = null; controles.enabled = true; });

function fijarPunto(nombre, xy, fuente) {
  puntos[nombre] = xy.map((v) => +v.toFixed(4));
  fuentePuntos = fuente;
  cacheIK = new Map();
  $('#fuente-pos').textContent = fuente === 'mesa' ? '· tomadas de las etiquetas de la mesa' : '· definidas a mano';
  actualizarGeometria();
}

// Posiciones que envía la página de grupos desde el tópico de la mesa del profesor.
window.addEventListener('message', (e) => {
  const m = e.data;
  if (m?.tipo !== 'celda-tags' || !$('#usar-mesa').checked || !m.puntos) return;
  for (const n of ['toma', 'deposito', 'descarte']) if (Array.isArray(m.puntos[n])) fijarPunto(n, m.puntos[n], 'mesa');
});

/* ---------- Gráficos e indicadores ---------- */

function grafico(lienzoG, series, { tMin, tMax, yMin, yMax, unidad }) {
  const g = lienzoG.getContext('2d');
  const W = lienzoG.width, H = lienzoG.height;
  const m = { l: 48, r: 12, t: 10, b: 22 };
  g.clearRect(0, 0, W, H);
  g.strokeStyle = '#223040'; g.fillStyle = '#7b8a9b'; g.font = '11px system-ui'; g.lineWidth = 1;
  const X = (t) => m.l + ((t - tMin) / Math.max(1e-9, tMax - tMin)) * (W - m.l - m.r);
  const Yp = (v) => H - m.b - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * (H - m.t - m.b);
  for (let k = 0; k <= 4; k++) {
    const v = yMin + (k * (yMax - yMin)) / 4;
    g.beginPath(); g.moveTo(m.l, Yp(v)); g.lineTo(W - m.r, Yp(v)); g.stroke();
    g.textAlign = 'right'; g.fillText(`${Math.round(v)}${unidad}`, m.l - 6, Yp(v) + 4);
  }
  g.textAlign = 'center';
  for (let k = 0; k <= 5; k++) { const t = tMin + (k * (tMax - tMin)) / 5; g.fillText(`${t.toFixed(0)} s`, X(t), H - 6); }
  for (const s of series) {
    g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath();
    s.puntos.forEach(([t, v], i) => (i ? g.lineTo(X(t), Yp(v)) : g.moveTo(X(t), Yp(v))));
    g.stroke();
  }
}

const f2 = (x, d = 2) => (Number.isFinite(x) ? x.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const media = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

function indicadores(p) {
  const c = st.cuenta;
  const min = st.t / 60;
  $('#k-th').textContent = st.t > 10 ? f2((c.depositadas + c.descartadas) / min) : '–';
  const cc = st.ciclos.conforme.map((x) => x.ciclo);
  const cr = st.ciclos.rechazada.map((x) => x.ciclo);
  // Tiempo medio que el robot dedica a cada pieza que llega.
  const porPieza = p.modo === 'empujador' ? (1 - p.p) * media(cc) : (1 - p.p) * media(cc) + p.p * (cr.length ? media(cr) : media(cc));
  const capRobot = 60 / porPieza;
  $('#k-cap').textContent = f2(capRobot);
  $('#k-urob').textContent = st.t > 0 ? f2(st.robot.ocupado / st.t) : '–';
  $('#k-uemp').textContent = p.modo === 'empujador' && st.t > 0 ? f2(st.empujador.ocupado / st.t) : '–';
  $('#k-t').textContent = `${st.t.toFixed(0)} s`;
  $('#k-wip').textContent = String(st.piezas.length);
  const cap = { llegadas: 60 / p.ta, robot: capRobot };
  if (p.modo === 'empujador' && p.p > 0) cap.empujador = 60 / (p.p * p.temp);
  const [cuello, v] = Object.entries(cap).filter(([, x]) => Number.isFinite(x)).sort((a, b) => a[1] - b[1])[0] || ['–', NaN];
  $('#k-cuello').textContent = `${cuello} (${f2(v, 1)} piezas/min)`;
  const tramos = ['aproximación', 'agarre', 'traslado', 'soltar', 'retirada', 'ciclo'];
  $('#tabla-tiempos').innerHTML = tramos.map((t) => `<tr><td>${t === 'ciclo' ? '<b>ciclo completo</b>' : t}</td><td>${f2(media(st.ciclos.conforme.map((x) => x[t] ?? 0)))}</td><td>${f2(media(st.ciclos.rechazada.map((x) => x[t] ?? 0)))}</td></tr>`).join('');
}

function dibujarGraficos() {
  const ha = historiaAng.filter((f) => f[0] >= reloj - 20);
  grafico($('#graf-ang'), COLORES_ART.map((color, j) => ({ color, puntos: ha.map((f) => [f[0], f[j + 1]]) })),
    { tMin: Math.max(0, reloj - 20), tMax: Math.max(20, reloj), yMin: -360, yMax: 360, unidad: '°' });
  const hw = ha.filter((f) => Number.isFinite(f.w));
  grafico($('#graf-w'), [{ color: '#7fc4ff', puntos: hw.map((f) => [f[0], f.w]) }],
    { tMin: Math.max(0, reloj - 20), tMax: Math.max(20, reloj), yMin: 0, yMax: Math.max(1, ...hw.map((f) => f.w)) * 1.15, unidad: '' });
  const hp = historiaProd;
  if (hp.length) {
    const yMax = Math.max(5, ...hp.map((f) => f[3])) * 1.1;
    grafico($('#graf-prod'), [['#2fc27a', 1], ['#ff4d4d', 2], ['#8794a4', 3]].map(([color, k]) => ({ color, puntos: hp.map((f) => [f[0], f[k]]) })),
      { tMin: 0, tMax: Math.max(10, hp[hp.length - 1][0]), yMin: 0, yMax, unidad: '' });
  }
}

/* ---------- Articulaciones ---------- */

$('#leyenda-ang').innerHTML = NOMBRES_ART.map((n, j) => `<span><i style="background:${COLORES_ART[j]}"></i>q${j + 1} ${n}</span>`).join('');
$('#articulaciones').innerHTML = NOMBRES_ART.map((n, j) =>
  `<label for="q${j}" title="${n}">q${j + 1}</label><input id="q${j}" type="range" min="-360" max="360" step="0.5"><output id="oq${j}"></output>`).join('');
for (let j = 0; j < 6; j++) {
  $(`#q${j}`).addEventListener('input', () => {
    if (modo !== 'manual') return;
    st.robot.objetivo = st.robot.objetivo || [...st.robot.q];
    st.robot.objetivo[j] = num(`#q${j}`) * RAD;
  });
}

/* ---------- Bucle ---------- */

let previo = performance.now();
let ultimaMuestra = -1;
function cuadro(ahora) {
  const real = Math.min(0.1, (ahora - previo) / 1000);
  previo = ahora;
  const p = params();
  if (modo === 'auto' && corriendo) {
    const total = real * Number($('#velocidad').value);
    const n = Math.ceil(total / 0.02);
    for (let k = 0; k < n; k++) paso(total / n, p);
    reloj += total;
    if (st.t - ultimaMuestra >= 0.5) {
      ultimaMuestra = st.t;
      historiaProd.push([st.t, st.cuenta.depositadas, st.cuenta.descartadas, st.cuenta.llegadas]);
    }
  } else if (modo === 'manual' && st.robot.objetivo) {
    const pasoMax = p.w * real;
    st.robot.q = st.robot.q.map((q, i) => q + Math.max(-pasoMax, Math.min(pasoMax, st.robot.objetivo[i] - q)));
    reloj += real;
  }
  if ((modo === 'auto' && corriendo) || modo === 'manual') {
    historiaAng.push([reloj, ...st.robot.q.map((q) => q / RAD)]);
    while (historiaAng.length && historiaAng[0][0] < reloj - 21) historiaAng.shift();
  }
  for (let j = 0; j < 6; j++) {
    if (modo === 'auto') $(`#q${j}`).value = (st.robot.q[j] / RAD).toFixed(1);
    $(`#oq${j}`).textContent = `${(st.robot.q[j] / RAD).toFixed(1)}°`;
  }
  const tcp = actualizarRobot(st.robot.q, !st.robot.tarea?.agarrada);
  const wMan = manipulabilidad(st.robot.q);
  $('#m-efector').textContent = `Punto de agarre (${tcp.map((v) => v.toFixed(3)).join(', ')}) m${st.robot.aviso ? ` · ${st.robot.aviso}` : ''}`;
  $('#k-w').textContent = (wMan * 1000).toLocaleString('es-CL', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  $('#k-w').style.color = wMan < 0.0005 ? 'var(--mal)' : '';
  if (historiaAng.length) historiaAng[historiaAng.length - 1].w = wMan * 1000;
  dibujar3D(tcp);
  dibujarGraficos();
  indicadores(p);
  const w = contenedor.clientWidth, h = contenedor.clientHeight;
  if (renderer.domElement.width !== Math.floor(w * renderer.getPixelRatio())) { renderer.setSize(w, h); camara.aspect = w / h; camara.updateProjectionMatrix(); }
  controles.update();
  renderer.render(escena, camara);
  requestAnimationFrame(cuadro);
}

/* ---------- Controles ---------- */

function reiniciar() {
  st = nuevoEstado();
  historiaAng.length = 0;
  historiaProd.length = 0;
  ultimaMuestra = -1;
  reloj = 0;
  $('#eventos').innerHTML = '';
  for (const [, m] of mallasPieza) celda.remove(m);
  mallasPieza.clear();
}
function cambiarModo(nuevo) {
  modo = nuevo;
  document.querySelectorAll('.modo button').forEach((b) => b.classList.toggle('activo', b.dataset.modo === modo));
  for (let j = 0; j < 6; j++) $(`#q${j}`).disabled = modo !== 'manual';
  if (modo === 'manual') {
    corriendo = false;
    $('#btn-correr').textContent = 'Iniciar';
    st.robot.objetivo = [...st.robot.q];
  } else {
    st.robot.objetivo = null;
    // Si se interrumpió un ciclo, la pieza vuelve al punto de toma y el ciclo se repite.
    const t = st.robot.tarea;
    if (t) { t.pieza.estado = 'cinta'; t.pieza.s = LARGO_CINTA; st.robot.tarea = null; }
  }
}
document.querySelectorAll('.modo button').forEach((b) => b.addEventListener('click', () => cambiarModo(b.dataset.modo)));
$('#btn-correr').addEventListener('click', () => {
  if (modo !== 'auto') cambiarModo('auto');
  corriendo = !corriendo;
  $('#btn-correr').textContent = corriendo ? 'Pausar' : 'Iniciar';
});
$('#btn-reiniciar').addEventListener('click', reiniciar);
$('#p-modo').addEventListener('change', actualizarGeometria);
for (const id of ['#m-h']) $(id).addEventListener('change', () => { cacheIK = new Map(); });
$('#btn-csv').addEventListener('click', () => {
  const p = params();
  const cab = `# modo=${p.modo} ta=${p.ta} p=${p.p} v=${p.v} temp=${p.temp} wmax=${num('#m-w')} amax=${num('#m-a')} g=${p.g} h=${p.h} puntos=${JSON.stringify(puntos)}\n`;
  const filas = ['t_s,evento,pieza,detalle', ...st.eventos.map((e) => `${e.t.toFixed(3)},${e.tipo},${e.pieza},"${String(e.detalle).replace(/"/g, '""')}"`)];
  const blob = new Blob([cab + filas.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `celda_robotizada_${Date.now().toString(36)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

reiniciar();
cambiarModo('auto');
actualizarGeometria();
requestAnimationFrame(cuadro);
window.celdaRobot = { get st() { return st; }, inversa, jacobiano, manipulabilidad, puntoHerramienta, marcos, fijarPunto, get puntos() { return puntos; } };
