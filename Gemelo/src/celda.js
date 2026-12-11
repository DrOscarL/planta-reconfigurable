// Celda digital de inspección y clasificación. Corre completa en el navegador, sin conexión.
//
// Proceso: llegan piezas a la cinta, un sensor registra su presencia, la estación de visión las clasifica
// con la sensibilidad S y la especificidad E elegidas (tiempo t_q = t_mec + f·t_inf), la lógica del
// controlador decide el destino y un manipulador plano de dos eslabones las lleva al contenedor.
// El brazo se mueve en el espacio articular con un perfil polinomial de quinto orden, limitado por la
// velocidad y la aceleración máximas de cada articulación.
//
// Coordenadas del mundo en metros, con el origen en la base del robot, x a la derecha e y hacia arriba.

const $ = (s) => document.querySelector(s);
const RAD = Math.PI / 180;
const num = (id) => Number($(id).value);

/* ---------- Geometría de la celda ---------- */

const Y_CINTA = 0.40;
const X_INICIO = -1.5;
const X_SENSOR = -0.95;
const X_CAMARA = -0.55;
const X_TOMA = 0.0;
const SEPARACION = 0.075; // distancia mínima entre piezas en la cinta [m]
const CONTENEDOR = { A: { x: 0.42, y: 0.18, nombre: 'aprobadas' }, R: { x: 0.30, y: -0.36, nombre: 'rechazos' } };
const ESCALA = 520;
const BASE_PX = [840, 330];
const aPx = (x, y) => [BASE_PX[0] + x * ESCALA, BASE_PX[1] - y * ESCALA];
const aMundo = (px, py) => [(px - BASE_PX[0]) / ESCALA, (BASE_PX[1] - py) / ESCALA];

/* ---------- Cinemática ---------- */

function directa([q1, q2], l1, l2) {
  const codo = [l1 * Math.cos(q1), l1 * Math.sin(q1)];
  return { codo, efector: [codo[0] + l2 * Math.cos(q1 + q2), codo[1] + l2 * Math.sin(q1 + q2)] };
}

// Cinemática inversa del brazo plano 2R. signo = 1 codo arriba, −1 codo abajo. null si el punto no es alcanzable.
function inversa([x, y], l1, l2, signo) {
  const c2 = (x * x + y * y - l1 * l1 - l2 * l2) / (2 * l1 * l2);
  if (c2 < -1 || c2 > 1) return null;
  const q2 = -signo * Math.acos(c2);
  const q1 = Math.atan2(y, x) - Math.atan2(l2 * Math.sin(q2), l1 + l2 * Math.cos(q2));
  return [Math.atan2(Math.sin(q1), Math.cos(q1)), q2];
}

// Trayectoria articular de quinto orden: s(τ) = 10τ³ − 15τ⁴ + 6τ⁵. Velocidad pico 1,875·Δ/T y
// aceleración pico 5,77·Δ/T², así que T se elige para respetar ambos límites en la articulación más exigida.
function planificar(q0, q1, wMax, aMax) {
  const delta = q1.map((q, i) => q - q0[i]);
  const T = Math.max(0.05, ...delta.map((d) => Math.max((1.875 * Math.abs(d)) / wMax, Math.sqrt((5.7735 * Math.abs(d)) / aMax))));
  return { q0, delta, T, t: 0 };
}
const perfil = (tau) => tau * tau * tau * (10 - 15 * tau + 6 * tau * tau);

/* ---------- Estado ---------- */

let st;
let corriendo = false;
let modo = 'auto';
let reloj = 0; // tiempo de los gráficos de ángulos
const historiaAng = [];
const historiaProd = [];

function nuevoEstado() {
  return {
    t: 0,
    piezas: [],
    siguienteId: 1,
    proximaLlegada: 0,
    alimentacionDetenida: false,
    camara: { pieza: null, fin: 0, ocupada: 0 },
    robot: { q: [90 * RAD, -90 * RAD], tarea: null, pieza: null, ocupado: 0, ciclos: [], inicioCiclo: 0, objetivo: null },
    cuenta: { aprobadas: 0, rechazadas: 0, escapan: 0, descartadas: 0, llegadas: 0 },
    eventos: [],
    ultimaDecision: '',
  };
}

