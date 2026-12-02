// Pruebas del grafo, el modelo y la simulación (sin navegador):  node pruebas/pruebas.mjs
import assert from 'node:assert/strict';
import { DISPOSICION_INICIAL, ESTACIONES, parametrosPorDefecto } from '../src/estaciones.js';
import { construirGrafo, celdasDeSalida, ordenTopologico } from '../src/grafo.js';
import { predecir } from '../src/modelo.js';
import { crearSimulacion } from '../src/simulacion.js';

const parametros = () => new Map(ESTACIONES.map((e) => [e.id, parametrosPorDefecto(e.id)]));
const nombre = (id) => ESTACIONES[id].type;
let pruebas = 0;
const prueba = (titulo, fn) => { fn(); pruebas++; console.log(`ok  ${titulo}`); };

prueba('frente y diagonales según la orientación', () => {
  assert.deepEqual(celdasDeSalida({ id: 0, row: 2, col: 2, rotation: 0 }), [{ row: 3, col: 2 }]);
  assert.deepEqual(celdasDeSalida({ id: 0, row: 2, col: 2, rotation: 90 }), [{ row: 2, col: 3 }]);
  assert.deepEqual(celdasDeSalida({ id: 0, row: 2, col: 2, rotation: 180 }), [{ row: 1, col: 2 }]);
  assert.deepEqual(celdasDeSalida({ id: 0, row: 2, col: 2, rotation: 270 }), [{ row: 2, col: 1 }]);
  const diag = celdasDeSalida({ id: 2, row: 2, col: 2, rotation: 90 }).map((c) => `${c.row},${c.col}`).sort();
  assert.deepEqual(diag, ['1,3', '3,3']);
});

prueba('disposición inicial: grafo válido con dos mecanizados en paralelo', () => {
  const g = construirGrafo(DISPOSICION_INICIAL);
  assert.equal(g.valido, true, g.problemas.join('; '));
  assert.equal(g.activos.size, 8);
  assert.deepEqual(g.sucesores.get(2).sort(), [3, 4]);
  assert.deepEqual(g.predecesores.get(5).sort(), [3, 4]);
  assert.equal(g.aristas.length, 8);
  assert.equal(ordenTopologico(g)[0], 0);
  assert.equal(ordenTopologico(g).at(-1), 7);
});

prueba('un cubo mal orientado queda fuera del flujo', () => {
  const malo = DISPOSICION_INICIAL.map((e) => (e.id === 4 ? { ...e, rotation: 90 } : e));
  const g = construirGrafo(malo);
  assert.equal(g.valido, true);
  assert.equal(g.activos.has(4), false);
  assert.ok(g.problemas.some((p) => p.includes('Mecanizado B')));
});

prueba('sin camino a la salida la configuración no es válida', () => {
  const g = construirGrafo(DISPOSICION_INICIAL.map((e) => (e.id === 6 ? { ...e, rotation: 0 } : e)));
  assert.equal(g.valido, false);
});

prueba('modelo: el cuello son los dos mecanizados en paralelo', () => {
  const g = construirGrafo(DISPOSICION_INICIAL);
  const r = predecir(g, parametros());
  // λ = 0,5/s, mecanizados 2·(1/5) = 0,4/s, inspección 0,67/s → TH = 0,4·0,9 = 0,36/s
  assert.ok(Math.abs(r.th - 0.36) < 1e-9, r.th);
  assert.deepEqual(r.cuello.map(nombre).sort(), ['MACHINING_A', 'MACHINING_B']);
});

prueba('modelo: sin el mecanizado B la capacidad se reduce a la mitad', () => {
  const g = construirGrafo(DISPOSICION_INICIAL.filter((e) => e.id !== 4));
  const r = predecir(g, parametros());
  assert.ok(Math.abs(r.th - 0.18) < 1e-9, r.th);
  assert.deepEqual(r.cuello.map(nombre), ['MACHINING_A']);
});

prueba('modelo: con mecanizados rápidos manda la alimentación', () => {
  const p = parametros();
  p.get(3).tp = 1; p.get(4).tp = 1;
  const r = predecir(construirGrafo(DISPOSICION_INICIAL), p);
  assert.ok(Math.abs(r.th - 0.45) < 1e-9, r.th);
  assert.deepEqual(r.cuello.map(nombre), ['FEEDER']);
});

prueba('simulación: el throughput converge al modelo sin variabilidad', () => {
  const p = parametros();
  p.get(3).cv = 0; p.get(4).cv = 0; p.get(5).p = 0;
  const g = construirGrafo(DISPOSICION_INICIAL);
  const sim = crearSimulacion({ aleatorio: () => 0.5 });
  sim.configurar(g, p);
  sim.paso(600);
  const k = sim.indicadores();
  const pred = predecir(g, p).th;
  assert.ok(Math.abs(k.th - pred) / pred < 0.06, `${k.th} frente a ${pred}`);
  assert.ok(Math.abs(k.wipPromedio - k.thTotal * k.w) / k.wipPromedio < 0.15, 'Ley de Little');
});

prueba('simulación: reparte entre ambos mecanizados y registra rechazos', () => {
  let semilla = 7;
  const aleatorio = () => ((semilla = (semilla * 16807) % 2147483647) / 2147483647);
  const sim = crearSimulacion({ aleatorio });
  const g = construirGrafo(DISPOSICION_INICIAL);
  sim.configurar(g, parametros());
  let usoA = 0; let usoB = 0;
  for (let i = 0; i < 6000; i++) {
    sim.paso(0.1);
    if (sim.estadoDe(3) === 'RUN') usoA++;
    if (sim.estadoDe(4) === 'RUN') usoB++;
  }
  const k = sim.indicadores();
  assert.ok(usoA > 1000 && usoB > 1000, `${usoA} / ${usoB}`);
  assert.ok(k.rechazos > 0 && k.salidas > 0);
  assert.equal(sim.estadoDe(0) === 'RUN' || sim.estadoDe(0) === 'WARN', true);
});

console.log(`\n${pruebas} pruebas correctas`);
