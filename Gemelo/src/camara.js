// Detector de AprilTags en el navegador (página del maestro). Reemplaza a "Detector Tags" en Python:
// lee la cámara con getUserMedia, detecta los tags tag36h11 con OpenCV.js (módulo aruco), ubica cada
// cubo en la matriz calibrada y publica la disposición en {prefijo}/topologia (retenido), con el mismo
// formato y la misma regla de estabilidad (0,8 s) que publicador_mqtt.py.

import { ESTACIONES, MATRIZ } from './estaciones.js';
import { crearCalibracion, revisarEsquinas, disposicion } from './calibracion.js';

const g = window.gemelo;
const $ = (s) => document.querySelector(s);
const ESTABLE_MS = 800;
const PERIODO_MS = 150; // una detección cada 150 ms (~6 por segundo)
const NOMBRES_ESQUINA = ['arriba-izquierda (F1 C1)', 'arriba-derecha', 'abajo-derecha', 'abajo-izquierda'];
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
let cal = null;
let calibrando = null; // { puntos: [], congelado: ImageData }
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
    const guardada = leer('camara:calibracion', null);
    cal = guardada && guardada.ancho === video.videoWidth && guardada.alto === video.videoHeight ? crearCalibracion(guardada) : null;
    estado(cal ? 'Cámara activa · matriz calibrada' : 'Cámara activa · falta calibrar la matriz (botón «Calibrar»)');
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
  if (calibrando) return dibujarCalibracion();
  ctxCaptura.drawImage(video, 0, 0);
  const imagen = ctxCaptura.getImageData(0, 0, captura.width, captura.height);
  ultimas = detectar(imagen);
  ctx.putImageData(imagen, 0, 0);
  if (cal) dibujarMatriz();
  dibujarTags();
  if (cal && $('#cam-publicar').checked) publicarSiEstable();
}

function publicarSiEstable() {
  const actual = disposicion(ultimas, cal);
  const clave = JSON.stringify(actual);
  const ahora = performance.now();
  if (clave !== candidata) { candidata = clave; desde = ahora; return; }
  if (clave === publicada || ahora - desde < ESTABLE_MS || !g.enlace.conectado()) return;
  g.enlace.publicar('topologia', { fuente: 'camara', t: +(Date.now() / 1000).toFixed(2), estaciones: actual }, true);
  publicada = clave;
  const resumen = actual.map((e) => `${e.id}:F${e.row + 1}C${e.col + 1}/${e.rotation}`).join(' ');
  estado(`Disposición publicada (${actual.length} cubos) · ${resumen}`);
}

/* ---------- Dibujo ---------- */

function dibujarMatriz(c = cal, color = '#ffc400') {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  for (let col = 0; col <= c.cols; col++) linea(c.aImagen(col, 0), c.aImagen(col, c.rows));
  for (let fila = 0; fila <= c.rows; fila++) linea(c.aImagen(0, fila), c.aImagen(c.cols, fila));
  const [x, y] = c.aImagen(0.15, 0.4);
  ctx.fillStyle = color;
  ctx.font = 'bold 18px system-ui';
  ctx.fillText('F1 C1', x, y);
}

function linea(a, b) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
}

function dibujarTags() {
  for (const d of ultimas) {
    const e = d.esquinas;
    ctx.strokeStyle = '#3fa3ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    e.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
    // Rojo: borde superior del tag impreso (la parte trasera del cubo); el frente es el lado opuesto.
    ctx.strokeStyle = '#ff2d2d';
    ctx.lineWidth = 4;
    linea(e[0], e[1]);
    const centro = e.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
    const celda = cal?.celda(centro);
    const nombre = ESTACIONES[d.id]?.nombre ?? 'sin asignar';
    const texto = `ID ${d.id} · ${nombre}${cal ? (celda ? ` · F${celda[0] + 1} C${celda[1] + 1} · giro ${cal.giro(e)}` : ' · fuera de la matriz') : ''}`;
    ctx.font = 'bold 16px system-ui';
    const ancho = ctx.measureText(texto).width;
    ctx.fillStyle = 'rgba(8, 20, 35, 0.85)';
    ctx.fillRect(centro[0] + 28, centro[1] - 22, ancho + 12, 26);
    ctx.fillStyle = '#7fc4ff';
    ctx.fillText(texto, centro[0] + 34, centro[1] - 4);
  }
  $('#cam-cuenta').textContent = `${ultimas.length} tags`;
}

