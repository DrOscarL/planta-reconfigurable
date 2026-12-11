// Equipos 3D: cada cubo físico se representa en el gemelo como la máquina del proceso que encarna.
// Todos se construyen en coordenadas locales de una celda (1 × 1), con el flujo de entrada por −z
// y la salida (el frente del cubo) por +z. Cada equipo entrega:
//   - baliza: material de la luz de señalización, que replica el LED del cubo físico;
//   - puestos(k, total): posición local del producto k dentro del equipo;
//   - animar(estado, t, dt): movimiento propio cuando la estación trabaja.

import * as THREE from 'three';

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.15, ...extra });

function utilidades(g, materiales) {
  const registrar = (m) => { materiales.push(m); return m; };
  const caja = (tam, pos, m, padre = g) => {
    const malla = new THREE.Mesh(new THREE.BoxGeometry(...tam), registrar(m));
    malla.position.set(...pos);
    padre.add(malla);
    return malla;
  };
  const cilindro = (rArriba, rAbajo, alto, pos, m, lados = 20, padre = g, abierto = false) => {
    const malla = new THREE.Mesh(new THREE.CylinderGeometry(rArriba, rAbajo, alto, lados, 1, abierto), registrar(m));
    malla.position.set(...pos);
    padre.add(malla);
    return malla;
  };
  return { caja, cilindro, registrar, g };
}

// Torre de señalización con la luz que replica el LED del cubo.
function torreDeSenal(u, pos, altura = 0.55) {
  const [x, , z] = pos;
  u.cilindro(0.012, 0.012, altura, [x, altura / 2, z], mat(0x59646e));
  const baliza = u.registrar(new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.3 }));
  const luz = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.09, 18), baliza);
  luz.position.set(x, altura + 0.045, z);
  u.g.add(luz);
  u.caja([0.1, 0.012, 0.1], [x, altura + 0.096, z], mat(0x2a3138));
  return { baliza, luz };
}

// Tramo de cinta corto que atraviesa el equipo (entrada −z, salida +z).
function tramoDeCinta(u, largo = 0.86, alto = 0.17) {
  u.caja([0.26, 0.04, largo], [0, alto, 0], mat(0x1d232a, { roughness: 0.9 }));
  for (const lado of [-0.15, 0.15]) u.caja([0.03, 0.06, largo], [lado, alto + 0.02, 0], mat(0x8a96a0));
  for (const lz of [-largo / 2 + 0.06, largo / 2 - 0.06]) for (const lx of [-0.12, 0.12]) u.caja([0.03, alto, 0.03], [lx, alto / 2, lz], mat(0x3a434c));
}

