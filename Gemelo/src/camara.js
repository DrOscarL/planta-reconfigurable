// Detector de AprilTags en el navegador (página del maestro). Reemplaza a "Detector Tags" en Python:
// lee la cámara con getUserMedia, detecta los tags tag36h11 con OpenCV.js (módulo aruco), deduce la
// grilla a partir de los propios cubos (sin calibración: ver disposicionRelativa en calibracion.js)
// y publica la disposición en {prefijo}/topologia (retenido), con el mismo formato y la misma regla
// de estabilidad (0,8 s) que publicador_mqtt.py.

import { ESTACIONES, MATRIZ } from './estaciones.js';
import { disposicionRelativa } from './calibracion.js';

const g = window.gemelo;
const $ = (s) => document.querySelector(s);
const ESTABLE_MS = 800;
const PERIODO_MS = 150; // una detección cada 150 ms (~6 por segundo)
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

const video = document.createElement('video');
video.muted = true;
video.playsInline = true;
const lienzo = $('#cam-lienzo');
const ctx = lienzo.getContext('2d');
const captura = document.createElement('canvas');
const ctxCaptura = captura.getContext('2d', { willReadFrequently: true });

let cv = null;
let detector = null;
let flujo = null;
let ultimas = [];
let candidata = '';
let desde = 0;
let publicada = '';
let temporizador = null;

const estado = (texto) => { $('#cam-estado').textContent = texto; };

/* ---------- OpenCV.js ---------- */

function cargarOpenCV() {
  if (cv) return Promise.resolve(true);
  estado('Cargando OpenCV.js (unos 10 MB, solo la primera vez)…');
  return new Promise((resolver, rechazar) => {
    const s = document.createElement('script');
    s.src = 'vendor/opencv.js';
    s.async = true;
    s.onerror = () => rechazar(new Error('No se pudo cargar vendor/opencv.js'));
    s.onload = () => {
      const listo = (m) => {
        cv = m;
        const params = new cv.aruco_DetectorParameters();
        const refinar = new cv.aruco_RefineParameters(10, 3, true);
        detector = new cv.aruco_ArucoDetector(cv.getPredefinedDictionary(cv.DICT_APRILTAG_36h11), params, refinar);
        resolver(true); // no resolver con cv: el módulo de OpenCV tiene un método then y la promesa no terminaría nunca
      };
      // OpenCV.js termina de iniciar su WebAssembly después de cargar el script: se espera a que
      // aparezcan las clases que se usan.
      const inicio = Date.now();
      const revisar = setInterval(() => {
        const m = window.cv;
        if (m?.Mat && m.aruco_ArucoDetector) { clearInterval(revisar); listo(m); }
        else if (Date.now() - inicio > 60000) { clearInterval(revisar); rechazar(new Error('OpenCV.js no terminó de iniciar')); }
      }, 100);
    };
    document.head.append(s);
  });
}

/* ---------- Cámara ---------- */

async function listarCamaras() {
  const dispositivos = await navigator.mediaDevices.enumerateDevices();
  const camaras = dispositivos.filter((d) => d.kind === 'videoinput');
  const elegida = leer('camara:dispositivo', '');
  $('#cam-dispositivo').innerHTML = camaras.map((d, i) =>
    `<option value="${d.deviceId}" ${d.deviceId === elegida ? 'selected' : ''}>${d.label || `Cámara ${i + 1}`}</option>`).join('');
}

async function encender() {
  try {
    await cargarOpenCV();
    apagar();
    const id = $('#cam-dispositivo').value;
    flujo = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: id ? { exact: id } : undefined, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
    });
    await listarCamaras(); // con permiso concedido aparecen los nombres de las cámaras
    const real = flujo.getVideoTracks()[0]?.getSettings().deviceId;
    if (real) { $('#cam-dispositivo').value = real; guardar('camara:dispositivo', real); }
    video.srcObject = flujo;
    await video.play();
    captura.width = lienzo.width = video.videoWidth;
    captura.height = lienzo.height = video.videoHeight;
    estado('Cámara activa · pon las etiquetas juntas y alineadas entre sí, con la parte superior de cada una hacia atrás');
    $('#cam-encender').textContent = 'Apagar cámara';
    temporizador = setInterval(cuadro, PERIODO_MS);
  } catch (error) {
    estado(`No se pudo abrir la cámara: ${error.message}. Revisa que ningún otro programa la esté usando.`);
  }
}

function apagar() {
  clearInterval(temporizador);
  temporizador = null;
  flujo?.getTracks().forEach((t) => t.stop());
  flujo = null;
  $('#cam-encender').textContent = 'Activar cámara';
}

