// Simulador de la planta (página del maestro).
//
// Ejecuta en este navegador los cubos-estación de la línea del laboratorio (0, 1, 4, 7) o de la planta completa, cada uno con su propia conexión MQTT, y publica exactamente
// los mismos tópicos que el firmware 2.3.0 y que Herramientas/emulador_cubos.py: presencia con última
// voluntad, info, params, estado (al cambiar y al menos cada 3 s), eventos con hora de origen ts y número de
// secuencia seq, y el intercambio de productos entre vecinos por oferta y respuesta.
// Además permite provocar fallas para que se disparen las alarmas de los grupos:
//   lenta       el tiempo de proceso se multiplica por 3
//   silencio    el cubo sigue conectado pero deja de procesar y de publicar (solo lo detecta la falta de latido)
//   desconexión la conexión se corta sin aviso y el broker publica la última voluntad «offline»
//   perdidos    el siguiente evento salta tres números de secuencia
// Conviene usar el usuario de los cubos: el del gemelo puede no tener permiso para publicar en cubo/#.

const $ = (s) => document.querySelector(s);

const TIPOS = {
  0: ['FEEDER', { ta: 2.0 }, [[1, 0]]],
  1: ['CONVEYOR', { tt: 1.0, cap: 3 }, [[1, 0]]],
  2: ['BUFFER', { K: 4 }, [[1, 1], [1, -1]]],
  3: ['MACHINING_A', { tp: 5.0, cv: 0.2 }, [[1, 0]]],
  4: ['MACHINING_B', { tp: 5.0, cv: 0.2 }, [[1, 0]]],
  5: ['QUALITY', { tq: 1.5, p: 0.10 }, [[1, 0]]],
  6: ['PACKING', { n: 3, tk: 2.0 }, [[1, 0]]],
  7: ['OUTPUT', {}, []],
};
const NOMBRES = ['Alimentación', 'Transporte', 'Buffer', 'Mecanizado A', 'Mecanizado B', 'Calidad', 'Empaque', 'Salida'];
const FRENTES = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] };
const MAX_PRODUCTOS = 12;
const ESPERA_RESPUESTA = 0.8;
const PAUSA_REINTENTO = 0.1;
const AVISO_BLOQUEO = 1.5;
const FACTOR_LENTO = 3;
const LINEA_LAB = [
  { id: 0, row: 2, col: 0, rotation: 90 }, { id: 1, row: 2, col: 1, rotation: 90 },
  { id: 4, row: 2, col: 2, rotation: 90 }, { id: 7, row: 2, col: 3, rotation: 90 },
];
const PLANTA_COMPLETA = [
  { id: 0, row: 2, col: 0, rotation: 90 }, { id: 1, row: 2, col: 1, rotation: 90 },
  { id: 2, row: 2, col: 2, rotation: 90 }, { id: 3, row: 1, col: 3, rotation: 0 },
  { id: 4, row: 3, col: 3, rotation: 180 }, { id: 5, row: 2, col: 3, rotation: 90 },
  { id: 6, row: 2, col: 4, rotation: 90 }, { id: 7, row: 2, col: 5, rotation: 90 },
];
const FALLAS = { lenta: 'Estación lenta', silencio: 'Silencio', desconexion: 'Desconexión', perdidos: 'Eventos perdidos' };

const ahoraS = () => performance.now() / 1000;
function gamma(k, theta) {
  // Marsaglia y Tsang (k >= 1)
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do {
      const u1 = Math.random(), u2 = Math.random();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = Math.random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * theta;
  }
}

function calcularGrafo(estaciones) {
  const nodos = new Map(estaciones.filter((e) => e.id in TIPOS).map((e) => [e.id, e]));
  const porCelda = new Map([...nodos.values()].map((e) => [e.row + ',' + e.col, e.id]));
  const suc = new Map();
  for (const [i, e] of nodos) {
    const [fr, fc] = FRENTES[((Number(e.rotation) || 0) % 360 + 360) % 360];
    const ir = -fc, ic = fr;
    const destinos = [];
    for (const [a, b] of TIPOS[i][2]) {
      const j = porCelda.get((e.row + a * fr + b * ir) + ',' + (e.col + a * fc + b * ic));
      if (j !== undefined && j !== 0) destinos.push(j);
    }
    suc.set(i, destinos);
  }
  const alcanza = (inicio, vecinos) => {
    const visto = new Set(), pila = nodos.has(inicio) ? [inicio] : [];
    while (pila.length) { const n = pila.pop(); if (!visto.has(n)) { visto.add(n); pila.push(...vecinos(n)); } }
    return visto;
  };
  const pred = (i) => [...nodos.keys()].filter((j) => suc.get(j).includes(i));
  const a = alcanza(0, (n) => suc.get(n)), b = alcanza(7, pred);
  return { suc, activos: new Set([...a].filter((x) => b.has(x))) };
}