const EQUIPOS = {
  // Tolva sobre patas: los productos caen por la boquilla.
  FEEDER(u, acento) {
    for (const [x, z] of [[-0.26, -0.26], [0.26, -0.26], [-0.26, 0.26], [0.26, 0.26]]) u.caja([0.035, 0.62, 0.035], [x, 0.31, z], mat(0x7f8d93));
    const tolva = u.cilindro(0.36, 0.1, 0.32, [0, 0.62, 0], mat(0xc5ced3, { side: THREE.DoubleSide }), 4, undefined, true);
    tolva.rotation.y = Math.PI / 4;
    u.caja([0.52, 0.025, 0.025], [0, 0.78, -0.26], acento);
    u.caja([0.52, 0.025, 0.025], [0, 0.78, 0.26], acento);
    u.caja([0.13, 0.12, 0.13], [0, 0.42, 0], mat(0x7f8d93));
    const compuerta = u.caja([0.12, 0.02, 0.12], [0, 0.35, 0], acento);
    u.caja([0.3, 0.03, 0.5], [0, 0.17, 0.1], mat(0x1d232a));
    const senal = torreDeSenal(u, [0.32, 0, -0.32]);
    return {
      ...senal,
      puestos: (k) => new THREE.Vector3(0, 0.25, 0.08 + 0.12 * k),
      animar(estado, t) { compuerta.position.y = 0.35 - (estado === 'RUN' ? 0.03 * (0.5 + 0.5 * Math.sin(t * 6)) : 0); },
    };
  },

  // Módulo de cinta con motor lateral y rodillos.
  CONVEYOR(u, acento) {
    tramoDeCinta(u, 0.94, 0.17);
    for (const lado of [-0.155, 0.155]) u.caja([0.012, 0.012, 0.94], [lado, 0.215, 0], acento);
    const rodillos = [];
    for (const lz of [-0.4, 0, 0.4]) {
      const r = u.cilindro(0.03, 0.03, 0.27, [0, 0.17, lz], mat(0x9aa6b0), 12);
      r.rotation.z = Math.PI / 2;
      rodillos.push(r);
    }
    const motor = u.cilindro(0.06, 0.06, 0.16, [0.24, 0.12, -0.3], mat(0x5b6670));
    motor.rotation.z = Math.PI / 2;
    u.cilindro(0.065, 0.065, 0.03, [0.33, 0.12, -0.3], acento).rotation.z = Math.PI / 2;
    const senal = torreDeSenal(u, [0.3, 0, 0.32], 0.4);
    return {
      ...senal,
      puestos: (k, total) => new THREE.Vector3(0, 0.25, total <= 1 ? 0 : -0.36 + (0.72 * k) / Math.max(1, total - 1)),
      animar(estado, t, dt) { if (estado === 'RUN') for (const r of rodillos) r.rotation.x += dt * 8; },
    };
  },

  // Estantería de almacenamiento intermedio.
  BUFFER(u, acento) {
    for (const [x, z] of [[-0.3, -0.28], [0.3, -0.28], [-0.3, 0.28], [0.3, 0.28]]) u.caja([0.035, 0.72, 0.035], [x, 0.36, z], acento);
    for (const y of [0.12, 0.38, 0.64]) {
      u.caja([0.64, 0.015, 0.03], [0, y, -0.28], acento);
      u.caja([0.64, 0.015, 0.03], [0, y, 0.28], acento);
      u.caja([0.6, 0.01, 0.56], [0, y, 0], mat(0x56616c, { transparent: true, opacity: 0.55 }));
    }
    const senal = torreDeSenal(u, [0.34, 0, 0.34], 0.82);
    return {
      ...senal,
      puestos: (k) => {
        const nivel = Math.floor(k / 4) % 3;
        const i = k % 4;
        return new THREE.Vector3(((i % 2) - 0.5) * 0.26, [0.19, 0.45, 0.71][nivel], (Math.floor(i / 2) - 0.5) * 0.24);
      },
      animar() {},
    };
  },

  // Centro de mecanizado: cabina con ventana, husillo y panel de control.
  MACHINING_A(u, acento) { return mecanizado(u, acento); },
  MACHINING_B(u, acento) { return mecanizado(u, acento); },

  // Celda robotizada: cinta corta y manipulador de seis articulaciones tipo UR3 que toma y deja productos.
  ROBOT_CELL(u, acento) {
    tramoDeCinta(u, 0.9, 0.17);
    const gris = mat(0xd5d9de);
    const azul = mat(0x3a7bd5);
    u.cilindro(0.07, 0.08, 0.05, [0.26, 0.025, 0.12], gris);
    const base = new THREE.Group();
    base.position.set(0.26, 0.05, 0.12);
    u.g.add(base);
    const brazo = u.cilindro(0.055, 0.055, 0.1, [0, 0.05, 0], azul, 16, base);
    const hombro = new THREE.Group();
    hombro.position.set(0, 0.11, 0);
    base.add(hombro);
    u.caja([0.05, 0.26, 0.05], [0, 0.13, 0], gris, hombro);
    const codo = new THREE.Group();
    codo.position.set(0, 0.26, 0);
    hombro.add(codo);
    u.cilindro(0.035, 0.035, 0.08, [0, 0, 0], azul, 16, codo).rotation.z = Math.PI / 2;
    u.caja([0.04, 0.04, 0.22], [0, 0, -0.11], gris, codo);
    u.caja([0.05, 0.08, 0.05], [0, -0.04, -0.22], azul, codo);
    const senal = torreDeSenal(u, [-0.3, 0, 0.32], 0.4);
    void brazo;
    return {
      ...senal,
      puestos: () => new THREE.Vector3(0, 0.25, 0),
      animar(estado, t) {
        const activo = estado === 'RUN';
        base.rotation.y = activo ? 0.9 * Math.sin(t * 2.2) : 0;
        hombro.rotation.x = activo ? -0.5 + 0.25 * Math.sin(t * 4.4) : -0.3;
        codo.rotation.x = activo ? 0.9 + 0.3 * Math.cos(t * 4.4) : 1.0;
      },
    };
  },

  // Pórtico de inspección con cámara, barra de escaneo y monitor.
  QUALITY(u, acento) {
    tramoDeCinta(u, 0.9, 0.17);
    for (const x of [-0.24, 0.24]) u.caja([0.04, 0.62, 0.04], [x, 0.31, 0], mat(0x7f8d93));
    u.caja([0.52, 0.05, 0.06], [0, 0.62, 0], mat(0x7f8d93));
    u.caja([0.52, 0.012, 0.062], [0, 0.65, 0], acento);
    u.caja([0.11, 0.1, 0.11], [0, 0.54, 0], mat(0x1c2321));
    u.cilindro(0.03, 0.03, 0.04, [0, 0.475, 0], mat(0x10151a)).rotation.x = 0;
    const barra = u.caja([0.3, 0.008, 0.02], [0, 0.3, 0], new THREE.MeshBasicMaterial({ color: 0x7ef0c4, toneMapped: false }));
    // Monitor lateral con la marca de aprobación
    u.caja([0.02, 0.36, 0.02], [0.38, 0.18, 0.18], mat(0x59646e));
    const lienzo = document.createElement('canvas');
    lienzo.width = 128; lienzo.height = 80;
    const ctx = lienzo.getContext('2d');
    ctx.fillStyle = '#0d2a1d'; ctx.fillRect(0, 0, 128, 80);
    ctx.strokeStyle = '#4ef0a0'; ctx.lineWidth = 10; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(38, 42); ctx.lineTo(56, 60); ctx.lineTo(92, 22); ctx.stroke();
    const textura = new THREE.CanvasTexture(lienzo);
    textura.colorSpace = THREE.SRGBColorSpace;
    const monitor = u.caja([0.02, 0.15, 0.22], [0.38, 0.42, 0.18], mat(0x1c2321));
    const pantalla = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.13), u.registrar(new THREE.MeshBasicMaterial({ map: textura, toneMapped: false })));
    pantalla.rotation.y = -Math.PI / 2;
    pantalla.position.set(-0.012, 0, 0);
    monitor.add(pantalla);
    const senal = torreDeSenal(u, [-0.34, 0, 0.34], 0.5);
    return {
      ...senal,
      puestos: () => new THREE.Vector3(0, 0.25, 0),
      animar(estado, t) {
        barra.visible = estado === 'RUN';
        barra.position.z = 0.12 * Math.sin(t * 5);
      },
    };
  },

  // Encajonadora: mesa de entrada, caja de cartón y prensa que la cierra.
  PACKING(u, acento) {
    u.caja([0.6, 0.18, 0.6], [0, 0.09, 0], mat(0xc5ced3));
    u.caja([0.6, 0.015, 0.6], [0, 0.185, 0], acento);
    const carton = mat(0xc8935a, { roughness: 0.85 });
    // Caja grande de cartón. Es un grupo para poder ocultarla cuando sale llena hacia la Salida (ver escena.js).
    const caja = new THREE.Group();
    u.g.add(caja);
    u.caja([0.26, 0.16, 0.26], [0, 0.27, 0.12], carton, caja);
    const solapas = [[-0.14, 0.12, 0.5], [0.14, 0.12, -0.5]].map(([x, z, ry]) => {
      const s = u.caja([0.02, 0.1, 0.26], [x, 0.38, z], carton, caja);
      s.rotation.z = ry;
      return s;
    });
    const tapa = u.caja([0.28, 0.02, 0.28], [0, 0.36, 0.12], carton, caja); // tapa que cierra la caja
    tapa.visible = false;
    for (const x of [-0.27, 0.27]) u.caja([0.035, 0.66, 0.035], [x, 0.33, 0.12], mat(0x7f8d93));
    u.caja([0.6, 0.05, 0.08], [0, 0.66, 0.12], mat(0x7f8d93));
    const prensa = u.caja([0.24, 0.04, 0.24], [0, 0.55, 0.12], acento);
    u.cilindro(0.02, 0.02, 0.1, [0, 0.06, 0], mat(0xb9c3cb), 10, prensa);
    const senal = torreDeSenal(u, [0.33, 0, -0.33], 0.5);
    return {
      ...senal,
      caja,
      puestos: (k) => new THREE.Vector3(-0.14 + 0.14 * (k % 3), 0.24 + 0.1 * Math.floor(k / 3), -0.18),
      animar(estado) {
        const empacando = estado === 'RUN';
        tapa.visible = empacando;
        for (const s of solapas) s.visible = !empacando;
        prensa.position.y = empacando ? 0.39 : 0.55; // la prensa baja y aprieta la tapa
      },
    };
  },

  // Despacho: portal de salida y tarima con cajas.
  OUTPUT(u, acento) {
    for (const x of [-0.27, 0.27]) u.caja([0.035, 0.55, 0.035], [x, 0.275, -0.2], mat(0x7f8d93));
    u.caja([0.58, 0.04, 0.04], [0, 0.55, -0.2], mat(0x7f8d93));
    u.caja([0.58, 0.012, 0.042], [0, 0.575, -0.2], acento);
    u.caja([0.5, 0.05, 0.5], [0, 0.025, 0.12], mat(0x9a7b4f, { roughness: 0.85 }));
    const caja = mat(0xe8a15a, { roughness: 0.7 });
    for (const [x, y, z] of [[-0.11, 0.12, 0.02], [0.11, 0.12, 0.02], [-0.11, 0.12, 0.24], [0.11, 0.12, 0.24], [0, 0.3, 0.13]]) u.caja([0.18, 0.15, 0.18], [x, y, z], caja);
    const senal = torreDeSenal(u, [0.34, 0, -0.34], 0.6);
    return { ...senal, puestos: () => new THREE.Vector3(0, 0.12, -0.25), animar() {} };
  },
};

