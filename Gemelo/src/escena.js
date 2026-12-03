// Vista 3D de la planta: matriz, cubos-estación, cintas del grafo y productos virtuales.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ESTACIONES, MATRIZ } from './estaciones.js';
import { frente } from './grafo.js';
import { construirEquipo, cartonAbierto } from './equipos.js';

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
  camara.position.set(0, 5.0, 6.0);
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

  let vistas = new Map(); // id → { equipo, originales, pos, def }
  const vistasProducto = new Map(); // id producto → mesh
  const geoProducto = new THREE.BoxGeometry(0.11, 0.11, 0.11);
  const VEL_CINTA = 0.7; // celdas por segundo: sube o baja para ir más rápido o más lento
  // Cajas grandes que salen llenas de Empaquetado hacia la tarima de Salida (llevan dentro sus productos).
  const cajasViajeras = [];
  const matCarton = new THREE.MeshStandardMaterial({ color: 0xc8935a, roughness: 0.85 });
  const geoTapa = new THREE.BoxGeometry(0.28, 0.02, 0.28);
  let reiniciando = false;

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

  // Dibuja los equipos (avatares virtuales de cada cubo) y las cintas del grafo.
  function dibujar(grafo) {
    limpiar(grupoPlanta);
    vistas = new Map();
    for (const [id, nodo] of grafo.nodos) {
      const def = ESTACIONES[id];
      const pos = celdaAMundo(nodo.row, nodo.col);
      const [fr, fc] = frente(nodo.rotation);

      // Huella del cubo físico en la matriz: placa con la marca de su frente.
      const huella = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.012, 0.92), new THREE.MeshStandardMaterial({ color: 0x1b232c, roughness: 0.95 }));
      huella.position.set(pos.x, 0.006, pos.z);
      grupoPlanta.add(huella);
      const marca = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.014, 0.03), new THREE.MeshBasicMaterial({ color: def.color }));
      marca.position.set(pos.x + fc * 0.445, 0.008, pos.z + fr * 0.445);
      marca.rotation.y = Math.atan2(fc, fr); // perpendicular al frente, en el borde de salida
      grupoPlanta.add(marca);

      const equipo = construirEquipo(def.type, def.color);
      equipo.grupo.position.copy(pos);
      equipo.grupo.rotation.y = Math.atan2(fc, fr); // el +z local (salida del equipo) apunta al frente del cubo
      equipo.grupo.traverse((o) => { o.userData.estacion = id; });
      grupoPlanta.add(equipo.grupo);
      equipo.grupo.updateMatrixWorld(true);

      const texto = etiqueta(def.nombre, `#${def.color.toString(16).padStart(6, '0')}`);
      texto.position.set(pos.x, 1.12, pos.z);
      grupoPlanta.add(texto);

      const originales = equipo.materiales.map((m) => ({ m, transparent: m.transparent, opacity: m.opacity }));
      vistas.set(id, { equipo, originales, pos, def, apagado: null, inactivo: null });
    }

    // Cintas entre equipos: lecho oscuro con barandas y una flecha en el medio.
    const matCinta = new THREE.MeshStandardMaterial({ color: 0x1d232a, roughness: 0.9 });
    const matBaranda = new THREE.MeshStandardMaterial({ color: 0x6c7880 });
    const matFlecha = new THREE.MeshStandardMaterial({ color: 0x9fb3c8, emissive: 0x223040 });
    for (const [a, b] of grafo.aristas) {
      const pa = vistas.get(a).pos;
      const pb = vistas.get(b).pos;
      const largo = pa.distanceTo(pb);
      const angulo = Math.atan2(pb.x - pa.x, pb.z - pa.z);
      const tramo = new THREE.Group();
      tramo.position.set((pa.x + pb.x) / 2, 0, (pa.z + pb.z) / 2);
      tramo.rotation.y = angulo;
      const lecho = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, largo), matCinta);
      lecho.position.y = 0.1;
      tramo.add(lecho);
      for (const lado of [-0.12, 0.12]) {
        const baranda = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.04, largo), matBaranda);
        baranda.position.set(lado, 0.12, 0);
        tramo.add(baranda);
      }
      const flecha = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 3), matFlecha);
      flecha.rotation.x = Math.PI / 2;
      flecha.position.y = 0.13;
      tramo.add(flecha);
      grupoPlanta.add(tramo);
    }
  }

  // estados: Map id → estado · modoGemelo: si false, las balizas muestran el color del tipo
  // enLinea: Map id → bool (o null si no hay conexión MQTT) · activos: Set de IDs en el flujo
  function actualizarEstaciones({ estados, modoGemelo, enLinea, activos, seleccion, dt = 0 }) {
    const ahora = performance.now() / 1000;
    for (const [id, v] of vistas) {
      const estado = estados.get(id) ?? 'STOP';
      const conectado = enLinea ? enLinea.get(id) === true : true;
      if (v.apagado !== !conectado) {
        v.apagado = !conectado;
        for (const o of v.originales) {
          o.m.transparent = v.apagado ? true : o.transparent;
          o.m.opacity = v.apagado ? Math.min(o.opacity, 0.3) : o.opacity;
          o.m.needsUpdate = true;
        }
      }
      const inactivo = !activos.has(id);
      if (v.inactivo !== inactivo) {
        v.inactivo = inactivo;
        v.equipo.acento.color.setHex(inactivo ? 0x4a525c : v.def.color);
        v.equipo.acento.emissive.setHex(inactivo ? 0x000000 : v.def.color);
      }
      v.equipo.acento.emissiveIntensity = seleccion === id ? 0.6 : 0.12;

      let color = v.def.color;
      let intensidad = 0.7;
      if (modoGemelo) {
        color = LED[estado] ?? v.def.color;
        const parpadeo = Math.floor(ahora * 4) % 2 === 0;
        if (estado === 'RUN') intensidad = 0.6 + 0.6 * Math.sin(ahora * 6);
        else if (estado === 'WAIT') intensidad = 0.35;
        else if (estado === 'WARN' || estado === 'FAULT') intensidad = parpadeo ? 1.6 : 0.05;
        else if (estado === 'CONFIG') intensidad = Math.floor(ahora * 10) % 2 ? 1.6 : 0.05;
        else if (estado === 'STOP') intensidad = 0.25;
        if (color === null) color = v.def.color;
      }
      if (!conectado) intensidad = 0.02;
      v.equipo.baliza.emissive.setHex(color);
      v.equipo.baliza.emissiveIntensity = intensidad;
      v.equipo.animar(estado, ahora, dt);
    }
  }

  // Coloca cada producto sobre su estación, en una pequeña grilla, con un desplazamiento suave.
  function actualizarProductos(productos, dt) {
    const vivos = new Set();
    const ocupacion = new Map();
    const salen = []; // productos que dejan Empaquetado en este cuadro
    const idEmp = idDeTipo('PACKING');
    const idSal = idDeTipo('OUTPUT');
    for (const pr of productos) {
      const v = vistas.get(pr.estacion);
      if (!v) continue;
      if (pr.estacion === idSal) continue; // a Salida no llegan sueltos: salen dentro de la caja grande
      vivos.add(pr.id);
      const k = ocupacion.get(pr.estacion) ?? 0;
      ocupacion.set(pr.estacion, k + 1);
      const total = productos.filter((x) => x.estacion === pr.estacion).length;
      const objetivo = v.equipo.grupo.localToWorld(v.equipo.puestos(k, total));
      let malla = vistasProducto.get(pr.id);
      if (!malla) {
        malla = new THREE.Mesh(geoProducto, new THREE.MeshStandardMaterial({ color: ETAPA.crudo, roughness: 0.4 }));
        malla.userData.esProducto = true;
        malla.position.copy(objetivo);
        grupoProductos.add(malla);
        vistasProducto.set(pr.id, malla);
      }
      malla.material.color.setHex(ETAPA[pr.etapa] ?? ETAPA.crudo);
      malla.userData.estacion = pr.estacion;
      const falta = objetivo.clone().sub(malla.position);
      const largo = falta.length();
      if (largo > 1e-4) malla.position.addScaledVector(falta, Math.min(1, (VEL_CINTA * dt) / largo));
    }
    for (const [id, malla] of vistasProducto) {
      if (vivos.has(id)) continue;
      vistasProducto.delete(id);
      // Un producto que deja Empaquetado (va a Salida) viaja dentro de la caja grande, no por el aire.
      if (!reiniciando && idEmp !== null && malla.userData.estacion === idEmp) salen.push(malla);
      else { grupoProductos.remove(malla); malla.material.dispose(); }
    }
    if (salen.length) despacharCaja(salen, idEmp);
    moverCajas(dt, idEmp, idSal);
  }

  // Id de la estación de un tipo (PACKING, OUTPUT) en la disposición actual, o null si no está.
  function idDeTipo(tipo) {
    for (const [id, v] of vistas) if (v.def.type === tipo) return id;
    return null;
  }

  // La caja grande de Empaquetado sale llena: se crea una caja viajera con los productos dentro.
  function despacharCaja(salen, idEmp) {
    const vp = vistas.get(idEmp);
    if (!vp) { for (const m of salen) { grupoProductos.remove(m); m.material.dispose(); } return; }
    // Los productos que salen casi a la vez (mismo lote) van en la misma caja.
    let caja = cajasViajeras.find((c) => c.userData.pausa > 0);
    if (!caja) {
      caja = cartonAbierto(matCarton);
      const tapa = new THREE.Mesh(geoTapa, matCarton);
      tapa.position.y = 0.09;
      caja.add(tapa);
      caja.position.copy(vp.equipo.grupo.localToWorld(new THREE.Vector3(0, 0.27, 0.12)));
      caja.rotation.y = vp.equipo.grupo.rotation.y;
      caja.userData = { origen: caja.position.clone(), pausa: 0.8, llego: false, libre: false, espera: 1.5 };
      grupoProductos.add(caja);
      cajasViajeras.push(caja);
      vp.equipo.caja.visible = false; // la caja de la mesa es la que se va
    }
    caja.updateMatrixWorld(true);
    for (const m of salen) caja.attach(m);
  }

  function quitarCaja(i) {
    const c = cajasViajeras[i];
    grupoProductos.remove(c);
    c.traverse((o) => { if (o.userData.esProducto) o.material.dispose(); });
    cajasViajeras.splice(i, 1);
  }

  // Avanza las cajas llenas por la cinta hasta Salida; al llegar se descargan y se quitan.
  function moverCajas(dt, idEmp, idSal) {
    const vp = vistas.get(idEmp);
    const vs = vistas.get(idSal);
    for (let i = cajasViajeras.length - 1; i >= 0; i--) {
      const c = cajasViajeras[i];
      const d = c.userData;
      if (!vs) { if (vp) vp.equipo.caja.visible = true; quitarCaja(i); continue; }
      if (d.pausa > 0) { d.pausa -= dt; continue; } // espera un instante por si salen más productos del lote
      if (d.llego) {
        d.espera -= dt;
        if (d.espera <= 0) quitarCaja(i);
        continue;
      }
      const meta = vs.equipo.grupo.localToWorld(new THREE.Vector3(0, 0.2, -0.2));
      const falta = meta.clone().sub(c.position);
      if (falta.length() < 0.02) d.llego = true;
      else c.position.addScaledVector(falta, Math.min(1, (VEL_CINTA * dt) / falta.length()));
      if (!d.libre && c.position.distanceTo(d.origen) > 0.45) { // ya despejó la mesa: entra una caja vacía
        d.libre = true;
        if (vp) vp.equipo.caja.visible = true;
      }
    }
  }

  function limpiarProductos() {
    reiniciando = true;
    actualizarProductos([], 0);
    reiniciando = false;
    const vp = vistas.get(idDeTipo('PACKING'));
    if (vp) vp.equipo.caja.visible = true;
    while (cajasViajeras.length) quitarCaja(cajasViajeras.length - 1);
  }

  // Selección con clic (sin arrastre)
  const raycaster = new THREE.Raycaster();
  let inicioClic = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { inicioClic = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!inicioClic || Math.hypot(e.clientX - inicioClic[0], e.clientY - inicioClic[1]) > 5) return;
    const r = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camara);
    const golpe = raycaster.intersectObjects([...vistas.values()].map((v) => v.equipo.grupo), true)[0];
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
