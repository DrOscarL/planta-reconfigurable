// Observador de la planta distribuida: reconstruye lo que ocurre en los cubos a partir de sus
// eventos y estados, y mide los indicadores en régimen. Tiene la misma interfaz de lectura que la
// simulación (productos, estadoDe, indicadores), para que la vista y el panel no distingan la fuente.

const CALENTAMIENTO = 30; // s de marcha que se descartan antes de medir

export function crearObservador() {
  const productos = new Map(); // pid → { id, estacion, etapa }
  const estados = new Map(); // id cubo → estado publicado por el cubo
  let t = 0;
  let enMarcha = 0; // s acumulados en marcha
  let totalSalidas = 0;
  let totalRechazos = 0;
  let m = null;

  function reiniciarMedicion() {
    m = { desde: enMarcha + CALENTAMIENTO, iniciada: false, inicio: 0, salidas: 0, rechazos: 0, sumaW: 0, areaWip: 0 };
  }
  reiniciarMedicion();

  function registrar(rechazado, edadMs) {
    if (rechazado) totalRechazos++;
    else totalSalidas++;
    if (!m.iniciada) return;
    if (rechazado) m.rechazos++;
    else m.salidas++;
    m.sumaW += (edadMs ?? 0) / 1000;
  }

  return {
    evento(id, ev) {
      if (!ev?.pid) return;
      if (ev.t === 'entra') productos.set(ev.pid, { id: ev.pid, estacion: id, etapa: ev.etapa ?? 'crudo' });
      else if (ev.t === 'completa' || ev.t === 'rechazo') {
        productos.delete(ev.pid);
        registrar(ev.t === 'rechazo', ev.edad);
      }
    },
    estado(id, e) { estados.set(id, e); },
    // dt: tiempo real transcurrido · marcha: si la planta está en marcha
    paso(dt, marcha) {
      t += dt;
      if (!marcha) return;
      enMarcha += dt;
      if (!m.iniciada && enMarcha >= m.desde) { m.iniciada = true; m.inicio = enMarcha; }
      if (m.iniciada) m.areaWip += productos.size * dt;
    },
    reiniciar() {
      productos.clear();
      totalSalidas = 0;
      totalRechazos = 0;
      reiniciarMedicion();
    },
    reiniciarMedicion,
    estadoDe: (id) => estados.get(id) ?? 'STOP',
    get productos() { return [...productos.values()]; },
    indicadores() {
      const periodo = m.iniciada ? enMarcha - m.inicio : 0;
      const dejan = m.salidas + m.rechazos;
      return {
        t: enMarcha,
        listo: periodo >= 20 && m.salidas > 0,
        periodo,
        calentando: Math.max(0, m.desde - enMarcha),
        th: periodo > 0 ? m.salidas / periodo : 0,
        thTotal: periodo > 0 ? dejan / periodo : 0,
        wip: productos.size,
        wipPromedio: periodo > 0 ? m.areaWip / periodo : 0,
        w: dejan ? m.sumaW / dejan : 0,
        salidas: totalSalidas,
        rechazos: totalRechazos,
      };
    },
  };
}
