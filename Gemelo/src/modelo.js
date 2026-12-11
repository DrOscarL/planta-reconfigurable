// Modelo matemático de capacidad de la planta. Sin Three.js ni DOM.
//
// Cada estación i tiene una capacidad μ_i [productos/s]:
//   Alimentación λ = 1/ta · Transporte cap/tt · Mecanizado 1/tp · Inspección 1/tq · Empaquetado n/tk
//   Almacén y Salida no limitan.
// El throughput máximo es el flujo máximo de Alimentación a Salida en el grafo, con la capacidad
// en los nodos. Después de Inspección solo continúa la fracción (1 − p), por lo que las capacidades
// aguas abajo se expresan en unidades de entrada dividiéndolas por (1 − p).
//   TH = F_max · (1 − p)
// El corte mínimo identifica el cuello de botella. Con variabilidad y almacenes finitos, el
// throughput real queda bajo este límite: esa diferencia es lo que se observa en el gemelo.

import { ESTACIONES } from './estaciones.js';

const INF = 1e9;

export function capacidad(id, p) {
  switch (ESTACIONES[id].type) {
    case 'FEEDER': return 1 / p.ta;
    case 'CONVEYOR': return p.cap / p.tt;
    case 'MACHINING_A':
    case 'MACHINING_B': return 1 / p.tp;
    case 'QUALITY': return 1 / p.tq;
    case 'ROBOT_CELL': return 1 / p.tc;
    case 'PACKING': return p.n / p.tk;
    default: return INF;
  }
}

// grafo: resultado de construirGrafo · params: Map id → parámetros vigentes
export function predecir(grafo, params) {
  if (!grafo.valido) return null;
  const activos = [...grafo.activos];
  const inspeccion = grafo.activos.has(5);
  const p = inspeccion ? params.get(5).p : 0;
  const aguasAbajo = inspeccion ? alcanzables(grafo, 5) : new Set();

  // Grafo con nodos divididos: entrada 2k, salida 2k+1.
  const indice = new Map(activos.map((id, k) => [id, k]));
  const n = activos.length * 2;
  const cap = Array.from({ length: n }, () => new Float64Array(n));
  for (const id of activos) {
    const k = indice.get(id);
    let mu = capacidad(id, params.get(id));
    if (aguasAbajo.has(id) && id !== 5) mu = mu >= INF ? INF : mu / (1 - p);
    cap[2 * k][2 * k + 1] = mu;
    for (const m of grafo.sucesores.get(id)) if (indice.has(m)) cap[2 * k + 1][2 * indice.get(m)] = INF;
  }
  const s = 2 * indice.get(0);
  const t = 2 * indice.get(7) + 1;
  const { flujo, residual } = flujoMaximo(cap, s, t);

  // Corte mínimo: nodos cuya entrada es alcanzable en el residual y su salida no.
  const visto = new Set([s]);
  const pila = [s];
  while (pila.length) {
    const u = pila.pop();
    for (let v = 0; v < n; v++) if (residual[u][v] > 1e-12 && !visto.has(v)) { visto.add(v); pila.push(v); }
  }
  const cuello = activos.filter((id) => visto.has(2 * indice.get(id)) && !visto.has(2 * indice.get(id) + 1));

  return {
    th: flujo * (1 - p), // productos/s que llegan a Salida
    entrada: flujo, // productos/s que ingresan a la línea
    lambda: 1 / params.get(0).ta,
    p,
    cuello, // IDs de las estaciones del corte mínimo
  };
}

function alcanzables(grafo, inicio) {
  const visto = new Set();
  const pila = [inicio];
  while (pila.length) {
    const u = pila.pop();
    if (visto.has(u) || !grafo.activos.has(u)) continue;
    visto.add(u);
    pila.push(...grafo.sucesores.get(u));
  }
  return visto;
}

// Edmonds-Karp sobre una matriz de capacidades (el grafo es pequeño: a lo más 16 nodos).
function flujoMaximo(cap, s, t) {
  const n = cap.length;
  const residual = cap.map((fila) => Float64Array.from(fila));
  let flujo = 0;
  for (;;) {
    const previo = new Int32Array(n).fill(-1);
    previo[s] = s;
    const cola = [s];
    while (cola.length && previo[t] === -1) {
      const u = cola.shift();
      for (let v = 0; v < n; v++) if (previo[v] === -1 && residual[u][v] > 1e-12) { previo[v] = u; cola.push(v); }
    }
    if (previo[t] === -1) break;
    let delta = Infinity;
    for (let v = t; v !== s; v = previo[v]) delta = Math.min(delta, residual[previo[v]][v]);
    for (let v = t; v !== s; v = previo[v]) {
      residual[previo[v]][v] -= delta;
      residual[v][previo[v]] += delta;
    }
    flujo += delta;
    if (flujo >= INF / 2) break;
  }
  return { flujo, residual };
}
