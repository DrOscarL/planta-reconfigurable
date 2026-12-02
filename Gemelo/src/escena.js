// Vista 3D de la planta: matriz, cubos-estación, cintas del grafo y productos virtuales.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ESTACIONES, MATRIZ } from './estaciones.js';
import { frente } from './grafo.js';

const LED = {
  RUN: null, // color del tipo
  WAIT: 0xffb400,
  WARN: 0xffb400,
  FAULT: 0xff2020,
  CONFIG: 0xff6e00,
  STOP: 0x444444,
};
const ETAPA = { crudo: 0xe6e9ef, mecanizado: 0xb58cff, aprobado: 0x5be49b, empacado: 0xd07a32 };

export const celdaAMundo = (row, col) => new THREE.Vector3(col - (MATRIZ.cols - 1) / 2, 0, row - (MATRIZ.rows - 1) / 2);

export function crearEscena(contenedor, { alSeleccionar = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  contenedor.appendChild(renderer.domElement);

  const escena = new THREE.Scene();
  escena.background = new THREE.Color(0x0b0f14);
  const camara = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camara.position.set(0, 6.3, 5.6);
  const controles = new OrbitControls(camara, renderer.domElement);
  controles.target.set(0, 0, 0.3);
  controles.enableDamping = true;
  controles.maxPolarAngle = Math.PI * 0.47;

  escena.add(new THREE.HemisphereLight(0xdde8ff, 0x1a1f26, 1.4));
  const sol = new THREE.DirectionalLight(0xffffff, 1.6);
  sol.position.set(3, 8, 5);
  escena.add(sol);

  // Matriz de trabajo
  const tablero = new THREE.Mesh(
    new THREE.BoxGeometry(MATRIZ.cols + 0.3, 0.08, MATRIZ.rows + 0.3),
    new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.9 }),
  );
  tablero.position.y = -0.05;
  escena.add(tablero);
  const lineas = [];
  for (let c = 0; c <= MATRIZ.cols; c++) lineas.push(c - MATRIZ.cols / 2, 0.001, -MATRIZ.rows / 2, c - MATRIZ.cols / 2, 0.001, MATRIZ.rows / 2);
  for (let r = 0; r <= MATRIZ.rows; r++) lineas.push(-MATRIZ.cols / 2, 0.001, r - MATRIZ.rows / 2, MATRIZ.cols / 2, 0.001, r - MATRIZ.rows / 2);
  const geoLineas = new THREE.BufferGeometry();
  geoLineas.setAttribute('position', new THREE.Float32BufferAttribute(lineas, 3));
  escena.add(new THREE.LineSegments(geoLineas, new THREE.LineBasicMaterial({ color: 0x2c3846 })));

  const grupoPlanta = new THREE.Group();
  escena.add(grupoPlanta);
  const grupoProductos = new THREE.Group();
  escena.add(grupoProductos);

  let vistas = new Map(); // id → { caja, led, ledMat, cajaMat, pos }
  const vistasProducto = new Map(); // id producto → mesh
  const geoProducto = new THREE.BoxGeometry(0.13, 0.13, 0.13);

  function etiqueta(texto, color) {
    const lienzo = document.createElement('canvas');
    lienzo.width = 512;
    lienzo.height = 96;
    const ctx = lienzo.getContext('2d');
    ctx.font = '600 44px system-ui, sans-serif';
    const ancho = Math.min(500, ctx.measureText(texto).width + 36);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(11,15,20,0.8)';
    ctx.beginPath();
    ctx.roundRect(256 - ancho / 2, 14, ancho, 68, 14);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillText(texto, 256, 50);
    const mapa = new THREE.CanvasTexture(lienzo);
    mapa.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: mapa, depthTest: false }));
    sprite.scale.set(1.15, 0.22, 1);
    return sprite;
  }

  function limpiar(grupo) {
    for (const hijo of [...grupo.children]) {
      grupo.remove(hijo);
      hijo.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); });
    }
  }

  // Dibuja estaciones y aristas. `presentes`: Set de IDs con cubo en línea (null = sin MQTT).
  function dibujar(grafo) {
    limpiar(grupoPlanta);
    vistas = new Map();
    for (const [id, nodo] of grafo.nodos) {
      const def = ESTACIONES[id];
      const pos = celdaAMundo(nodo.row, nodo.col);
      const grupo = new THREE.Group();
      grupo.position.copy(pos);

      const cajaMat = new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.55, metalness: 0.05, transparent: true });
      const caja = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.34, 0.74), cajaMat);
      caja.position.y = 0.17;
      caja.userData.estacion = id;
      grupo.add(caja);

      // Flecha del frente sobre la tapa
      const [fr, fc] = frente(nodo.rotation);
      const flecha = new THREE.Mesh(
        new THREE.ConeGeometry(0.09, 0.22, 3),
        new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x333333 }),
      );
      flecha.rotation.x = Math.PI / 2;
      flecha.rotation.z = -Math.atan2(fc, fr);
      flecha.position.set(fc * 0.24, 0.36, fr * 0.24);
      grupo.add(flecha);

      // LED (espejo del LED del cubo físico)
      const ledMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: def.color, emissiveIntensity: 0.8 });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.075, 20, 12), ledMat);
      led.position.y = 0.4;
      grupo.add(led);

      const texto = etiqueta(def.nombre, `#${def.color.toString(16).padStart(6, '0')}`);
      texto.position.y = 0.78;
      grupo.add(texto);

      grupoPlanta.add(grupo);
      vistas.set(id, { caja, cajaMat, ledMat, pos, def });
    }

    // Cintas: una tira por arista, con una flecha en el medio
    const matCinta = new THREE.MeshStandardMaterial({ color: 0x3a4554, roughness: 0.8 });
    const matFlecha = new THREE.MeshStandardMaterial({ color: 0x9fb3c8, emissive: 0x223040 });
    for (const [a, b] of grafo.aristas) {
      const pa = vistas.get(a).pos;
      const pb = vistas.get(b).pos;
      const largo = pa.distanceTo(pb);
      const angulo = Math.atan2(pb.x - pa.x, pb.z - pa.z);
      const cinta = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, largo), matCinta.clone());
      cinta.position.set((pa.x + pb.x) / 2, 0.02, (pa.z + pb.z) / 2);
      cinta.rotation.y = angulo;
      grupoPlanta.add(cinta);
      const flecha = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 3), matFlecha.clone());
      flecha.rotation.x = Math.PI / 2;
      flecha.rotation.z = -angulo;
      flecha.position.set((pa.x + pb.x) / 2, 0.06, (pa.z + pb.z) / 2);
      grupoPlanta.add(flecha);
    }
  }

  // estados: Map id → estado · modoGemelo: si false, los LED muestran el color del tipo
  // enLinea: Map id → bool (o null si no hay conexión MQTT) · activos: Set de IDs en el flujo
  function actualizarEstaciones({ estados, modoGemelo, enLinea, activos, seleccion }) {
    const ahora = performance.now() / 1000;
    for (const [id, v] of vistas) {
      const estado = estados.get(id) ?? 'STOP';
      const conectado = enLinea ? enLinea.get(id) === true : true;
      v.cajaMat.opacity = conectado ? 1 : 0.35;
      v.cajaMat.emissive.setHex(seleccion === id ? 0x334455 : 0x000000);
      if (!activos.has(id)) v.cajaMat.color.setHex(0x4a525c);
      else v.cajaMat.color.setHex(v.def.color);

      let color = v.def.color;
      let intensidad = 0.55;
      if (modoGemelo) {
        color = LED[estado] ?? v.def.color;
        const parpadeo = Math.floor(ahora * 4) % 2 === 0;
        if (estado === 'RUN') intensidad = 0.5 + 0.5 * Math.sin(ahora * 6);
        else if (estado === 'WAIT') intensidad = 0.25;
        else if (estado === 'WARN' || estado === 'FAULT') intensidad = parpadeo ? 1.2 : 0.05;
        else if (estado === 'CONFIG') intensidad = Math.floor(ahora * 10) % 2 ? 1.2 : 0.05;
        else if (estado === 'STOP') intensidad = 0.2;
        if (color === null) color = v.def.color;
      }
      if (!conectado) intensidad = 0.02;
      v.ledMat.emissive.setHex(color);
      v.ledMat.emissiveIntensity = intensidad;
    }
  }

  // Coloca cada producto sobre su estación, en una pequeña grilla, con un desplazamiento suave.
  function actualizarProductos(productos, dt) {
    const vivos = new Set();
    const ocupacion = new Map();
    for (const pr of productos) {
      const v = vistas.get(pr.estacion);
      if (!v) continue;
      vivos.add(pr.id);
      const k = ocupacion.get(pr.estacion) ?? 0;
      ocupacion.set(pr.estacion, k + 1);
      const objetivo = v.pos.clone().add(new THREE.Vector3(((k % 3) - 1) * 0.17, 0.43 + Math.floor(k / 9) * 0.15, ((Math.floor(k / 3) % 3) - 1) * 0.17));
      let malla = vistasProducto.get(pr.id);
      if (!malla) {
        malla = new THREE.Mesh(geoProducto, new THREE.MeshStandardMaterial({ color: ETAPA.crudo, roughness: 0.4 }));
        malla.position.copy(objetivo);
        grupoProductos.add(malla);
        vistasProducto.set(pr.id, malla);
      }
      malla.material.color.setHex(ETAPA[pr.etapa] ?? ETAPA.crudo);
      malla.position.lerp(objetivo, 1 - Math.exp(-dt * 9));
    }
    for (const [id, malla] of vistasProducto) {
      if (vivos.has(id)) continue;
      grupoProductos.remove(malla);
      malla.material.dispose();
      vistasProducto.delete(id);
    }
  }

  function limpiarProductos() {
    actualizarProductos([], 0);
  }

  // Selección con clic (sin arrastre)
  const raycaster = new THREE.Raycaster();
  let inicioClic = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { inicioClic = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!inicioClic || Math.hypot(e.clientX - inicioClic[0], e.clientY - inicioClic[1]) > 5) return;
    const r = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camara);
    const golpe = raycaster.intersectObjects([...vistas.values()].map((v) => v.caja))[0];
    alSeleccionar(golpe ? golpe.object.userData.estacion : null);
  });

  function ajustar() {
    const { clientWidth: w, clientHeight: h } = contenedor;
    renderer.setSize(w, h, false);
    camara.aspect = w / Math.max(h, 1);
    camara.updateProjectionMatrix();
  }
  new ResizeObserver(ajustar).observe(contenedor);
  ajustar();

  function render() {
    controles.update();
    renderer.render(escena, camara);
  }

  return { dibujar, actualizarEstaciones, actualizarProductos, limpiarProductos, render };
}
