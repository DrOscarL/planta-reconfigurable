// Catálogo de las estaciones (0 a 7 son los cubos originales; 8 es la celda robotizada, por ahora solo virtual). El índice es el ID del AprilTag y del cubo.
// Debe coincidir con Integracion/CONTRATO_MQTT.md y con el firmware de los cubos.

export const MATRIZ = { cols: 7, rows: 5 };

// Desplazamientos de salida relativos al frente del cubo: [adelante, izquierda].
const FRENTE = [[1, 0]];
const DIAGONALES = [[1, 1], [1, -1]];

export const ESTACIONES = [
  {
    id: 0, type: 'FEEDER', nombre: 'Alimentación', icono: '▽', color: 0x2f6fff, salidas: FRENTE,
    params: { ta: { def: 2.0, min: 0.3, max: 60, paso: 0.1, unidad: 's', texto: 'Intervalo entre llegadas' } },
  },
  {
    id: 1, type: 'CONVEYOR', nombre: 'Transporte', icono: '≋', color: 0xf0a020, salidas: FRENTE,
    params: {
      tt: { def: 1.0, min: 0.1, max: 30, paso: 0.1, unidad: 's', texto: 'Tiempo de tránsito' },
      cap: { def: 3, min: 1, max: 10, paso: 1, unidad: '', texto: 'Productos en la cinta' },
    },
  },
  {
    id: 2, type: 'BUFFER', nombre: 'Almacén intermedio', icono: '▤', color: 0x10b8cc, salidas: DIAGONALES,
    params: { K: { def: 4, min: 1, max: 20, paso: 1, unidad: '', texto: 'Capacidad' } },
  },
  {
    id: 3, type: 'MACHINING_A', nombre: 'Mecanizado A', icono: '⚙', color: 0x8c4dff, salidas: FRENTE,
    params: {
      tp: { def: 5.0, min: 0.2, max: 120, paso: 0.1, unidad: 's', texto: 'Tiempo medio de proceso' },
      cv: { def: 0.2, min: 0, max: 1.5, paso: 0.05, unidad: '', texto: 'Coeficiente de variación' },
    },
  },
  {
    id: 4, type: 'MACHINING_B', nombre: 'Mecanizado B', icono: '⚙', color: 0xb07bff, salidas: FRENTE,
    params: {
      tp: { def: 5.0, min: 0.2, max: 120, paso: 0.1, unidad: 's', texto: 'Tiempo medio de proceso' },
      cv: { def: 0.2, min: 0, max: 1.5, paso: 0.05, unidad: '', texto: 'Coeficiente de variación' },
    },
  },
  {
    id: 5, type: 'QUALITY', nombre: 'Inspección', icono: '⌕', color: 0x22c55e, salidas: FRENTE,
    params: {
      tq: { def: 1.5, min: 0.1, max: 60, paso: 0.1, unidad: 's', texto: 'Tiempo de inspección' },
      p: { def: 0.1, min: 0, max: 0.95, paso: 0.01, unidad: '', texto: 'Probabilidad de rechazo' },
    },
  },
  {
    id: 6, type: 'PACKING', nombre: 'Empaquetado', icono: '▣', color: 0xc8641a, salidas: FRENTE,
    params: {
      n: { def: 3, min: 1, max: 12, paso: 1, unidad: '', texto: 'Productos por lote' },
      tk: { def: 2.0, min: 0.1, max: 60, paso: 0.1, unidad: 's', texto: 'Tiempo de empaque por lote' },
    },
  },
  { id: 7, type: 'OUTPUT', nombre: 'Salida', icono: '⬡', color: 0xff3c78, salidas: [], params: {} },
  {
    id: 8, type: 'ROBOT_CELL', nombre: 'Celda robotizada', icono: '⟁', color: 0x3a7bd5, salidas: FRENTE, disponible: false,
    params: {
      tc: { def: 4.0, min: 0.5, max: 60, paso: 0.1, unidad: 's', texto: 'Tiempo de ciclo del robot' },
      cv: { def: 0.1, min: 0, max: 1.5, paso: 0.05, unidad: '', texto: 'Coeficiente de variación' },
    },
  },
];

export const parametrosPorDefecto = (id) =>
  Object.fromEntries(Object.entries(ESTACIONES[id].params).map(([clave, p]) => [clave, p.def]));

// Disposición inicial: línea con dos mecanizados en paralelo después del almacén.
//   fila 1:           MA↓
//   fila 2:  F→ T→ B⇉ Q→ P→ S
//   fila 3:           MB↑
export const DISPOSICION_INICIAL = [
  { id: 0, row: 2, col: 0, rotation: 90 },
  { id: 1, row: 2, col: 1, rotation: 90 },
  { id: 2, row: 2, col: 2, rotation: 90 },
  { id: 3, row: 1, col: 3, rotation: 0 },
  { id: 4, row: 3, col: 3, rotation: 180 },
  { id: 5, row: 2, col: 3, rotation: 90 },
  { id: 6, row: 2, col: 4, rotation: 90 },
  { id: 7, row: 2, col: 5, rotation: 90 },
];