function params() {
  const tq = num('#v-tmec') + num('#v-f') * num('#v-tinf') / 1000;
  return {
    ta: Math.max(0.2, num('#p-ta')), d: Math.min(1, Math.max(0, num('#p-d'))), v: Math.max(0.01, num('#p-v')),
    S: Math.min(1, Math.max(0, num('#v-s'))), E: Math.min(1, Math.max(0, num('#v-e'))), tq,
    conf: $('#r-conf').value, def: $('#r-def').value, reins: $('#r-reins').checked, limite: Math.max(1, num('#r-lim')),
    l1: num('#m-l1'), l2: num('#m-l2'), w: num('#m-w') * RAD, a: num('#m-a') * RAD, g: Math.max(0, num('#m-g')),
    codo: Number($('#m-codo').value),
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

/* ---------- Simulación del proceso ---------- */

function clasificar(pieza, p) {
  const detectada = pieza.defectuosa ? Math.random() < p.S : Math.random() > p.E;
  return detectada ? 'defectuosa' : 'conforme';
}

function paso(dt, p) {
  st.t += dt;
  const { piezas } = st;

  // Llegadas, con la regla de detención de la alimentación del controlador.
  const enCinta = piezas.filter((x) => x.estado !== 'robot').length;
  if (st.t >= st.proximaLlegada) {
    const libre = !piezas.some((x) => x.x < X_INICIO + SEPARACION && x.estado === 'cinta');
    if (enCinta >= p.limite) {
      if (!st.alimentacionDetenida) { st.alimentacionDetenida = true; evento('alimentación detenida', null, `${enCinta} piezas en la cinta`); }
    } else if (libre) {
      if (st.alimentacionDetenida) { st.alimentacionDetenida = false; evento('alimentación reanudada'); }
      const pieza = { id: st.siguienteId++, x: X_INICIO, defectuosa: Math.random() < p.d, estado: 'cinta', resultado: null, inspecciones: 0, destino: null, sensada: false, llegada: st.t };
      pieza.semilla = Math.random();
      piezas.push(pieza);
      st.cuenta.llegadas++;
      evento('llegada', pieza);
      st.proximaLlegada = st.t + p.ta * (0.9 + 0.2 * Math.random());
    }
  }

  // Inspección en curso.
  const cam = st.camara;
  if (cam.pieza) {
    cam.ocupada += dt;
    if (st.t >= cam.fin) {
      const pieza = cam.pieza;
      const res = clasificar(pieza, p);
      pieza.inspecciones++;
      evento('inspección terminada', pieza, `clasificada ${res}`);
      if (res === 'defectuosa' && p.reins && pieza.inspecciones === 1) {
        cam.fin = st.t + p.tq;
        evento('segunda inspección', pieza);
      } else {
        pieza.resultado = res;
        pieza.destino = res === 'conforme' ? p.conf : p.def;
        pieza.estado = 'cinta';
        st.ultimaDecision = `pieza ${pieza.id} ${res} → ${CONTENEDOR[pieza.destino].nombre}`;
        evento('decisión del controlador', pieza, `destino ${CONTENEDOR[pieza.destino].nombre}`);
        cam.pieza = null;
      }
    }
  }

  // Movimiento de la cinta, de adelante hacia atrás.
  const orden = piezas.filter((x) => x.estado === 'cinta' || x.estado === 'espera').sort((a, b) => b.x - a.x);
  let tope = Infinity;
  for (const pieza of orden) {
    let limite = Math.min(X_TOMA, tope - SEPARACION);
    if (!pieza.resultado) limite = Math.min(limite, X_CAMARA);
    const antes = pieza.x;
    pieza.x = Math.min(pieza.x + p.v * dt, Math.max(pieza.x, limite));
    if (!pieza.sensada && antes < X_SENSOR && pieza.x >= X_SENSOR) { pieza.sensada = true; evento('sensor de presencia', pieza); }
    if (!pieza.resultado && pieza.x >= X_CAMARA - 1e-9 && !cam.pieza) {
      cam.pieza = pieza;
      cam.fin = st.t + p.tq;
      pieza.estado = 'inspeccion';
      evento('inicio de inspección', pieza);
    }
    if (pieza.resultado && pieza.x >= X_TOMA - 1e-9 && pieza.estado !== 'espera') { pieza.estado = 'espera'; evento('pieza en el punto de toma', pieza); }
    tope = pieza.x;
  }
  // La pieza en inspección también ocupa la cinta.
  if (cam.pieza) tope = Math.min(tope, cam.pieza.x);

  pasoRobot(dt, p);
}

function pasoRobot(dt, p) {
  const r = st.robot;
  if (r.tarea) r.ocupado += dt;
  if (!r.tarea) {
    const espera = st.piezas.find((x) => x.estado === 'espera');
    if (espera) {
      const q = inversa([X_TOMA, Y_CINTA], p.l1, p.l2, p.codo);
      if (!q) { if (!r.avisoAlcance) { evento('punto de toma fuera del alcance del brazo'); r.avisoAlcance = true; } return; }
      r.avisoAlcance = false;
      r.pieza = espera;
      r.inicioCiclo = st.t;
      r.tarea = { fase: 'hacia la pieza', mov: planificar(r.q, q, p.w, p.a) };
      evento('robot inicia el ciclo', espera);
    }
    return;
  }
  const tarea = r.tarea;
  if (tarea.mov) {
    tarea.mov.t += dt;
    const tau = Math.min(1, tarea.mov.t / tarea.mov.T);
    r.q = tarea.mov.q0.map((q, i) => q + tarea.mov.delta[i] * perfil(tau));
    if (tau < 1) return;
    tarea.mov = null;
    tarea.espera = p.g;
  }
  if (tarea.espera > 0) { tarea.espera -= dt; return; }

  if (tarea.fase === 'hacia la pieza') {
    r.pieza.estado = 'robot';
    evento('agarre', r.pieza);
    const destino = CONTENEDOR[r.pieza.destino];
    const q = inversa([destino.x, destino.y], p.l1, p.l2, p.codo);
    if (!q) { evento('contenedor fuera del alcance del brazo', r.pieza); r.tarea = null; return; }
    r.tarea = { fase: 'hacia el contenedor', mov: planificar(r.q, q, p.w, p.a) };
  } else if (tarea.fase === 'hacia el contenedor') {
    const pieza = r.pieza;
    pieza.estado = 'contenedor';
    const c = st.cuenta;
    if (pieza.destino === 'A') { c.aprobadas++; if (pieza.defectuosa) c.escapan++; } else { c.rechazadas++; if (!pieza.defectuosa) c.descartadas++; }
    const ciclo = st.t - r.inicioCiclo;
    r.ciclos.push(ciclo);
    evento('pieza depositada', pieza, `${CONTENEDOR[pieza.destino].nombre} · ciclo ${ciclo.toFixed(2)} s · ${pieza.defectuosa ? 'era defectuosa' : 'era conforme'}`);
    st.piezas = st.piezas.filter((x) => x !== pieza);
    r.pieza = null;
    r.tarea = null;
  }
}

/* ---------- Brazo manual y por etiqueta ---------- */

function seguirObjetivo(dt, p) {
  const r = st.robot;
  if (!r.objetivo) return;
  const paso = p.w * dt;
  r.q = r.q.map((q, i) => q + Math.max(-paso, Math.min(paso, r.objetivo[i] - q)));
}

function objetivoCartesiano(punto) {
  const p = params();
  const q = inversa(punto, p.l1, p.l2, p.codo);
  st.robot.punto = punto;
  st.robot.alcanzable = !!q;
  if (q) {
    st.robot.objetivo = q;
    $('#j1').value = (q[0] / RAD).toFixed(1);
    $('#j2').value = (q[1] / RAD).toFixed(1);
  }
}

/* ---------- Dibujo de la celda ---------- */

const lienzo = $('#celda');
const ctx = lienzo.getContext('2d');

function texto(t, x, y, { color = '#c9d3de', tam = 13, alin = 'center', negrita = false } = {}) {
  ctx.fillStyle = color;
  ctx.font = `${negrita ? 'bold ' : ''}${tam}px system-ui, sans-serif`;
  ctx.textAlign = alin;
  ctx.fillText(t, x, y);
}

function dibujarPieza(pieza, [x, y], radio = 15) {
  ctx.fillStyle = '#c9ced6';
  ctx.beginPath(); ctx.arc(x, y, radio, 0, 2 * Math.PI); ctx.fill();
  if (pieza.defectuosa) {
    ctx.fillStyle = '#3a2a1a';
    const a = pieza.semilla * 2 * Math.PI;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * radio * 0.62, y + Math.sin(a) * radio * 0.62, radio * 0.28, 0, 2 * Math.PI); ctx.fill();
  }
  ctx.fillStyle = '#0e141b';
  ctx.beginPath(); ctx.arc(x, y, radio * 0.38, 0, 2 * Math.PI); ctx.fill();
  if (pieza.resultado) {
    ctx.strokeStyle = pieza.resultado === 'conforme' ? '#2fc27a' : '#ff4d4d';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, radio + 3, 0, 2 * Math.PI); ctx.stroke();
  }
}