/* ---------- Detección ---------- */

function detectar(imagen) {
  const mat = cv.matFromImageData(imagen);
  const gris = new cv.Mat();
  cv.cvtColor(mat, gris, cv.COLOR_RGBA2GRAY);
  const esquinas = new cv.MatVector();
  const ids = new cv.Mat();
  const rechazados = new cv.MatVector();
  const salida = [];
  try {
    detector.detectMarkers(gris, esquinas, ids, rechazados);
    for (let i = 0; i < ids.rows; i++) {
      const c = esquinas.get(i).data32F;
      const e = [[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], [c[6], c[7]]];
      salida.push({ id: ids.data32S[i], esquinas: e, lado: Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]) });
    }
  } finally {
    [mat, gris, esquinas, ids, rechazados].forEach((m) => m.delete());
  }
  return salida;
}

function cuadro() {
  if (!flujo || video.readyState < 2) return;
  ctxCaptura.drawImage(video, 0, 0);
  const imagen = ctxCaptura.getImageData(0, 0, captura.width, captura.height);
  ultimas = detectar(imagen);
  ctx.putImageData(imagen, 0, 0);
  publicarCeldaRobot(ultimas);
  const res = disposicionRelativa(ultimas, { cols: MATRIZ.cols, rows: MATRIZ.rows, rotacion: Number($('#cam-rotacion').value) });
  dibujar(res);
  if (res.problema) { estado(`No se publica: ${res.problema}`); candidata = ''; return; }
  if ($('#cam-publicar').checked) publicarSiEstable(res);
  if (res.desalineados.length) $('#cam-aviso').textContent = `Revisa la alineación de los cubos ${res.desalineados.join(', ')} (celda naranja)`;
  else $('#cam-aviso').textContent = '';
}

function publicarSiEstable(res) {
  const actual = res.estaciones;
  const clave = JSON.stringify(actual);
  const ahora = performance.now();
  if (clave !== candidata) { candidata = clave; desde = ahora; return; }
  if (clave === publicada || ahora - desde < ESTABLE_MS) return;
  if (typeof window.camaraDestino === 'function') {
    // Página de grupos: la disposición se aplica a la planta virtual local, sin publicar nada.
    window.camaraDestino(actual);
  } else {
    if (!g?.enlace?.conectado()) return;
    g.enlace.publicar('topologia', { fuente: 'camara', t: +(Date.now() / 1000).toFixed(2), estaciones: actual }, true);
  }
  publicada = clave;
  const resumen = actual.map((e) => `${e.id}:F${e.row + 1}C${e.col + 1}/${e.rotation}`).join(' ');
  estado(`Disposición ${window.camaraDestino ? 'aplicada' : 'publicada'} (${actual.length} estaciones) · ${resumen}`);
}

/* ---------- Dibujo ---------- */

function linea(a, b) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
}

function poligono(puntos, color, ancho) {
  ctx.strokeStyle = color;
  ctx.lineWidth = ancho;
  ctx.beginPath();
  puntos.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.stroke();
}

function dibujar(res) {
  const porId = new Map(res.estaciones.map((e) => [e.id, e]));
  // Celda que el sistema asignó a cada cubo (amarilla, o naranja si el cubo está desalineado).
  for (const c of res.celdas) poligono(c.esquinas, res.desalineados.includes(c.id) ? '#ff7a00' : '#ffc400', 2);
  for (const d of ultimas) {
    const e = d.esquinas;
    poligono(e, '#3fa3ff', 3);
    // Rojo: borde superior del tag impreso (la parte trasera del cubo); el frente es el lado opuesto.
    ctx.strokeStyle = '#ff2d2d';
    ctx.lineWidth = 4;
    linea(e[0], e[1]);
    const centro = e.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
    const x = porId.get(d.id);
    const nombre = ESTACIONES[d.id]?.nombre ?? 'sin asignar';
    const texto = x ? `${d.id} ${nombre} · F${x.row + 1} C${x.col + 1} · ${x.rotation}°` : `${d.id} ${nombre}`;
    ctx.font = 'bold 15px system-ui';
    const ancho = ctx.measureText(texto).width;
    ctx.fillStyle = 'rgba(8, 20, 35, 0.85)';
    ctx.fillRect(centro[0] - ancho / 2 - 6, centro[1] + d.lado * 0.55, ancho + 12, 24);
    ctx.fillStyle = '#7fc4ff';
    ctx.fillText(texto, centro[0] - ancho / 2, centro[1] + d.lado * 0.55 + 17);
  }
  $('#cam-cuenta').textContent = `${ultimas.length} tags`;
}