class Cubo {
  constructor(id, conf) {
    this.id = id;
    [this.tipo, this.params] = [TIPOS[id][0], { ...TIPOS[id][1] }];
    this.conf = conf;
    this.base = `${conf.P}/cubo/${id}`;
    this.gemelo = false; this.marcha = false; this.topologia = false;
    this.sucesores = []; this.activos = new Set();
    this.productos = []; this.reloj = 0; this.lote = 0; this.turno = 0; this.contador = 0;
    this.ultimaSalida = 0; this.ultimoEstado = null; this.ultimaPub = 0; this.secuencia = 0;
    this.sensor = false; this.estadoActual = '–';
    this.falla = null; // null | 'lenta' | 'silencio' | 'desconexion'
    this.conectar();
  }

  conectar() {
    const { url, usuario, clave, P } = this.conf;
    this.cliente = window.mqtt.connect(url, {
      clientId: `${P}-sim-cubo-${this.id}-${Math.random().toString(16).slice(2, 6)}`,
      username: usuario || undefined, password: clave || undefined,
      keepalive: 15, clean: true, reconnectPeriod: 3000, connectTimeout: 8000,
      will: { topic: `${this.base}/presencia`, payload: 'offline', qos: 1, retain: true },
    });
    this.cliente.on('connect', () => this.alConectar());
    this.cliente.on('message', (t, m) => this.alRecibir(t, m.toString()));
  }

  pub(topico, datos, retener = false) {
    if (!this.cliente?.connected) return;
    this.cliente.publish(topico, typeof datos === 'string' ? datos : JSON.stringify(datos), { qos: 0, retain: retener });
  }

  alConectar() {
    const P = this.conf.P;
    this.pub(`${this.base}/presencia`, 'online', true);
    this.pub(`${this.base}/info`, { id: this.id, type: this.tipo, fw: 'simulador-maestro-1.0', ntp: true }, true);
    this.pub(`${this.base}/params`, this.params, true);
    this.cliente.subscribe(['oferta', 'respuesta', 'config/set'].map((s) => `${this.base}/${s}`));
    this.cliente.subscribe(['topologia', 'control', 'control/reiniciar', 'modo'].map((s) => `${P}/${s}`));
    this.ultimoEstado = null;
    if (this.id === 0 && this.conf.disposicion) {
      this.pub(`${P}/topologia`, { fuente: 'camara', t: Date.now() / 1000, estaciones: this.conf.estaciones }, true);
    }
  }

  alRecibir(t, texto) {
    if (this.falla === 'silencio' || this.falla === 'desconexion') return;
    const P = this.conf.P;
    try {
      if (t === `${this.base}/oferta`) this.recibirOferta(JSON.parse(texto));
      else if (t === `${this.base}/respuesta`) this.recibirRespuesta(JSON.parse(texto));
      else if (t === `${P}/topologia`) {
        const g = calcularGrafo(JSON.parse(texto).estaciones || []);
        this.sucesores = g.suc.get(this.id) || []; this.activos = g.activos; this.topologia = true;
      } else if (t === `${P}/control`) this.marcha = texto === 'marcha';
      else if (t === `${P}/control/reiniciar`) { this.productos = []; this.lote = this.reloj = 0; }
      else if (t === `${P}/modo`) this.gemelo = texto === 'gemelo';
      else if (t === `${this.base}/config/set` && this.gemelo) {
        const cambio = JSON.parse(texto);
        for (const [k, v] of Object.entries(cambio)) if (k in this.params) this.params[k] = Number(v);
        this.pub(`${this.base}/params`, this.params, true);
      }
    } catch { /* mensaje mal formado: se ignora */ }
  }