function dibujar() {
  const p = params();
  ctx.clearRect(0, 0, lienzo.width, lienzo.height);

  // Espacio de trabajo del brazo.
  const [bx, by] = aPx(0, 0);
  ctx.setLineDash([5, 6]);
  ctx.strokeStyle = '#2a3a4c';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(bx, by, (p.l1 + p.l2) * ESCALA, 0, 2 * Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.arc(bx, by, Math.abs(p.l1 - p.l2) * ESCALA, 0, 2 * Math.PI); ctx.stroke();
  ctx.setLineDash([]);
  texto('espacio de trabajo |l₁ − l₂| ≤ r ≤ l₁ + l₂', bx, by + (p.l1 + p.l2) * ESCALA + 16, { color: '#5d6f83', tam: 11 });

  // Cinta.
  const [cx0, cy] = aPx(X_INICIO - 0.05, Y_CINTA);
  const [cx1] = aPx(X_TOMA + 0.06, Y_CINTA);
  ctx.fillStyle = '#1c2632';
  ctx.fillRect(cx0, cy - 24, cx1 - cx0, 48);
  ctx.strokeStyle = '#2d3b4b';
  const desplaz = ((st.t * p.v * ESCALA) % 30);
  for (let x = cx0 + desplaz; x < cx1; x += 30) { ctx.beginPath(); ctx.moveTo(x, cy - 24); ctx.lineTo(x, cy + 24); ctx.stroke(); }
  texto('cinta transportadora', cx0 + 80, cy + 42, { color: '#6d7d90', tam: 12 });
  texto(st.alimentacionDetenida ? 'alimentación detenida' : 'alimentación', cx0 + 4, cy - 34, { alin: 'left', color: st.alimentacionDetenida ? '#ffb400' : '#6d7d90', tam: 12 });

  // Sensor de presencia.
  const [sx] = aPx(X_SENSOR, 0);
  const activo = st.piezas.some((x) => Math.abs(x.x - X_SENSOR) < 0.03);
  ctx.strokeStyle = activo ? '#ff4d4d' : '#55303a';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(sx, cy - 30); ctx.lineTo(sx, cy + 30); ctx.stroke();
  ctx.fillStyle = activo ? '#ff4d4d' : '#55303a';
  ctx.fillRect(sx - 6, cy - 40, 12, 10);
  texto('sensor de presencia', sx, cy - 48, { tam: 12 });

  // Estación de visión.
  const [vx] = aPx(X_CAMARA, 0);
  const ocupada = !!st.camara.pieza;
  ctx.fillStyle = ocupada ? 'rgba(63,163,255,0.18)' : 'rgba(63,163,255,0.07)';
  ctx.beginPath(); ctx.moveTo(vx - 9, cy - 78); ctx.lineTo(vx - 32, cy - 22); ctx.lineTo(vx + 32, cy - 22); ctx.lineTo(vx + 9, cy - 78); ctx.fill();
  ctx.fillStyle = ocupada ? '#3fa3ff' : '#1d4d78';
  ctx.fillRect(vx - 26, cy - 104, 52, 28);
  texto('visión', vx, cy - 86, { color: '#04111f', tam: 12, negrita: true });
  texto(`t_q = ${p.tq.toFixed(2)} s`, vx, cy - 112, { tam: 12 });
  if (ocupada) {
    const resta = Math.max(0, st.camara.fin - st.t);
    ctx.fillStyle = '#3fa3ff';
    ctx.fillRect(vx - 26, cy - 72, 52 * (1 - resta / p.tq), 4);
  }

  // Controlador.
  ctx.fillStyle = '#16202b';
  ctx.strokeStyle = '#2b3d50';
  const PY = 440;
  ctx.fillRect(40, PY, 430, 74);
  ctx.strokeRect(40, PY, 430, 74);
  texto('Controlador (PLC)', 52, PY + 22, { alin: 'left', negrita: true, tam: 14 });
  texto(`conforme → ${CONTENEDOR[p.conf].nombre} · defectuosa → ${CONTENEDOR[p.def].nombre}${p.reins ? ' · reinspección' : ''}`, 52, PY + 42, { alin: 'left', tam: 12, color: '#8fa1b5' });
  texto(st.ultimaDecision || 'sin decisiones todavía', 52, PY + 62, { alin: 'left', tam: 12, color: '#7fc4ff' });
  // Flujo de información: sensor y visión → controlador → robot.
  ctx.setLineDash([4, 5]);
  ctx.strokeStyle = '#34506b';
  ctx.lineWidth = 1.5;
  const [sxp] = aPx(X_SENSOR, 0);
  const [vxp] = aPx(X_CAMARA, 0);
  ctx.beginPath();
  ctx.moveTo(sxp, aPx(0, Y_CINTA)[1] + 30); ctx.lineTo(sxp, PY);
  ctx.moveTo(vxp, aPx(0, Y_CINTA)[1] + 30); ctx.lineTo(vxp, PY);
  ctx.moveTo(470, PY + 37); ctx.lineTo(aPx(0, 0)[0] - 18, aPx(0, 0)[1]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Contenedores.
  for (const [k, c] of Object.entries(CONTENEDOR)) {
    const [x, y] = aPx(c.x, c.y);
    ctx.fillStyle = k === 'A' ? 'rgba(47,194,122,0.15)' : 'rgba(255,77,77,0.15)';
    ctx.strokeStyle = k === 'A' ? '#2fc27a' : '#ff4d4d';
    ctx.lineWidth = 2;
    ctx.fillRect(x - 36, y - 30, 72, 60);
    ctx.strokeRect(x - 36, y - 30, 72, 60);
    const n = k === 'A' ? st.cuenta.aprobadas : st.cuenta.rechazadas;
    texto(`${c.nombre}`, x, y - 36, { tam: 12 });
    texto(String(n), x, y + 6, { tam: 20, negrita: true, color: k === 'A' ? '#2fc27a' : '#ff4d4d' });
  }

  // Piezas en la cinta.
  for (const pieza of st.piezas) if (pieza.estado !== 'robot') dibujarPieza(pieza, aPx(pieza.x, Y_CINTA));

  // Brazo.
  const { codo, efector } = directa(st.robot.q, p.l1, p.l2);
  const [ex, ey] = aPx(...efector);
  const [kx, ky] = aPx(...codo);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ff9f43'; ctx.lineWidth = 16;
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(kx, ky); ctx.stroke();
  ctx.strokeStyle = '#ffc78a'; ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(ex, ey); ctx.stroke();
  ctx.fillStyle = '#28323e';
  for (const [x, y, r] of [[bx, by, 15], [kx, ky, 9]]) { ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill(); }
  ctx.strokeStyle = '#e4e9ef'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(ex, ey, 8, 0, 2 * Math.PI); ctx.stroke();
  if (st.robot.pieza?.estado === 'robot') dibujarPieza(st.robot.pieza, [ex, ey], 13);
  const [q1, q2] = st.robot.q.map((q) => q / RAD);
  texto(`θ₁ = ${q1.toFixed(1)}°`, bx + 22, by + 6, { alin: 'left', tam: 12, color: '#3fa3ff' });
  texto(`θ₂ = ${q2.toFixed(1)}°`, kx + 14, ky - 10, { alin: 'left', tam: 12, color: '#ff7a00' });
  texto(`efector (${efector[0].toFixed(3)}, ${efector[1].toFixed(3)}) m`, ex + 12, ey + 22, { alin: 'left', tam: 11, color: '#9fb0c2' });
  if (modo === 'auto' && st.robot.tarea) texto(`robot: ${st.robot.tarea.fase}`, bx, by + 34, { tam: 12, color: '#ffc78a' });

  // Objetivo en los modos manual y por etiqueta.
  if (modo !== 'auto' && st.robot.punto) {
    const [tx, ty] = aPx(...st.robot.punto);
    ctx.strokeStyle = st.robot.alcanzable ? '#7fc4ff' : '#ff4d4d';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(tx - 10, ty); ctx.lineTo(tx + 10, ty); ctx.moveTo(tx, ty - 10); ctx.lineTo(tx, ty + 10); ctx.stroke();
    if (!st.robot.alcanzable) texto('fuera del espacio de trabajo', tx, ty - 14, { tam: 12, color: '#ff4d4d' });
  }
}

/* ---------- Gráficos ---------- */

function grafico(lienzoG, series, { tMin, tMax, yMin, yMax, unidad }) {
  const g = lienzoG.getContext('2d');
  const W = lienzoG.width;
  const H = lienzoG.height;
  const m = { l: 48, r: 12, t: 10, b: 22 };
  g.clearRect(0, 0, W, H);
  g.strokeStyle = '#223040';
  g.fillStyle = '#7b8a9b';
  g.font = '11px system-ui';
  g.lineWidth = 1;
  const X = (t) => m.l + ((t - tMin) / Math.max(1e-9, tMax - tMin)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * (H - m.t - m.b);
  for (let k = 0; k <= 4; k++) {
    const v = yMin + (k * (yMax - yMin)) / 4;
    g.beginPath(); g.moveTo(m.l, Y(v)); g.lineTo(W - m.r, Y(v)); g.stroke();
    g.textAlign = 'right'; g.fillText(`${Math.round(v)}${unidad}`, m.l - 6, Y(v) + 4);
  }
  g.textAlign = 'center';
  for (let k = 0; k <= 5; k++) { const t = tMin + (k * (tMax - tMin)) / 5; g.fillText(`${t.toFixed(0)} s`, X(t), H - 6); }
  for (const s of series) {
    g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath();
    s.puntos.forEach(([t, v], i) => (i ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v))));
    g.stroke();
  }
}

function dibujarGraficos() {
  const hp = historiaProd;
  if (hp.length) {
    const tMax = Math.max(10, hp[hp.length - 1][0]);
    const yMax = Math.max(5, ...hp.map((f) => Math.max(f[1], f[2]))) * 1.1;
    grafico($('#graf-prod'), [1, 2, 3, 4].map((k, i) => ({ color: ['#2fc27a', '#ff4d4d', '#ffb400', '#b58cff'][i], puntos: hp.map((f) => [f[0], f[k]]) })),
      { tMin: 0, tMax, yMin: 0, yMax, unidad: '' });
  } else $('#graf-prod').getContext('2d').clearRect(0, 0, 1100, 170);
  const ha = historiaAng.filter((f) => f[0] >= reloj - 30);
  grafico($('#graf-ang'), [{ color: '#3fa3ff', puntos: ha.map((f) => [f[0], f[1]]) }, { color: '#ff7a00', puntos: ha.map((f) => [f[0], f[2]]) }],
    { tMin: Math.max(0, reloj - 30), tMax: Math.max(30, reloj), yMin: -180, yMax: 180, unidad: '°' });
}

/* ---------- Indicadores ---------- */

const f2 = (x, d = 2) => (Number.isFinite(x) ? x.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');

function indicadores(p) {
  const c = st.cuenta;
  const min = st.t / 60;
  const h = st.t / 3600;
  const ciclos = st.robot.ciclos;
  const ciclo = ciclos.length ? ciclos.reduce((s, x) => s + x, 0) / ciclos.length : NaN;
  $('#k-th').textContent = st.t > 5 ? f2(c.aprobadas / min) : '–';
  $('#k-ciclo').textContent = f2(ciclo);
  $('#k-escapan').textContent = st.t > 5 ? f2(c.escapan / h, 1) : '–';
  $('#k-descartadas').textContent = st.t > 5 ? f2(c.descartadas / h, 1) : '–';
  $('#k-ucam').textContent = st.t > 0 ? f2(st.camara.ocupada / st.t) : '–';
  $('#k-urob').textContent = st.t > 0 ? f2(st.robot.ocupado / st.t) : '–';
  $('#k-t').textContent = `${st.t.toFixed(0)} s`;
  $('#k-wip').textContent = String(st.piezas.length);
  $('#v-tq').textContent = `${f2(p.tq, 3)} s`;
  // Capacidad de cada etapa [piezas/min]; la de la visión incluye la reinspección de las clasificadas defectuosas.
  const q = p.d * p.S + (1 - p.d) * (1 - p.E);
  const cap = { alimentación: 60 / p.ta, visión: 60 / (p.tq * (1 + (p.reins ? q : 0))), robot: Number.isFinite(ciclo) ? 60 / ciclo : Infinity };
  const [cuello] = Object.entries(cap).sort((a, b) => a[1] - b[1])[0];
  $('#k-cuello').textContent = `${cuello} (${f2(cap[cuello], 1)} piezas/min)`;
}

/* ---------- Bucle ---------- */

let previo = performance.now();
let ultimaMuestraProd = -1;
function cuadro(ahora) {
  const real = Math.min(0.1, (ahora - previo) / 1000);
  previo = ahora;
  const p = params();
  if (modo === 'auto') {
    if (corriendo) {
      const total = real * Number($('#velocidad').value);
      const n = Math.ceil(total / 0.02);
      for (let k = 0; k < n; k++) paso(total / n, p);
      reloj += total;
      if (st.t - ultimaMuestraProd >= 0.5) {
        ultimaMuestraProd = st.t;
        const c = st.cuenta;
        historiaProd.push([st.t, c.aprobadas, c.rechazadas, c.escapan, c.descartadas]);
        if (historiaProd.length > 4000) historiaProd.splice(0, historiaProd.length - 4000);
      }
    }
  } else {
    seguirObjetivo(real, p);
    reloj += real;
  }
  if (corriendo || modo !== 'auto') {
    historiaAng.push([reloj, st.robot.q[0] / RAD, st.robot.q[1] / RAD]);
    while (historiaAng.length && historiaAng[0][0] < reloj - 31) historiaAng.shift();
  }
  if (modo === 'auto') {
    $('#j1').value = (st.robot.q[0] / RAD).toFixed(1);
    $('#j2').value = (st.robot.q[1] / RAD).toFixed(1);
  }
  $('#o1').textContent = `${(st.robot.q[0] / RAD).toFixed(1)}°`;
  $('#o2').textContent = `${(st.robot.q[1] / RAD).toFixed(1)}°`;
  dibujar();
  dibujarGraficos();
  indicadores(p);
  requestAnimationFrame(cuadro);
}

/* ---------- Controles ---------- */

function reiniciar() {
  st = nuevoEstado();
  historiaAng.length = 0;
  historiaProd.length = 0;
  ultimaMuestraProd = -1;
  reloj = 0;
  $('#eventos').innerHTML = '';
}

function cambiarModo(nuevo) {
  modo = nuevo;
  document.querySelectorAll('.modo button').forEach((b) => b.classList.toggle('activo', b.dataset.modo === modo));
  $('#panel-etiqueta').hidden = modo !== 'etiqueta';
  $('#j1').disabled = $('#j2').disabled = modo === 'auto';
  if (modo === 'auto') {
    // El proceso retoma con el brazo donde quedó; la tarea interrumpida se replanifica desde la posición actual.
    st.robot.objetivo = null;
    st.robot.punto = null;
    if (st.robot.tarea) {
      const pieza = st.robot.pieza;
      if (pieza) pieza.estado = pieza.estado === 'robot' ? 'espera' : pieza.estado; // vuelve al punto de toma
      if (pieza) pieza.x = X_TOMA;
      st.robot.tarea = null;
      st.robot.pieza = null;
    }
  } else {
    corriendo = false;
    $('#btn-correr').textContent = 'Iniciar';
    st.robot.objetivo = [...st.robot.q];
  }
  if (modo !== 'etiqueta') apagarCamara();
}

document.querySelectorAll('.modo button').forEach((b) => b.addEventListener('click', () => cambiarModo(b.dataset.modo)));
$('#btn-correr').addEventListener('click', () => {
  if (modo !== 'auto') cambiarModo('auto');
  corriendo = !corriendo;
  $('#btn-correr').textContent = corriendo ? 'Pausar' : 'Iniciar';
});
$('#btn-reiniciar').addEventListener('click', reiniciar);
for (const id of ['#j1', '#j2']) {
  $(id).addEventListener('input', () => {
    if (modo === 'auto') return;
    st.robot.objetivo = [num('#j1') * RAD, num('#j2') * RAD];
    st.robot.punto = null;
  });
}
lienzo.addEventListener('click', (e) => {
  if (modo === 'auto') return;
  const r = lienzo.getBoundingClientRect();
  objetivoCartesiano(aMundo(((e.clientX - r.left) / r.width) * lienzo.width, ((e.clientY - r.top) / r.height) * lienzo.height));
});
$('#btn-csv').addEventListener('click', () => {
  const p = params();
  const cab = `# S=${p.S} E=${p.E} tq=${p.tq.toFixed(3)} ta=${p.ta} d=${p.d} reinspeccion=${p.reins}\n`;
  const filas = ['t_s,evento,pieza,detalle', ...st.eventos.map((e) => `${e.t.toFixed(3)},${e.tipo},${e.pieza},"${String(e.detalle).replace(/"/g, '""')}"`)];
  const blob = new Blob([cab + filas.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `celda_digital_${Date.now().toString(36)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

/* ---------- Brazo por etiqueta (AprilTag 10) ---------- */

const ID_OBJETIVO = 10;
const video = document.createElement('video');
video.muted = true;
video.playsInline = true;
const camLienzo = $('#cam-lienzo');
const camCtx = camLienzo.getContext('2d', { willReadFrequently: true });
let cv = null;
let detector = null;
let flujo = null;
let temporizador = null;
const camEstado = (t) => { $('#cam-estado').textContent = t; };

function cargarOpenCV() {
  if (cv) return Promise.resolve(true);
  camEstado('Cargando OpenCV.js (unos 10 MB, solo la primera vez)…');
  return new Promise((resolver, rechazar) => {
    const s = document.createElement('script');
    s.src = 'vendor/opencv.js';
    s.async = true;
    s.onerror = () => rechazar(new Error('No se pudo cargar vendor/opencv.js'));
    s.onload = () => {
      const inicio = Date.now();
      const revisar = setInterval(() => {
        const m = window.cv;
        if (m?.Mat && m.aruco_ArucoDetector) {
          clearInterval(revisar);
          cv = m;
          detector = new cv.aruco_ArucoDetector(cv.getPredefinedDictionary(cv.DICT_APRILTAG_36h11), new cv.aruco_DetectorParameters(), new cv.aruco_RefineParameters(10, 3, true));
          resolver(true); // no resolver con cv: el módulo tiene un método then
        } else if (Date.now() - inicio > 60000) { clearInterval(revisar); rechazar(new Error('OpenCV.js no terminó de iniciar')); }
      }, 100);
    };
    document.head.append(s);
  });
}

async function listarCamaras() {
  const camaras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  $('#cam-dispositivo').innerHTML = camaras.map((d, i) => `<option value="${d.deviceId}">${d.label || `Cámara ${i + 1}`}</option>`).join('');
}

async function encenderCamara() {
  try {
    await cargarOpenCV();
    apagarCamara();
    const id = $('#cam-dispositivo').value;
    flujo = await navigator.mediaDevices.getUserMedia({ video: { deviceId: id ? { exact: id } : undefined, width: { ideal: 960 }, height: { ideal: 540 } }, audio: false });
    await listarCamaras();
    video.srcObject = flujo;
    await video.play();
    camLienzo.width = video.videoWidth;
    camLienzo.height = video.videoHeight;
    $('#cam-encender').textContent = 'Apagar cámara';
    camEstado('Cámara activa · mueve la tarjeta 10 frente a la cámara');
    temporizador = setInterval(cuadroCamara, 120);
  } catch (error) {
    camEstado(`No se pudo abrir la cámara: ${error.message}`);
  }
}

function apagarCamara() {
  clearInterval(temporizador);
  temporizador = null;
  flujo?.getTracks().forEach((t) => t.stop());
  flujo = null;
  $('#cam-encender').textContent = 'Activar cámara';
}

function cuadroCamara() {
  if (!flujo || video.readyState < 2) return;
  const W = camLienzo.width;
  const H = camLienzo.height;
  camCtx.drawImage(video, 0, 0, W, H);
  const imagen = camCtx.getImageData(0, 0, W, H);
  const mat = cv.matFromImageData(imagen);
  const gris = new cv.Mat();
  const esquinas = new cv.MatVector();
  const ids = new cv.Mat();
  const rechazados = new cv.MatVector();
  let centro = null;
  let poligono = null;
  try {
    cv.cvtColor(mat, gris, cv.COLOR_RGBA2GRAY);
    detector.detectMarkers(gris, esquinas, ids, rechazados);
    for (let i = 0; i < ids.rows; i++) {
      if (ids.data32S[i] !== ID_OBJETIVO) continue;
      const c = esquinas.get(i).data32F;
      poligono = [[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], [c[6], c[7]]];
      centro = poligono.reduce((s, q) => [s[0] + q[0] / 4, s[1] + q[1] / 4], [0, 0]);
    }
  } finally {
    [mat, gris, esquinas, ids, rechazados].forEach((m) => m.delete());
  }
  // Zona de trabajo: un cuadrado centrado en la imagen que corresponde a ±0,65 m alrededor de la base.
  const lado = Math.min(W, H) * 0.9;
  const x0 = (W - lado) / 2;
  const y0 = (H - lado) / 2;
  camCtx.strokeStyle = '#ffc400';
  camCtx.lineWidth = 2;
  camCtx.strokeRect(x0, y0, lado, lado);
  camCtx.beginPath(); camCtx.arc(W / 2, H / 2, 6, 0, 2 * Math.PI); camCtx.stroke();
  if (!centro) { camEstado('No se ve la tarjeta 10'); return; }
  camCtx.strokeStyle = '#3fa3ff';
  camCtx.lineWidth = 3;
  camCtx.beginPath();
  poligono.forEach(([x, y], i) => (i ? camCtx.lineTo(x, y) : camCtx.moveTo(x, y)));
  camCtx.closePath();
  camCtx.stroke();
  let u = (centro[0] - x0) / lado;
  const v = (centro[1] - y0) / lado;
  if ($('#cam-espejo').checked) u = 1 - u;
  const punto = [(u - 0.5) * 1.3, (0.5 - v) * 1.3];
  objetivoCartesiano(punto);
  camEstado(`Objetivo (${punto[0].toFixed(3)}, ${punto[1].toFixed(3)}) m · ${st.robot.alcanzable ? 'alcanzable' : 'fuera del espacio de trabajo'}`);
}

$('#cam-encender').addEventListener('click', () => (flujo ? apagarCamara() : encenderCamara()));
if (navigator.mediaDevices?.enumerateDevices) listarCamaras().catch(() => {});

/* ---------- Inicio ---------- */

reiniciar();
cambiarModo('auto');
requestAnimationFrame(cuadro);
window.celda = { get st() { return st; }, params, paso, inversa, directa, planificar, cambiarModo, objetivoCartesiano };