$('#cam-encender').addEventListener('click', () => (flujo ? (apagar(), estado('Cámara apagada')) : encender()));
$('#cam-dispositivo').addEventListener('change', () => { guardar('camara:dispositivo', $('#cam-dispositivo').value); if (flujo) encender(); });
$('#cam-rotacion').value = String(leer('camara:rotacion', 0));
$('#cam-rotacion').addEventListener('change', () => { guardar('camara:rotacion', Number($('#cam-rotacion').value)); publicada = ''; });
$('#cam-publicar').addEventListener('change', () => { publicada = ''; });
if (navigator.mediaDevices?.enumerateDevices) listarCamaras().catch(() => {});
else estado('Este navegador no permite usar la cámara (se necesita https o localhost)');
window.camara = { cargarOpenCV, encender, apagar, cuadro, detectar, get ultimas() { return ultimas; } };

/* ---------- Celda robotizada: etiquetas 9 (base), 10 (toma), 11 (depósito) y 12 (descarte) ---------- */
// El factor de escala convierte la mesa en una maqueta de la celda (×1,5: 68 × 46 cm equivalen a 1,0 × 0,7 m). La etiqueta 9 fija el sistema de coordenadas: origen en su centro, x hacia su borde derecho e y hacia el borde
// con el nombre. Con la cámara mirando desde arriba basta una transformación de semejanza: la escala sale del lado
// medio de todas las etiquetas (miden lo mismo) y la orientación, de los bordes de la etiqueta 9.
// Lado del cuadrado negro impreso y factor de escala mesa → celda: se leen de la página del maestro.
const ladoEtiqueta = () => Math.max(0.005, Number(document.querySelector('#cel-lado')?.value || 3.85) / 100);
const escalaCelda = () => Math.max(0.1, Number(document.querySelector('#cel-escala')?.value || 1.5));
const NOMBRES_ROBOT = { 10: 'toma', 11: 'deposito', 12: 'descarte' };
let ultimaCelda = '';
let ultimaCeldaMs = 0;

const resta = (a, b) => [a[0] - b[0], a[1] - b[1]];
const suma = (a, b) => [a[0] + b[0], a[1] + b[1]];
const unitario = (v) => { const n = Math.hypot(...v) || 1; return [v[0] / n, v[1] / n]; };
const centroDe = (e) => e.reduce((s, q) => [s[0] + q[0] / 4, s[1] + q[1] / 4], [0, 0]);
const ladoMedio = (e) => [0, 1, 2, 3].reduce((s, k) => s + Math.hypot(...resta(e[(k + 1) % 4], e[k])), 0) / 4;

function publicarCeldaRobot(detecciones) {
  const base = detecciones.find((d) => d.id === 9);
  const otras = detecciones.filter((d) => NOMBRES_ROBOT[d.id]);
  if (!base || !otras.length) return;
  const e = base.esquinas; // orden: superior izquierda, superior derecha, inferior derecha, inferior izquierda
  const ex = unitario(suma(resta(e[1], e[0]), resta(e[2], e[3])));
  const ey = unitario(suma(resta(e[0], e[3]), resta(e[1], e[2])));
  const escala = escalaCelda() * ladoEtiqueta() / ([base, ...otras].reduce((s, d) => s + ladoMedio(d.esquinas), 0) / (otras.length + 1));
  const c0 = centroDe(e);
  const puntos = {};
  for (const d of otras) {
    const v = resta(centroDe(d.esquinas), c0);
    puntos[NOMBRES_ROBOT[d.id]] = [escala * (v[0] * ex[0] + v[1] * ex[1]), escala * (v[0] * ey[0] + v[1] * ey[1])].map((x) => +x.toFixed(3));
  }
  const nota = document.querySelector('#cam-celda');
  if (nota) nota.textContent = `Celda robotizada · ${Object.entries(puntos).map(([n, [x, y]]) => `${n === 'deposito' ? 'depósito' : n} (${x.toFixed(2)}, ${y.toFixed(2)}) m`).join(' · ')}`;
  const clave = JSON.stringify(puntos);
  const ahora = performance.now();
  if (clave === ultimaCelda || ahora - ultimaCeldaMs < 500 || !g?.enlace?.conectado?.()) return;
  ultimaCelda = clave;
  ultimaCeldaMs = ahora;
  g.enlace.publicar('celda/tags', { t: +(Date.now() / 1000).toFixed(2), puntos }, true);
}
