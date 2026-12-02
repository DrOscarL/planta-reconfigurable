// Construcción del grafo G = (V, E) a partir de la disposición física. Sin Three.js ni DOM.
//
// Regla: existe la arista (i, j) si la estación j ocupa una celda de salida de i,
//   p_j = p_i + d_k(θ_i),  d_k ∈ D(τ_i)
// donde D(τ) son las salidas del tipo (ver estaciones.js) giradas según la orientación.

import { ESTACIONES, MATRIZ } from './estaciones.js';

// Frente según `rotation` (convención del detector): 0 abajo, 90 derecha, 180 arriba, 270 izquierda.
const FRENTES = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] };

export function frente(rotation) {
  return FRENTES[((Math.round(rotation / 90) * 90) % 360 + 360) % 360];
}

// Celdas de salida de una estación (fila, columna).
export function celdasDeSalida({ id, row, col, rotation }) {
  const [fr, fc] = frente(rotation);
  const [ir, ic] = [-fc, fr]; // izquierda = frente girado 90° antihorario
  return ESTACIONES[id].salidas.map(([a, b]) => ({ row: row + a * fr + b * ir, col: col + a * fc + b * ic }));
}

// Limpia la disposición: IDs válidos, sin repetir, dentro de la matriz, sin celdas compartidas.
export function normalizar(entrada) {
  const problemas = [];
  const vistos = new Set();
  const celdas = new Set();
  const lista = [];
  for (const item of Array.isArray(entrada) ? entrada : []) {
    const id = Number(item?.id);
    const row = Number(item?.row);
    const col = Number(item?.col);
    if (!Number.isInteger(id) || !ESTACIONES[id]) { problemas.push(`ID desconocido: ${item?.id}`); continue; }
    if (vistos.has(id)) { problemas.push(`${ESTACIONES[id].nombre} aparece dos veces`); continue; }
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0 || row >= MATRIZ.rows || col >= MATRIZ.cols) {
      problemas.push(`${ESTACIONES[id].nombre} está fuera de la matriz`); continue;
    }
    const clave = `${row},${col}`;
    if (celdas.has(clave)) { problemas.push(`Celda F${row + 1} C${col + 1} ocupada dos veces`); continue; }
    vistos.add(id);
    celdas.add(clave);
    const rotation = ((Math.round(Number(item.rotation || 0) / 90) * 90) % 360 + 360) % 360;
    lista.push({ id, row, col, rotation });
  }
  return { lista, problemas };
}

export function construirGrafo(entrada) {
  const { lista, problemas } = normalizar(entrada);
  const porCelda = new Map(lista.map((e) => [`${e.row},${e.col}`, e]));
  const nodos = new Map(lista.map((e) => [e.id, { ...e, def: ESTACIONES[e.id] }]));
  const sucesores = new Map(lista.map((e) => [e.id, []]));
  const predecesores = new Map(lista.map((e) => [e.id, []]));
  const aristas = [];

  for (const e of lista) {
    for (const celda of celdasDeSalida(e)) {
      const destino = porCelda.get(`${celda.row},${celda.col}`);
      if (!destino || destino.id === 0) continue; // nada entra a la alimentación
      aristas.push([e.id, destino.id]);
      sucesores.get(e.id).push(destino.id);
      predecesores.get(destino.id).push(e.id);
    }
  }

  // Estaciones activas: alcanzables desde la alimentación y que llegan a la salida.
  const alcanza = (inicio, vecinos) => {
    const visto = new Set();
    const pila = nodos.has(inicio) ? [inicio] : [];
    while (pila.length) {
      const n = pila.pop();
      if (visto.has(n)) continue;
      visto.add(n);
      pila.push(...vecinos.get(n));
    }
    return visto;
  };
  const desdeAlimentacion = alcanza(0, sucesores);
  const haciaSalida = alcanza(7, predecesores);
  const activos = new Set([...desdeAlimentacion].filter((n) => haciaSalida.has(n)));

  if (!nodos.has(0)) problemas.push('Falta la estación de Alimentación (ID 0)');
  if (!nodos.has(7)) problemas.push('Falta la estación de Salida (ID 7)');
  if (nodos.has(0) && nodos.has(7) && !activos.has(7)) problemas.push('No existe un camino desde Alimentación hasta Salida');

  const ciclo = tieneCiclo(activos, sucesores);
  if (ciclo) problemas.push('El flujo forma un ciclo: revisa la orientación de los cubos');

  const desconectadas = [...nodos.keys()].filter((id) => !activos.has(id));
  for (const id of desconectadas) {
    if (nodos.has(0) && nodos.has(7) && activos.has(7)) problemas.push(`${ESTACIONES[id].nombre} no participa del flujo`);
  }

  const valido = activos.has(0) && activos.has(7) && !ciclo;
  return { nodos, aristas, sucesores, predecesores, activos, desconectadas, problemas, valido };
}

function tieneCiclo(activos, sucesores) {
  const estado = new Map(); // 1 = visitando, 2 = terminado
  const visitar = (n) => {
    estado.set(n, 1);
    for (const m of sucesores.get(n)) {
      if (!activos.has(m)) continue;
      if (estado.get(m) === 1) return true;
      if (!estado.has(m) && visitar(m)) return true;
    }
    estado.set(n, 2);
    return false;
  };
  return [...activos].some((n) => !estado.has(n) && visitar(n));
}

// Orden topológico de las estaciones activas (sirve para dibujar y para el modelo).
export function ordenTopologico(grafo) {
  const grado = new Map([...grafo.activos].map((n) => [n, grafo.predecesores.get(n).filter((m) => grafo.activos.has(m)).length]));
  const cola = [...grado].filter(([, g]) => g === 0).map(([n]) => n);
  const orden = [];
  while (cola.length) {
    const n = cola.shift();
    orden.push(n);
    for (const m of grafo.sucesores.get(n)) {
      if (!grafo.activos.has(m)) continue;
      grado.set(m, grado.get(m) - 1);
      if (grado.get(m) === 0) cola.push(m);
    }
  }
  return orden;
}
