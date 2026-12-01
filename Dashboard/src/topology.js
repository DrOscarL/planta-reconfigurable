// Topología de la planta: dónde está cada estación en la matriz y cómo se
// deduce de ahí el proceso. Sin Three.js ni DOM.
//
// Formato de la disposición (es el mismo que entregará la detección por cámara):
//   [{ type: 'FEEDER', row: 2, col: 1, rotation: 0 }, ...]
//   - type: FEEDER | CONVEYOR | PROCESS | QUALITY | OUTPUT (una de cada una como máximo)
//   - row, col: celda de la matriz, desde 0
//   - rotation: orientación en grados (0, 90, 180, 270)
//
// Reglas para construir el proceso:
//   - El orden del flujo sigue el tipo de estación (STATION_ORDER).
//   - FEEDER y OUTPUT son obligatorias; las demás se pueden quitar.
//   - Entre estaciones consecutivas, el cubo viaja por una ruta en L:
//     primero en horizontal (columnas) y luego en vertical (filas).

export const GRID = { cols: 7, rows: 5, cell: 2.7 };
export const STATION_ORDER = ['FEEDER', 'CONVEYOR', 'PROCESS', 'QUALITY', 'OUTPUT'];
export const REQUIRED = ['FEEDER', 'OUTPUT'];
export const ENTRY_STUB = 0.85; // tramo de cinta antes de la primera estación
export const EXIT_STUB = 1.05; // tramo de cinta después de la última

export const DEFAULT_LAYOUT = STATION_ORDER.map((type, index) => ({ type, row: 2, col: index + 1, rotation: 0 }));

// Centro de una celda en coordenadas del mundo 3D (la matriz queda centrada en el origen).
export function cellToWorld({ row, col }) {
  return {
    x: (col - (GRID.cols - 1) / 2) * GRID.cell,
    z: (row - (GRID.rows - 1) / 2) * GRID.cell,
  };
}

// Limpia y valida una disposición cualquiera (por ejemplo la que llegue de la cámara).
// Descarta lo inválido y lo explica en `issues`. `ok` indica si se puede construir el proceso.
export function normalizeLayout(raw) {
  if (!Array.isArray(raw)) {
    return { ok: false, layout: [], issues: ['La disposición debe ser una lista de estaciones.'] };
  }
  const issues = [];
  const types = new Set();
  const cells = new Set();
  const layout = [];
  for (const item of raw) {
    const type = String(item?.type ?? '').toUpperCase();
    if (!STATION_ORDER.includes(type)) {
      issues.push(`Tipo de estación desconocido: ${item?.type}`);
      continue;
    }
    if (types.has(type)) {
      issues.push(`Estación repetida: ${type}`);
      continue;
    }
    const row = Number(item.row);
    const col = Number(item.col);
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= GRID.rows || col < 0 || col >= GRID.cols) {
      issues.push(`${type} está fuera de la matriz`);
      continue;
    }
    const key = `${row},${col}`;
    if (cells.has(key)) {
      issues.push(`Celda ocupada: fila ${row + 1}, columna ${col + 1}`);
      continue;
    }
    const turns = Number.isFinite(Number(item.rotation)) ? Math.round(Number(item.rotation) / 90) : 0;
    const rotation = (((turns * 90) % 360) + 360) % 360;
    types.add(type);
    cells.add(key);
    layout.push({ type, row, col, rotation });
  }
  for (const required of REQUIRED) {
    if (!types.has(required)) issues.push(`Falta la estación ${required}`);
  }
  return { ok: REQUIRED.every((type) => types.has(type)), layout, issues };
}

function unit(a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  return { dx: dx / length, dz: dz / length, length };
}

// Construye el proceso a partir de una disposición ya normalizada:
// orden de las estaciones, grafo G = (V, E) y la ruta (polilínea) que recorren los cubos.
export function buildProcess(layout) {
  const order = [...layout].sort((a, b) => STATION_ORDER.indexOf(a.type) - STATION_ORDER.indexOf(b.type));
  const world = order.map(cellToWorld);

  // Vértices de la ruta entre estaciones (con un codo cuando cambia de fila y de columna).
  const route = [world[0]];
  const stationVertex = [0];
  for (let i = 1; i < world.length; i += 1) {
    const from = world[i - 1];
    const to = world[i];
    if (from.x !== to.x && from.z !== to.z) route.push({ x: to.x, z: from.z });
    route.push(to);
    stationVertex.push(route.length - 1);
  }

  // Tramos de entrada y salida, prolongando la dirección del primer y el último tramo.
  const first = unit(route[0], route[1]);
  const lastIndex = route.length - 1;
  const end = unit(route[lastIndex - 1], route[lastIndex]);
  const vertices = [
    { x: route[0].x - first.dx * ENTRY_STUB, z: route[0].z - first.dz * ENTRY_STUB },
    ...route,
    { x: route[lastIndex].x + end.dx * EXIT_STUB, z: route[lastIndex].z + end.dz * EXIT_STUB },
  ];

  const distances = [0];
  const segments = [];
  for (let k = 0; k < vertices.length - 1; k += 1) {
    const { dx, dz, length } = unit(vertices[k], vertices[k + 1]);
    segments.push({ a: vertices[k], b: vertices[k + 1], dx, dz, len: length, startS: distances[k], cornerStart: false, cornerEnd: false });
    distances.push(distances[k] + length);
  }
  for (let k = 1; k < segments.length; k += 1) {
    const turns = segments[k - 1].dx !== segments[k].dx || segments[k - 1].dz !== segments[k].dz;
    segments[k - 1].cornerEnd = turns;
    segments[k].cornerStart = turns;
  }

  const nodes = order.map((station) => station.type);
  return {
    order, // estaciones en el orden del flujo (con fila, columna y orientación)
    segments,
    vertices,
    stationS: stationVertex.map((index) => distances[index + 1]), // distancia de cada estación sobre la ruta
    entryS: 0,
    exitS: distances[distances.length - 1],
    graph: { nodes, edges: nodes.slice(1).map((type, i) => [nodes[i], type]) },
  };
}

// Posición en el plano (x, z) de un punto situado a `s` unidades del inicio de la ruta.
export function pointAt(process, s) {
  const { segments, exitS } = process;
  const d = Math.min(Math.max(s, 0), exitS);
  for (const seg of segments) {
    if (d <= seg.startS + seg.len) {
      const t = d - seg.startS;
      return { x: seg.a.x + seg.dx * t, z: seg.a.z + seg.dz * t };
    }
  }
  const last = segments[segments.length - 1];
  return { x: last.b.x, z: last.b.z };
}
