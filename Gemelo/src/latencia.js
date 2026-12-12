// Medición de latencia de la planta física (página del maestro).
//
// Los eventos de los cubos no llevan la hora del cubo, así que la latencia de un sentido no se puede medir
// directamente. Se mide el tiempo de ida y vuelta (RTT): el maestro reenvía a cada cubo sus mismos parámetros
// por cubo/<id>/config/set y el cubo confirma publicando cubo/<id>/params. El tiempo entre ambos mensajes es
// RTT = maestro → broker → cubo → broker → maestro, y la latencia de un sentido se aproxima como RTT / 2.
// Solo funciona en modo gemelo, porque en modo sombra el cubo no acepta cambios de configuración.
// Los resultados se publican, retenidos, en laboratorio/latencia para que los vean los grupos.

const g = window.gemelo;
const $ = (s) => document.querySelector(s);
const REPETICIONES = 5;
const ESPERA_MAX = 3000;

let pendiente = null; // { id, t0, resolver }
g.on('params', (id) => {
  if (pendiente && pendiente.id === id) {
    const rtt = performance.now() - pendiente.t0;
    const r = pendiente.resolver;
    pendiente = null;
    r(rtt);
  }
});

function medirUna(id) {
  return new Promise((resolver) => {
    const valores = { ...g.params.get(id) };
    if (!Object.keys(valores).length) { resolver(null); return; }
    const t0 = performance.now();
    const limite = setTimeout(() => { if (pendiente?.id === id) { pendiente = null; resolver(null); } }, ESPERA_MAX);
    pendiente = { id, t0, resolver: (rtt) => { clearTimeout(limite); resolver(rtt); } };
    g.enlace.configurar(id, valores);
  });
}

const estadistica = (xs) => {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const media = v.reduce((s, x) => s + x, 0) / v.length;
  const de = Math.sqrt(v.reduce((s, x) => s + (x - media) ** 2, 0) / Math.max(1, v.length - 1));
  return { n: v.length, media, de, min: v[0], max: v[v.length - 1], mediana: v[Math.floor(v.length / 2)] };
};

async function medirTodo() {
  const boton = $('#btn-latencia');
  if (g.modo !== 'gemelo') {
    alert('La medición de latencia requiere el modo gemelo: en modo sombra los cubos no responden a cambios de configuración.');
    return;
  }
  const ids = [...g.enLinea].filter(([, v]) => v).map(([id]) => id).sort((a, b) => a - b);
  if (!ids.length) { alert('No hay cubos en línea.'); return; }
  boton.disabled = true;
  const resultados = {};
  for (const id of ids) {
    if (!Object.keys(g.params.get(id) || {}).length) { resultados[id] = { sinParametros: true }; continue; }
    const muestras = [];
    for (let k = 0; k < REPETICIONES; k++) {
      boton.textContent = `Midiendo cubo ${id} (${k + 1}/${REPETICIONES})…`;
      muestras.push(await medirUna(id));
      await new Promise((r) => setTimeout(r, 150));
    }
    const e = estadistica(muestras);
    resultados[id] = e ? { ...Object.fromEntries(Object.entries(e).map(([k, v]) => [k, +Number(v).toFixed(1)])), perdidas: muestras.filter((x) => x === null).length } : { perdidas: REPETICIONES };
  }
  boton.disabled = false;
  boton.textContent = 'Medir latencia';
  const mensaje = { t: Date.now(), repeticiones: REPETICIONES, cubos: resultados };
  g.enlace.publicar('laboratorio/latencia', mensaje, true);
  mostrar(mensaje);
}

function mostrar(m) {
  const caja = $('#latencia-resultado');
  if (!caja) return;
  const filas = Object.entries(m.cubos).map(([id, r]) => r.media === undefined
    ? `<tr><td>${id}</td><td colspan="4">${r.sinParametros ? 'sin parámetros: no se mide' : 'sin respuesta'}</td></tr>`
    : `<tr><td>${id}</td><td>${r.media}</td><td>${r.de}</td><td>${r.min}–${r.max}</td><td>${(r.media / 2).toFixed(1)}</td></tr>`).join('');
  caja.innerHTML = `<table class="tabla-lat"><thead><tr><th>Cubo</th><th>RTT medio [ms]</th><th>Desv. [ms]</th><th>Mín–máx</th><th>≈ un sentido [ms]</th></tr></thead><tbody>${filas}</tbody></table>`
    + `<p class="sutil">${m.repeticiones} mediciones por cubo · ${new Date(m.t).toLocaleTimeString('es-CL')}</p>`;
}

$('#btn-latencia')?.addEventListener('click', medirTodo);
window.latencia = { medirTodo, medirUna };
