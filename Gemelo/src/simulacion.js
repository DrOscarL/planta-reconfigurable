// Simulación de eventos sobre el grafo de la planta. Sin Three.js ni DOM.
//
// Cada estación admite un número máximo de productos (capacidad). Un producto terminado pasa a
// una estación sucesora con espacio; si ninguna tiene espacio, queda bloqueado donde está.
// Cuando hay varias sucesoras (almacén → mecanizados en paralelo) se reparte por turnos.
// Los parámetros se leen en cada paso, así que un cambio confirmado por el cubo se aplica de inmediato.

import { ESTACIONES } from './estaciones.js';
import { ordenTopologico } from './grafo.js';

const AVISO_BLOQUEO = 1.5; // s bloqueado para pasar a WARN
const CALENTAMIENTO = 30; // s que se descartan tras iniciar o cambiar algo (transitorio)
const DT_MAX = 0.05; // paso interno de integración

export function crearSimulacion({ aleatorio = Math.random } = {}) {
  let grafo = null;
  let params = null; // Map id → parámetros
  let orden = [];
  let est = new Map(); // id → { productos: [], reloj, turno, procesando, ultimaSalida }
  let productos = [];
  let t = 0;
  let siguienteId = 1;
  let totalSalidas = 0;
  let totalRechazos = 0;
  // Medición en régimen: se acumula desde el fin del calentamiento.
  let medicion = null;

  const tipo = (id) => ESTACIONES[id].type;

  function capacidadDe(id) {
    const p = params.get(id);
    switch (tipo(id)) {
      case 'CONVEYOR': return Math.max(1, Math.round(p.cap));
      case 'BUFFER': return Math.max(1, Math.round(p.K));
      case 'PACKING': return Math.max(1, Math.round(p.n));
      case 'OUTPUT': return Infinity;
      default: return 1;
    }
  }

  // Tiempo de proceso de un producto al entrar a la estación.
  function duracion(id) {
    const p = params.get(id);
    switch (tipo(id)) {
      case 'CONVEYOR': return p.tt;
      case 'MACHINING_A':
      case 'MACHINING_B':
        // Distribución gamma con media tp y coeficiente de variación cv (siempre positiva).
        return p.cv > 0 ? gamma(1 / (p.cv * p.cv), aleatorio) * p.tp * p.cv * p.cv : p.tp;
      case 'QUALITY': return p.tq;
      case 'ROBOT_CELL':
        return p.cv > 0 ? gamma(1 / (p.cv * p.cv), aleatorio) * p.tc * p.cv * p.cv : p.tc;
      default: return 0;
    }
  }

  function reiniciar() {
    est = new Map();
    productos = [];
    t = 0;
    siguienteId = 1;
    totalSalidas = 0;
    totalRechazos = 0;
    reiniciarMedicion();
    if (!grafo) return;
    for (const id of grafo.activos) est.set(id, { productos: [], reloj: Infinity, turno: 0, lote: 0, ultimaSalida: -Infinity });
  }

  function configurar(nuevoGrafo, nuevosParams) {
    grafo = nuevoGrafo;
    params = nuevosParams;
    orden = grafo.valido ? ordenTopologico(grafo) : [];
    reiniciar();
  }

  function entrar(producto, id) {
    const desde = producto.estacion;
    producto.estacion = id;
    producto.desde = desde;
    producto.tCambio = t;
    producto.listo = false;
    producto.bloqueadoDesde = null;
    producto.restante = duracion(id);
    est.get(id).productos.push(producto);
  }

  function retirar(producto) {
    const lista = est.get(producto.estacion).productos;
    lista.splice(lista.indexOf(producto), 1);
  }

  // Reinicia los indicadores (no la producción): se llama al cambiar un parámetro.
  function reiniciarMedicion() {
    medicion = { desde: t + CALENTAMIENTO, iniciada: false, salidas: 0, rechazos: 0, sumaW: 0, areaWip: 0 };
  }

  function salir(producto, rechazado) {
    productos.splice(productos.indexOf(producto), 1);
    if (rechazado) totalRechazos++;
    else totalSalidas++;
    if (!medicion.iniciada) return;
    medicion.sumaW += t - producto.nacio;
    if (rechazado) medicion.rechazos++;
    else medicion.salidas++;
  }

  // Avanza la producción interna de cada estación.
  function procesar(dt) {
    for (const id of orden) {
      const e = est.get(id);
      const p = params.get(id);
      switch (tipo(id)) {
        case 'FEEDER': {
          e.reloj = Math.min(e.reloj, p.ta) - dt;
          if (e.reloj <= 0 && e.productos.length === 0) {
            const producto = { id: siguienteId++, nacio: t, etapa: 'crudo', estacion: null };
            productos.push(producto);
            entrar(producto, id);
            producto.listo = true;
            e.reloj = p.ta;
          }
          break;
        }
        case 'PACKING': {
          // Espera completar el lote y luego lo empaca en tk segundos.
          if (e.lote > 0) {
            e.lote -= dt;
            if (e.lote <= 0) for (const pr of e.productos) { pr.listo = true; pr.etapa = 'empacado'; }
          } else if (e.productos.length >= Math.round(p.n) && e.productos.every((pr) => !pr.listo)) {
            e.lote = p.tk;
          }
          break;
        }
        case 'OUTPUT': {
          for (const pr of [...e.productos]) {
            retirar(pr);
            salir(pr, false);
            e.ultimaSalida = t;
          }
          break;
        }
        default: {
          for (const pr of [...e.productos]) {
            if (pr.listo) continue;
            pr.restante -= dt;
            if (pr.restante > 0) continue;
            if (tipo(id) === 'QUALITY') {
              if (aleatorio() < p.p) {
                retirar(pr);
                salir(pr, true);
                continue;
              }
              pr.etapa = 'aprobado';
            }
            if (tipo(id).startsWith('MACHINING')) pr.etapa = 'mecanizado';
            pr.listo = true;
          }
        }
      }
    }
  }

  // Mueve productos terminados hacia sucesoras con espacio, empezando por el final de la línea.
  function transferir() {
    for (const id of [...orden].reverse()) {
      const e = est.get(id);
      const fifo = tipo(id) === 'CONVEYOR' || tipo(id) === 'BUFFER';
      const destinos = grafo.sucesores.get(id).filter((m) => grafo.activos.has(m));
      for (const pr of [...e.productos]) {
        if (!pr.listo) { if (fifo) break; continue; }
        let movido = false;
        for (let k = 0; k < destinos.length; k++) {
          const destino = destinos[(e.turno + k) % destinos.length];
          if (est.get(destino).productos.length < capacidadDe(destino) && est.get(destino).lote <= 0) {
            retirar(pr);
            entrar(pr, destino);
            e.turno = (e.turno + k + 1) % destinos.length;
            movido = true;
            break;
          }
        }
        if (!movido) {
          if (pr.bloqueadoDesde === null) pr.bloqueadoDesde = t;
          if (fifo) break; // en una cinta o almacén nadie adelanta al primero
        }
      }
    }
  }

  function paso(dtTotal) {
    if (!grafo?.valido) return;
    let resto = dtTotal;
    while (resto > 1e-9) {
      const dt = Math.min(DT_MAX, resto);
      resto -= dt;
      t += dt;
      if (!medicion.iniciada && t >= medicion.desde) {
        medicion = { ...medicion, iniciada: true, desde: t };
      }
      procesar(dt);
      transferir();
      if (medicion.iniciada) medicion.areaWip += productos.length * dt;
    }
  }

  function estadoDe(id) {
    const e = est.get(id);
    if (!e) return 'CONFIG';
    const bloqueado = e.productos.some((pr) => pr.bloqueadoDesde !== null && t - pr.bloqueadoDesde >= AVISO_BLOQUEO);
    if (bloqueado) return 'WARN';
    switch (tipo(id)) {
      case 'FEEDER': return 'RUN';
      case 'OUTPUT': return t - e.ultimaSalida < 0.8 ? 'RUN' : 'WAIT';
      case 'PACKING': return e.lote > 0 ? 'RUN' : 'WAIT';
      default: return e.productos.length ? 'RUN' : 'WAIT';
    }
  }

  // Indicadores en régimen (desde el fin del calentamiento). `listo` = hay datos suficientes.
  function indicadores() {
    const m = medicion;
    const periodo = m.iniciada ? t - m.desde : 0;
    const dejan = m.salidas + m.rechazos;
    return {
      t,
      listo: periodo >= 20 && m.salidas > 0,
      periodo,
      calentando: Math.max(0, m.desde - t),
      th: periodo > 0 ? m.salidas / periodo : 0, // productos/s que llegan a Salida
      thTotal: periodo > 0 ? dejan / periodo : 0, // productos/s que dejan el sistema (incluye rechazos)
      wip: productos.length,
      wipPromedio: periodo > 0 ? m.areaWip / periodo : 0, // L
      w: dejan ? m.sumaW / dejan : 0, // W [s]
      salidas: totalSalidas,
      rechazos: totalRechazos,
    };
  }

  return {
    configurar,
    reiniciar,
    reiniciarMedicion,
    paso,
    estadoDe,
    indicadores,
    get productos() { return productos; },
    get tiempo() { return t; },
    ocupacion: (id) => est.get(id)?.productos.length ?? 0,
    capacidadDe: (id) => (params ? capacidadDe(id) : 0),
  };
}

// Muestra de una gamma(k, 1) por el método de Marsaglia y Tsang.
function gamma(k, aleatorio) {
  if (k < 1) return gamma(k + 1, aleatorio) * Math.pow(1 - aleatorio(), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do {
      x = Math.sqrt(-2 * Math.log(1 - aleatorio())) * Math.cos(2 * Math.PI * aleatorio());
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = 1 - aleatorio();
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}