  sellar(datos, conSecuencia = true) {
    const d = { ...datos, ts: Date.now() };
    if (conSecuencia) {
      if (this.saltoPendiente) { this.secuencia += this.saltoPendiente; this.saltoPendiente = 0; }
      d.seq = ++this.secuencia;
    }
    return d;
  }

  evento(t, p, edad) {
    const d = { t, pid: p.pid, etapa: p.etapa };
    if (edad !== undefined) d.edad = Math.round(edad * 1000);
    this.pub(`${this.base}/evento`, this.sellar(d));
  }

  get valido() { return this.topologia && this.activos.has(0) && this.activos.has(7) && this.activos.has(this.id); }

  capacidad() {
    const clave = { CONVEYOR: 'cap', BUFFER: 'K', PACKING: 'n' }[this.tipo];
    if (this.tipo === 'OUTPUT') return MAX_PRODUCTOS;
    return clave ? Math.max(1, Math.min(MAX_PRODUCTOS, Math.round(this.params[clave]))) : 1;
  }

  duracion() {
    const f = this.falla === 'lenta' ? FACTOR_LENTO : 1;
    if (this.tipo === 'CONVEYOR') return this.params.tt * f;
    if (this.tipo.startsWith('MACHINING')) {
      const { tp, cv } = this.params;
      return (cv > 0 ? gamma(1 / cv ** 2, tp * cv ** 2) : tp) * f;
    }
    if (this.tipo === 'QUALITY') return this.params.tq * f;
    return 0;
  }

  nuevo(pid, etapa, edad) {
    return { pid, etapa, edad, entrada: ahoraS(), restante: this.duracion(), listo: false, ofertado: false, tOferta: 0, reintento: 0, bloqueado: null };
  }

  procesar(dt) {
    if (this.tipo === 'FEEDER') {
      const f = this.falla === 'lenta' ? FACTOR_LENTO : 1;
      this.reloj += dt;
      if (this.reloj >= this.params.ta * f && !this.productos.length) {
        this.contador += 1;
        const p = this.nuevo(`${Math.floor(Math.random() * 0xfff).toString(16).toUpperCase()}-${this.contador}`, 'crudo', 0);
        p.listo = true;
        this.productos.push(p);
        this.reloj = 0;
        this.evento('entra', p);
      }
    } else if (this.tipo === 'PACKING') {
      if (this.lote > 0) {
        this.lote -= dt;
        if (this.lote <= 0) for (const p of this.productos) { p.listo = true; p.etapa = 'empacado'; }
      } else if (this.productos.length >= this.capacidad() && !this.productos.some((p) => p.listo)) {
        this.lote = this.params.tk;
      }
    } else if (this.tipo !== 'OUTPUT') {
      for (const p of [...this.productos]) {
        if (p.listo) continue;
        p.restante -= dt;
        if (p.restante > 0) continue;
        if (this.tipo === 'QUALITY') {
          if (Math.random() < this.params.p) {
            this.evento('rechazo', p, p.edad + ahoraS() - p.entrada);
            this.productos.splice(this.productos.indexOf(p), 1);
            continue;
          }
          p.etapa = 'aprobado';
        }
        if (this.tipo.startsWith('MACHINING')) p.etapa = 'mecanizado';
        p.listo = true;
      }
    }
  }

  recibirOferta(d) {
    const ok = this.aceptar(d);
    this.pub(`${this.conf.P}/cubo/${d.de}/respuesta`, { de: this.id, pid: d.pid, ok });
  }

  aceptar(d) {
    if (this.productos.some((p) => p.pid === d.pid)) return true;
    if (!this.marcha || !this.valido || this.productos.length >= this.capacidad() || this.lote > 0) return false;
    const p = this.nuevo(d.pid, d.etapa || 'crudo', (d.edad || 0) / 1000);
    this.productos.push(p);
    this.evento('entra', p);
    if (this.tipo === 'OUTPUT') {
      this.evento('completa', p, p.edad);
      this.ultimaSalida = ahoraS();
      this.productos.splice(this.productos.indexOf(p), 1);
    }
    return true;
  }

