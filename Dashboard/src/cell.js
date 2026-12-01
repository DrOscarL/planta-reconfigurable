// Celda de clasificación (primera implementación física). Sin Three.js ni DOM.
//
// Cinta 1 (alimentación e inspección): magazín → sensor de entrada → lector RFID
// → cámara + AprilTag → zona S_pick. Un brazo pick-and-place tipo SCARA
// (2 ejes + eje Z + pinza) toma el cubo en S_pick y lo deja en la Zona A o B de la Cinta 2.
//
// La simulación (simulation.js) solo ve una fila de estaciones: las cinco de CELL_STATIONS.
// Cuando el cubo termina en S_pick entra en fase "exiting": ese tramo es el brazo llevándolo
// a su zona, y aquí se calcula su posición.

export const CELL = {
  beltZ: 1.5,
  entryX: -7.2,
  beltEndX: 2.0,
  arm: { x: 3.0, z: -0.6, l1: 1.9, l2: 1.9, linkY: 2.05, home: { x: 3.4, z: 1.2 } },
  belt2: { x: 5.8, zMin: -4.4, zMax: 2.4 },
  zones: { A: { x: 5.8, z: -2.7 }, B: { x: 5.8, z: 0.3 } },
  carry: 0.3, // tramo final tras S_pick (el cubo ya está en su zona; solo se retira de la simulación)
};

// Estaciones en orden de flujo. `short` es el texto de la etiqueta 3D.
export const CELL_STATIONS = [
  { id: 'MAGAZIN', label: 'Magazín', short: 'MAGAZÍN', icon: '▽', color: 0x59a8ff, type: 'Paso 1 · Alimentación automática', x: -6.6, duration: () => 1.0 },
  { id: 'ENTRADA', label: 'Sensor de entrada', short: 'ENTRADA', icon: '•', color: 0xf1b94f, type: 'Detección de cubo', x: -4.6, duration: () => 0.5, doneMessage: (cube) => `Cubo #${cube.id} detectado en el sensor de entrada` },
  { id: 'RFID', label: 'Lector RFID', short: 'RFID', icon: '◎', color: 0xae83ff, type: 'Paso 2 · Identificación', x: -2.8, duration: () => 0.9, doneMessage: (cube) => `Cubo #${cube.id} identificado por RFID: ${cube.kind.name}` },
  { id: 'CAMARA', label: 'Cámara + AprilTag', short: 'CÁMARA', icon: '⌕', color: 0x49d59e, type: 'Paso 3 · Inspección visual', x: -1.0, duration: () => 1.4, doneMessage: (cube) => `Cubo #${cube.id} aprobó la inspección visual` },
  { id: 'SPICK', label: 'Zona S_pick', short: 'S_PICK', icon: '⬡', color: 0xf27c8f, type: 'Pasos 4 y 5 · Pick and place', x: 0.8, duration: (random) => 3.8 + random() * 0.6 },
];

// Regla de clasificación (como en el esquema): azul → Zona A, rojo → Zona B.
// El esquema no asigna el verde: se reparte alternando A y B.
export const CUBE_KINDS = [
  { name: 'azul', color: 0x3b82f6, zone: 'A' },
  { name: 'rojo', color: 0xef4444, zone: 'B' },
  { name: 'verde', color: 0x22c55e, zone: null },
];

let nextGreenZone = 'A';
export function assignCube(product, random = Math.random) {
  const kind = CUBE_KINDS[Math.floor(random() * CUBE_KINDS.length)];
  product.kind = kind;
  if (kind.zone) {
    product.zone = kind.zone;
  } else {
    product.zone = nextGreenZone;
    nextGreenZone = nextGreenZone === 'A' ? 'B' : 'A';
  }
}

export function cellMessage(event) {
  if (event.type === 'spawn') return `Cubo #${event.product.id} (${event.product.kind.name}) salió del magazín`;
  if (event.type === 'complete') return `Cubo #${event.product.id} clasificado en Zona ${event.product.zone}`;
  return event.message;
}

// Misma forma que buildProcess() de topology.js, para que main.js trate ambos modos igual.
export function buildCellProcess() {
  const { beltZ, entryX, beltEndX, belt2 } = CELL;
  const segment = (a, b, dx, dz) => ({ a, b, dx, dz, len: Math.hypot(b.x - a.x, b.z - a.z), startS: 0, cornerStart: false, cornerEnd: false });
  const belt1 = segment({ x: entryX, z: beltZ }, { x: beltEndX, z: beltZ }, 1, 0);
  const belt2Segment = segment({ x: belt2.x, z: belt2.zMin }, { x: belt2.x, z: belt2.zMax }, 0, 1);
  const stationS = CELL_STATIONS.map((station) => station.x - entryX);
  const nodes = CELL_STATIONS.map((station) => station.id);
  return {
    isCell: true,
    order: CELL_STATIONS.map((station) => ({ type: station.id, x: station.x, z: beltZ, rotation: 0 })),
    segments: [belt1],
    belts: [belt1, belt2Segment],
    // esquinas del área de la celda, solo para encuadrar la cámara
    vertices: [{ x: entryX - 0.8, z: belt2.zMin - 0.6 }, { x: belt2.x + 1.2, z: beltZ + 1.4 }],
    stationS,
    entryS: 0,
    exitS: stationS[stationS.length - 1] + CELL.carry,
    graph: { nodes, edges: nodes.slice(1).map((id, i) => [nodes[i], id]) },
  };
}

