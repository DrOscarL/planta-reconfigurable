// Enlace MQTT del gemelo (mqtt.js cargado como script global `mqtt`). Ver Integracion/CONTRATO_MQTT.md.

export function crearEnlace(eventos) {
  let cliente = null;
  const avisar = (nombre, ...args) => eventos[nombre]?.(...args);

  function conectar(url) {
    desconectar();
    cliente = window.mqtt.connect(url, {
      clientId: `gemelo-${Math.random().toString(16).slice(2, 8)}`,
      reconnectPeriod: 2000,
      connectTimeout: 4000,
    });
    cliente.on('connect', () => {
      cliente.subscribe(['planta/topologia', 'planta/modo', 'planta/cubo/+/presencia', 'planta/cubo/+/info', 'planta/cubo/+/params']);
      avisar('conexion', true);
    });
    cliente.on('close', () => avisar('conexion', false));
    cliente.on('error', (error) => avisar('error', error.message));
    cliente.on('message', (topico, carga) => {
      const texto = carga.toString();
      const json = () => { try { return JSON.parse(texto); } catch { return null; } };
      if (topico === 'planta/topologia') return avisar('topologia', json());
      if (topico === 'planta/modo') return avisar('modo', texto);
      const m = topico.match(/^planta\/cubo\/(\d+)\/(presencia|info|params)$/);
      if (!m) return;
      const id = Number(m[1]);
      if (m[2] === 'presencia') avisar('presencia', id, texto === 'online');
      else if (m[2] === 'info') avisar('info', id, json());
      else avisar('params', id, json());
    });
  }

  function desconectar() {
    if (cliente) cliente.end(true);
    cliente = null;
  }

  const conectado = () => Boolean(cliente?.connected);
  const publicar = (topico, carga, retener = false) => {
    if (conectado()) cliente.publish(topico, typeof carga === 'string' ? carga : JSON.stringify(carga), { qos: 0, retain: retener });
  };

  return {
    conectar,
    desconectar,
    conectado,
    modo: (m) => publicar('planta/modo', m, true),
    estado: (id, e) => publicar(`planta/cubo/${id}/estado`, e),
    configurar: (id, cambio) => publicar(`planta/cubo/${id}/config/set`, cambio),
    localizar: (id) => publicar(`planta/cubo/${id}/localizar`, ''),
    kpi: (datos) => publicar('planta/gemelo/kpi', datos),
  };
}
