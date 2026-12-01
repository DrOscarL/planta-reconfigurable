// Núcleo de la simulación de la línea. No depende de Three.js ni del DOM:
// solo calcula dónde está cada cubo y en qué estado queda cada estación.
// Así se puede probar aparte y, más adelante, reemplazar el generador local
// por eventos reales (stationId, status, cubeId, marca de tiempo).
//
// Reglas del modelo:
//  - Cada estación procesa un cubo a la vez durante `duration()` segundos.
//  - Un cubo que termina avanza a la siguiente estación solo si está libre;
//    si no, espera en la suya (cola). Tras `warnAfter` segundos de espera la
//    estación pasa a ADVERTENCIA.
//  - Los cubos entran cada `spawnEvery` segundos si la primera estación está libre.

export function createSimulation({
  stations,
  xs,
  entryX,
  exitX,
  speed = 1.6,
  spawnEvery = 3,
  warnAfter = 1.5,
  doneFlash = 1.1,
  random = Math.random,
  onEvent = () => {},
}) {
  const slots = stations.map(() => null); // cubo que ocupa (o tiene reservada) cada estación
  const doneTimers = stations.map(() => 0); // aviso "listo" tras entregar un cubo
  const products = []; // en orden de entrada: el primero es el más adelantado
  let nextId = 0;
  let completed = 0;
  let sinceSpawn = spawnEvery;

  const last = stations.length - 1;
  const emit = (type, message, tone, product) => onEvent({ type, message, tone, product });

  function moveToward(product, target, dt) {
    const step = speed * dt;
    if (Math.abs(target - product.x) <= step) {
      product.x = target;
      return true;
    }
    product.x += Math.sign(target - product.x) * step;
    return false;
  }

  function release(index) {
    slots[index] = null;
    doneTimers[index] = doneFlash;
  }

  function spawn() {
    const product = {
      id: ++nextId,
      x: entryX,
      station: 0,
      stage: 0, // estaciones ya completadas
      phase: 'moving', // moving | processing | blocked | exiting
      timer: 0,
      duration: 0,
      progress: 0,
      blockedFor: 0,
      warned: false,
    };
    slots[0] = product;
    products.push(product);
    sinceSpawn = 0;
    emit('spawn', `Cubo #${product.id} ingresó a la línea`, 'ok', product);
  }

  function tryAdvance(product) {
    const next = product.station + 1;
    if (slots[next] === null) {
      release(product.station);
      slots[next] = product;
      product.station = next;
      product.phase = 'moving';
      product.blockedFor = 0;
      product.warned = false;
      return;
    }
    product.phase = 'blocked';
  }

  function finishStation(product) {
    const station = stations[product.station];
    product.stage = product.station + 1;
    product.progress = 1;
    if (station.doneMessage) emit('stage', station.doneMessage(product), 'ok', product);
    if (product.station === last) {
      release(product.station);
      product.phase = 'exiting';
      return;
    }
    tryAdvance(product);
  }

  function step(product, dt) {
    switch (product.phase) {
      case 'moving':
        if (moveToward(product, xs[product.station], dt)) {
          product.phase = 'processing';
          product.timer = 0;
          product.progress = 0;
          product.duration = stations[product.station].duration(random);
        }
        break;
      case 'processing':
        product.timer += dt;
        product.progress = Math.min(1, product.timer / product.duration);
        if (product.timer >= product.duration) finishStation(product);
        break;
      case 'blocked':
        product.blockedFor += dt;
        if (!product.warned && product.blockedFor >= warnAfter) {
          product.warned = true;
          emit('warn', `Cubo #${product.id} en espera: ${stations[product.station + 1].label} ocupada`, 'warn', product);
        }
        tryAdvance(product);
        break;
      case 'exiting':
        if (moveToward(product, exitX, dt)) {
          products.splice(products.indexOf(product), 1);
          completed += 1;
          emit('complete', `Cubo #${product.id} completó el proceso`, 'ok', product);
        }
        break;
      default:
    }
  }

  return {
    products,
    get completed() {
      return completed;
    },
    productAt: (index) => slots[index],

    update(dt) {
      sinceSpawn += dt;
      for (let i = 0; i < doneTimers.length; i += 1) doneTimers[i] = Math.max(0, doneTimers[i] - dt);
      // Se recorre del más adelantado al más atrasado para que un hueco liberado se use en el mismo instante.
      for (const product of products.slice()) step(product, dt);
      if (sinceSpawn >= spawnEvery && slots[0] === null) spawn();
    },

    // RUN = procesando · WAIT/WARN = cubo detenido esperando paso · READY = acaba de entregar · WAIT = sin cubo
    statusOf(index) {
      const product = slots[index];
      if (product) {
        if (product.phase === 'processing') return 'RUN';
        if (product.phase === 'blocked') return product.warned ? 'WARN' : 'WAIT';
        return 'WAIT'; // cubo en camino hacia la estación
      }
      return doneTimers[index] > 0 ? 'READY' : 'WAIT';
    },

    reset() {
      products.length = 0;
      slots.fill(null);
      doneTimers.fill(0);
      nextId = 0;
      completed = 0;
      sinceSpawn = spawnEvery;
    },
  };
}