  recibirRespuesta(d) {
    const p = this.productos.find((x) => x.pid === d.pid && x.ofertado);
    if (!p) return;
    if (d.ok) this.productos.splice(this.productos.indexOf(p), 1);
    else {
      p.ofertado = false; p.reintento = ahoraS() + PAUSA_REINTENTO; p.bloqueado = p.bloqueado || ahoraS(); this.turno += 1;
    }
  }

  ofrecer() {
    if (!this.sucesores.length) return;
    const ahora = ahoraS();
    const fifo = ['CONVEYOR', 'BUFFER', 'FEEDER'].includes(this.tipo);
    for (const p of this.productos) {
      if (p.ofertado && ahora - p.tOferta > ESPERA_RESPUESTA) { p.ofertado = false; p.bloqueado = p.bloqueado || ahora; this.turno += 1; }
      if (!p.listo || p.ofertado || ahora < p.reintento) { if (fifo) break; continue; }
      const candidatos = this.sucesores.filter((j) => this.activos.has(j));
      if (!candidatos.length) return;
      const destino = candidatos[this.turno % candidatos.length];
      const edad = p.edad + ahora - p.entrada;
      this.pub(`${this.conf.P}/cubo/${destino}/oferta`, { de: this.id, pid: p.pid, etapa: p.etapa, edad: Math.round(edad * 1000) });
      p.ofertado = true; p.tOferta = ahora;
      if (fifo) break;
    }
  }

  estado() {
    if (!this.valido) return 'CONFIG';
    if (!this.marcha) return 'STOP';
    const ahora = ahoraS();
    if (this.productos.some((p) => p.bloqueado && ahora - p.bloqueado > AVISO_BLOQUEO)) return 'WARN';
    if (this.tipo === 'FEEDER') return 'RUN';
    if (this.tipo === 'OUTPUT') return ahora - this.ultimaSalida < 0.8 ? 'RUN' : 'WAIT';
    if (this.tipo === 'PACKING') return this.lote > 0 ? 'RUN' : 'WAIT';
    return this.productos.length ? 'RUN' : 'WAIT';
  }

  ciclo(dt) {
    if (this.falla === 'silencio' || this.falla === 'desconexion') return;
    if (this.marcha && this.valido && this.cliente.connected) { this.procesar(dt); this.ofrecer(); }
    const presente = this.productos.length > 0;
    if (presente !== this.sensor && this.cliente.connected) {
      this.sensor = presente;
      this.pub(`${this.base}/evento`, this.sellar({ t: 'sensor', v: presente ? 1 : 0, ocup: this.productos.length }));
    }
    const e = this.estado();
    this.estadoActual = e;
    const ahora = ahoraS();
    if (e !== this.ultimoEstado || ahora - this.ultimaPub > 3) {
      if (!this.cliente.connected) return;
      this.ultimoEstado = e; this.ultimaPub = ahora;
      this.pub(`${this.base}/estado`, this.sellar({ e, ocup: this.productos.length, cap: this.capacidad(), activo: this.activos.has(this.id) }, false), true);
    }
  }

  aplicarFalla(tipo) {
    this.restablecer();
    if (tipo === 'perdidos') { this.saltoPendiente = 3; return; }
    this.falla = tipo;
    if (tipo === 'desconexion') this.cliente.end(true); // cierre sin DISCONNECT: el broker publica la última voluntad
  }

  restablecer() {
    const estaba = this.falla;
    this.falla = null;
    if (estaba === 'desconexion') this.conectar();
    if (estaba === 'silencio') this.ultimoEstado = null; // vuelve a publicar su estado de inmediato
  }

  cerrar() {
    if (this.cliente?.connected) this.pub(`${this.base}/presencia`, 'offline', true);
    const c = this.cliente;
    setTimeout(() => c.end(), 150);
  }
}

// ---------- interfaz ----------

let cubos = [];
let reloj = null;
let anterior = 0;
const bitacora = [];
const registroFallas = []; // filas del archivo fallas.csv

function anotarFalla(cubo, accion) {
  const t = new Date();
  registroFallas.push([t.toISOString(), t.toLocaleTimeString(), cubo ?? '', cubo != null ? NOMBRES[cubo] : 'todas', accion]);
  // Publica la falla para que el Node-RED de cada grupo la registre en su propio fallas_<grupo>.csv
  const emisor = cubos.find((c) => c.cliente?.connected);
  if (emisor) {
    emisor.cliente.publish(`${emisor.conf.P}/laboratorio/fallas`, JSON.stringify({
      t: t.toISOString(), cubo: cubo ?? null, estacion: cubo != null ? NOMBRES[cubo] : 'todas', accion }), { qos: 1, retain: false });
  }
}