function mecanizado(u, acento) {
  u.caja([0.66, 0.12, 0.58], [0, 0.06, 0], mat(0x3a434c));
  const cabina = mat(0xc5ced3);
  u.caja([0.66, 0.46, 0.04], [0, 0.35, -0.27], cabina);
  for (const x of [-0.31, 0.31]) u.caja([0.04, 0.46, 0.58], [x, 0.35, 0], cabina);
  u.caja([0.66, 0.03, 0.58], [0, 0.635, 0], mat(0x9fd3ff, { transparent: true, opacity: 0.25, roughness: 0.1 }));
  for (const z of [-0.29, 0.29]) u.caja([0.68, 0.03, 0.03], [0, 0.65, z], acento);
  for (const x of [-0.33, 0.33]) u.caja([0.03, 0.03, 0.6], [x, 0.65, 0], acento);
  u.caja([0.68, 0.03, 0.03], [0, 0.2, 0.29], acento);
  u.caja([0.58, 0.3, 0.012], [0, 0.4, 0.29], mat(0x9fd3ff, { transparent: true, opacity: 0.22, roughness: 0.1 }));
  u.caja([0.36, 0.04, 0.3], [0, 0.15, 0], mat(0x6c7880));
  const cabezal = u.caja([0.12, 0.16, 0.12], [0, 0.5, 0], mat(0x59646e));
  const husillo = u.cilindro(0.018, 0.01, 0.12, [0, -0.13, 0], mat(0xdfe6ec), 10, cabezal);
  const panel = u.caja([0.04, 0.22, 0.16], [0.35, 0.42, 0.15], mat(0x1c2321));
  const pantallaMat = u.registrar(new THREE.MeshStandardMaterial({ color: 0x0b2a4a, emissive: 0x3b82f6, emissiveIntensity: 0.2 }));
  const pantalla = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.1), pantallaMat);
  pantalla.rotation.y = Math.PI / 2;
  pantalla.position.set(0.022, 0.03, 0);
  panel.add(pantalla);
  const senal = torreDeSenal(u, [-0.36, 0, -0.3], 0.8);
  return {
    ...senal,
    puestos: () => new THREE.Vector3(0, 0.23, 0),
    animar(estado, t, dt) {
      const activo = estado === 'RUN';
      if (activo) husillo.rotation.y += dt * 30;
      cabezal.position.y = activo ? 0.47 + 0.03 * Math.sin(t * 3) : 0.52;
      pantallaMat.emissiveIntensity = activo ? 0.9 : 0.2;
    },
  };
}

// Construye el equipo del tipo indicado dentro de un grupo nuevo.
export function construirEquipo(type, colorTipo) {
  const g = new THREE.Group();
  const materiales = [];
  const u = utilidades(g, materiales);
  const acento = new THREE.MeshStandardMaterial({ color: colorTipo, roughness: 0.4, emissive: colorTipo, emissiveIntensity: 0.12 });
  materiales.push(acento);
  const partes = EQUIPOS[type](u, acento);
  return { grupo: g, materiales, acento, ...partes };
}