/* ---------- Movimiento del cubo y del brazo ---------- */
// Todo el pick-and-place ocurre mientras la simulación procesa el cubo en S_pick, así el brazo
// nunca atiende dos cubos a la vez. `progress` (0..1) avanza durante ese tiempo:
//   0.00–0.18 el brazo llega a S_pick   0.18–0.32 baja      0.32–0.38 cierra la pinza
//   0.38–0.50 sube con el cubo          0.50–0.86 gira hasta la zona
//   0.86–0.94 baja y deja el cubo       0.94–1.00 abre la pinza y sube

const CUBE_Y = 0.51;
const HOVER_Y = 1.7; // altura de la punta del brazo en reposo
const GRASP_Y = 1.0; // altura de la punta al tomar el cubo
const GRIP_OFFSET = 0.49; // la punta del brazo queda esta altura sobre el centro del cubo
const LIFT = HOVER_Y - GRASP_Y;
const clamp01 = (value) => Math.min(1, Math.max(0, value));
const smooth = (t) => t * t * (3 - 2 * t);
const lastStation = CELL_STATIONS[CELL_STATIONS.length - 1];
const S_PICK = { x: lastStation.x, z: CELL.beltZ };

// Posición del cubo y de la punta del brazo durante el pick-and-place.
export function pickPlace(progress, zone) {
  const place = CELL.zones[zone];
  let cube;
  if (progress < 0.38) {
    cube = { ...S_PICK, y: CUBE_Y };
  } else if (progress < 0.5) {
    cube = { ...S_PICK, y: CUBE_Y + LIFT * smooth((progress - 0.38) / 0.12) };
  } else if (progress < 0.86) {
    const e = (progress - 0.5) / 0.36;
    cube = { ...carryPoint(zone, smooth(e)), y: CUBE_Y + LIFT + 0.3 * Math.sin(Math.PI * e) };
  } else {
    cube = { x: place.x, z: place.z, y: CUBE_Y + LIFT * (1 - smooth(clamp01((progress - 0.86) / 0.08))) };
  }
  let tip;
  if (progress < 0.18) tip = { ...S_PICK, y: HOVER_Y, closed: false };
  else if (progress < 0.32) tip = { ...S_PICK, y: HOVER_Y - LIFT * smooth((progress - 0.18) / 0.14), closed: false };
  else if (progress < 0.38) tip = { ...S_PICK, y: GRASP_Y, closed: progress >= 0.35 };
  else if (progress < 0.94) tip = { x: cube.x, z: cube.z, y: cube.y + GRIP_OFFSET, closed: true };
  else tip = { x: place.x, z: place.z, y: CUBE_Y + GRIP_OFFSET + (HOVER_Y - CUBE_Y - GRIP_OFFSET) * smooth((progress - 0.94) / 0.06), closed: false };
  return { cube, tip };
}

// Punto del traslado: el brazo gira alrededor de su base, por el camino angular más corto.
export function carryPoint(zone, e) {
  const { x: bx, z: bz } = CELL.arm;
  const from = { x: lastStation.x - bx, z: CELL.beltZ - bz };
  const to = { x: CELL.zones[zone].x - bx, z: CELL.zones[zone].z - bz };
  const a0 = Math.atan2(from.z, from.x);
  const turn = Math.atan2(to.z, to.x) - a0;
  const da = Math.atan2(Math.sin(turn), Math.cos(turn));
  const radius = Math.hypot(from.x, from.z) * (1 - e) + Math.hypot(to.x, to.z) * e;
  const angle = a0 + da * e;
  return { x: bx + radius * Math.cos(angle), z: bz + radius * Math.sin(angle) };
}

// Posición 3D del cubo según el estado que calcula la simulación.
export function cubePose(product) {
  if (product.phase === 'exiting') return { ...CELL.zones[product.zone], y: CUBE_Y };
  if (product.phase === 'processing' && product.station === CELL_STATIONS.length - 1) {
    return pickPlace(product.progress, product.zone).cube;
  }
  return { x: CELL.entryX + product.x, y: CUBE_Y, z: CELL.beltZ };
}

// A dónde debe ir la punta del brazo. `exact` = debe seguir al cubo sin retraso (lo lleva en la pinza).
export function armTarget(picking) {
  if (picking && picking.phase === 'processing') {
    const { tip } = pickPlace(picking.progress, picking.zone);
    return { ...tip, exact: picking.progress >= 0.32 && picking.progress < 0.94 };
  }
  return { x: CELL.arm.home.x, z: CELL.arm.home.z, y: HOVER_Y, closed: false, exact: false };
}