function descargarFallas() {
  const filas = [['hora_iso', 'hora_local', 'cubo', 'estacion', 'accion'], ...registroFallas];
  const texto = filas.map((f) => f.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([texto], { type: 'text/csv' }));
  a.download = 'fallas.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function registrar(texto) {
  bitacora.unshift(`${new Date().toLocaleTimeString()} · ${texto}`);
  bitacora.length = Math.min(bitacora.length, 8);
  $('#sim-bitacora').innerHTML = bitacora.map((l) => `<li>${l}</li>`).join('');
}

function pintar() {
  if (!cubos.length) { $('#sim-tabla').innerHTML = ''; return; }
  $('#sim-tabla').innerHTML = `<table class="tabla-lat"><thead><tr><th>Cubo</th><th>Conexión</th><th>Estado</th><th>Ocup.</th><th>Falla</th></tr></thead><tbody>${
    cubos.map((c) => `<tr><td>${c.id} ${NOMBRES[c.id]}</td><td>${c.falla === 'desconexion' ? 'cortada' : c.cliente.connected ? 'en línea' : '…'}</td>`
      + `<td>${c.falla === 'silencio' ? '(sin publicar)' : c.estadoActual}</td><td>${c.productos.length}</td><td>${c.falla ? FALLAS[c.falla] : ''}</td></tr>`).join('')
  }</tbody></table>`;
}

function iniciar() {
  const conf = {
    url: $('#url-broker').value.trim(),
    P: $('#prefijo').value.trim() || 'droscarl/planta',
    usuario: $('#sim-usuario').value.trim(),
    clave: $('#sim-clave').value,
    disposicion: $('#sim-disposicion').checked,
    estaciones: $('#sim-planta').value === 'completa' ? PLANTA_COMPLETA : LINEA_LAB,
  };
  cubos = conf.estaciones.map((e) => new Cubo(e.id, conf));
  for (const o of $('#sim-cubo').options) o.hidden = !cubos.some((c) => c.id === Number(o.value));
  anterior = ahoraS();
  reloj = setInterval(() => {
    const ahora = ahoraS();
    const dt = Math.min(ahora - anterior, 0.5);
    anterior = ahora;
    for (const c of cubos) c.ciclo(dt);
  }, 50);
  $('#sim-iniciar').textContent = 'Detener simulador';
  $('#sim-fallas').hidden = false;
  registrar(`simulador iniciado con ${cubos.length} cubos en ${conf.url}`);
}

function detener() {
  clearInterval(reloj); reloj = null;
  for (const c of cubos) c.cerrar();
  cubos = [];
  pintar();
  $('#sim-iniciar').textContent = 'Iniciar simulador';
  $('#sim-fallas').hidden = true;
  registrar('simulador detenido');
}

$('#btn-simulador').addEventListener('click', () => {
  const panel = $('#panel-simulador');
  panel.hidden = !panel.hidden;
  if (!panel.hidden) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('#sim-descargar').addEventListener('click', descargarFallas);
$('#sim-iniciar').addEventListener('click', () => (reloj ? detener() : iniciar()));
$('#sim-aplicar').addEventListener('click', () => {
  const c = cubos.find((x) => x.id === Number($('#sim-cubo').value));
  const tipo = $('#sim-falla').value;
  if (!c) return;
  c.aplicarFalla(tipo);
  anotarFalla(c.id, FALLAS[tipo]);
  registrar(`${FALLAS[tipo]} en el cubo ${c.id} ${NOMBRES[c.id]}`);
  pintar();
});
$('#sim-restablecer').addEventListener('click', () => {
  for (const c of cubos) c.restablecer();
  anotarFalla(null, 'Restablecer todo');
  registrar('todas las fallas restablecidas');
  pintar();
});
setInterval(pintar, 500);
window.addEventListener('beforeunload', () => { for (const c of cubos) c.cerrar(); });
window.simuladorPlanta = { get cubos() { return cubos; }, iniciar, detener };