/* ---------- Calibración ---------- */

function iniciarCalibracion() {
  if (!flujo) { estado('Primero activa la cámara'); return; }
  ctxCaptura.drawImage(video, 0, 0);
  calibrando = { puntos: [], congelado: ctxCaptura.getImageData(0, 0, captura.width, captura.height) };
  $('#cam-calibrar').hidden = true;
  $('#cam-cal-botones').hidden = false;
  dibujarCalibracion();
}

function dibujarCalibracion() {
  const { puntos, congelado } = calibrando;
  ctx.putImageData(congelado, 0, 0);
  ctx.fillStyle = '#00e0ff';
  ctx.font = 'bold 16px system-ui';
  puntos.forEach(([x, y], i) => {
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillText(`${i + 1} ${NOMBRES_ESQUINA[i]}`, x + 10, y - 10);
  });
  if (puntos.length > 1) {
    ctx.strokeStyle = '#00e0ff';
    ctx.lineWidth = 2;
    for (let i = 1; i < puntos.length; i++) linea(puntos[i - 1], puntos[i]);
  }
  let aviso = puntos.length < 4 ? `Haz clic en la esquina ${puntos.length + 1}: ${NOMBRES_ESQUINA[puntos.length]}` : '';
  if (puntos.length === 4) {
    const problema = revisarEsquinas(puntos);
    if (problema) aviso = `${problema}. Usa «Deshacer punto».`;
    else {
      const c = crearCalibracion({ esquinas: puntos, cols: MATRIZ.cols, rows: MATRIZ.rows, rotacion: Number($('#cam-rotacion').value) });
      dibujarMatriz(c);
      aviso = 'Revisa que la cuadrícula amarilla coincida con las celdas y pulsa «Guardar calibración».';
    }
  }
  estado(aviso);
  $('#cam-guardar').disabled = !(puntos.length === 4 && !revisarEsquinas(puntos));
}

lienzo.addEventListener('click', (e) => {
  if (!calibrando || calibrando.puntos.length >= 4) return;
  const r = lienzo.getBoundingClientRect();
  calibrando.puntos.push([(e.clientX - r.left) * (lienzo.width / r.width), (e.clientY - r.top) * (lienzo.height / r.height)]);
  dibujarCalibracion();
});

function terminarCalibracion(guardarla) {
  if (guardarla && calibrando?.puntos.length === 4) {
    const datos = { esquinas: calibrando.puntos, cols: MATRIZ.cols, rows: MATRIZ.rows, rotacion: Number($('#cam-rotacion').value), ancho: lienzo.width, alto: lienzo.height };
    guardar('camara:calibracion', datos);
    cal = crearCalibracion(datos);
    publicada = '';
    estado('Calibración guardada en este navegador');
  }
  calibrando = null;
  $('#cam-calibrar').hidden = false;
  $('#cam-cal-botones').hidden = true;
}

$('#cam-encender').addEventListener('click', () => (flujo ? (apagar(), estado('Cámara apagada')) : encender()));
$('#cam-dispositivo').addEventListener('change', () => { guardar('camara:dispositivo', $('#cam-dispositivo').value); if (flujo) encender(); });
$('#cam-calibrar').addEventListener('click', iniciarCalibracion);
$('#cam-deshacer').addEventListener('click', () => { calibrando?.puntos.pop(); if (calibrando) dibujarCalibracion(); });
$('#cam-guardar').addEventListener('click', () => terminarCalibracion(true));
$('#cam-cancelar').addEventListener('click', () => terminarCalibracion(false));
$('#cam-rotacion').value = String(leer('camara:calibracion', {})?.rotacion ?? 0);
$('#cam-rotacion').addEventListener('change', () => {
  const datos = leer('camara:calibracion', null);
  if (calibrando) return dibujarCalibracion();
  if (datos) {
    datos.rotacion = Number($('#cam-rotacion').value);
    guardar('camara:calibracion', datos);
    cal = crearCalibracion(datos);
    publicada = '';
  }
});
$('#cam-publicar').addEventListener('change', () => { publicada = ''; });
if (navigator.mediaDevices?.enumerateDevices) listarCamaras().catch(() => {});
else estado('Este navegador no permite usar la cámara (se necesita https o localhost)');
window.camara = { cargarOpenCV, encender, apagar, cuadro, detectar, get cal() { return cal; }, get ultimas() { return ultimas; } };
