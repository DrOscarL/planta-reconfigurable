// Enlace MQTT del gemelo (mqtt.js cargado como script global `mqtt`). Ver Integracion/CONTRATO_MQTT.md.
// Todos los tópicos cuelgan de un prefijo común (por defecto "droscarl/planta"), que debe ser el
// mismo en los cubos, el detector y el emulador.

export function crearEnlace(eventos) {
  let cliente = null;
  let p = 'droscarl/planta';
  const avisar = (nombre, ...args) => eventos[nombre]?.(...args);

  // url: wss://broker:puerto/mqtt (web) o ws://localhost:9001 (local)
  // extra: tópicos adicionales (relativos al prefijo) que llegan por el evento genérico `otro`.
  function conectar(url, { prefijo = p, usuario = '', clave = '', extra = [], etiqueta = 'gemelo' } = {}) {
    desconectar();
    p = prefijo.replace(/\/+$/, '');
    cliente = window.mqtt.connect(url, {
      clientId: `${p}-${etiqueta}-${Math.random().toString(16).slice(2, 8)}`,
      username: usuario || undefined,
      password: clave || undefined,
      reconnectPeriod: 3000,
      connectTimeout: 8000,
      keepalive: 20,
    });
    cliente.on('connect', () => {
      cliente.subscribe(['topologia', 'modo', 'control', 'cubo/+/presencia', 'cubo/+/info', 'cubo/+/params', 'cubo/+/estado', 'cubo/+/evento', ...extra]
        .map((t) => `${p}/${t}`));
      avisar('conexion', true);
    });
    cliente.on('close', () => avisar('conexion', false));
    cliente.on('error', (error) => avisar('error', error.message));
    cliente.on('message', (topico, carga, paquete) => {
      if (!topico.startsWith(`${p}/`)) return;
      const t = topico.slice(p.length + 1);
      const texto = carga.toString();
      const json = () => { try { return JSON.parse(texto); } catch { return null; } };
      if (t === 'topologia') return avisar('topologia', json());
      if (t === 'modo') return avisar('modo', texto);
      if (t === 'control') return avisar('control', texto);
      const m = t.match(/^cubo\/(\d+)\/(presencia|info|params|estado|evento)$/);
      if (!m) return avisar('otro', t, texto);
      const id = Number(m[1]);
      // Un mensaje en vivo (no retenido) del cubo prueba que está conectado, aunque su presencia
      // retenida diga "offline" (por ejemplo, el testamento de una sesión anterior del mismo ID).
      if (!paquete?.retain && m[2] !== 'presencia') avisar('vivo', id);
      if (m[2] === 'presencia') avisar('presencia', id, texto === 'online');
      else if (m[2] === 'info') avisar('info', id, json());
      else if (m[2] === 'estado') avisar('estadoCubo', id, json());
      else if (m[2] === 'evento') avisar('evento', id, json());
      else avisar('params', id, json());
    });
  }

  function desconectar() {
    if (cliente) cliente.end(true);
    cliente = null;
  }

  const conectado = () => Boolean(cliente?.connected);
  const publicar = (topico, carga, retener = false) => {
    if (conectado()) cliente.publish(`${p}/${topico}`, typeof carga === 'string' ? carga : JSON.stringify(carga), { qos: 0, retain: retener });
  };

  return {
    conectar,
    desconectar,
    conectado,
    modo: (m) => publicar('modo', m, true),
    control: (orden) => publicar('control', orden, true),
    reiniciar: () => publicar('control/reiniciar', ''),
    configurar: (id, cambio) => publicar(`cubo/${id}/config/set`, cambio),
    localizar: (id) => publicar(`cubo/${id}/localizar`, ''),
    kpi: (datos) => publicar('gemelo/kpi', datos),
    publicar,
  };
}
