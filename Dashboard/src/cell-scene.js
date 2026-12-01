// Escena 3D de la celda de clasificación. Dibuja las piezas y devuelve:
//   views: una "vista" por estación (la misma forma que usa main.js: lamp, material, cap, beam)
//   arm:   { update({ x, z, y, closed }) } mueve el brazo SCARA hacia la punta indicada
import * as THREE from 'three';
import { CELL, CELL_STATIONS } from './cell.js';

const hex = (color) => `#${color.toString(16).padStart(6, '0')}`;

export function buildCellScene({ group, box, makeMaterial, makeLabel, buildBelt, process }) {
  const { beltZ, arm: armSpec, belt2, zones } = CELL;
  const views = new Map();
  const dark = makeMaterial(0x1c2321);
  const metal = makeMaterial(0x5b6a66, 0.4);
  const frontZ = beltZ + 1.05; // los sensores van al frente de la cinta

  const accentFor = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.1, emissive: color, emissiveIntensity: 0.05 });
  const beamMaterial = (color) => new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.85 });
  const lampAt = (parent, color, x, y, z) => {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshBasicMaterial({ color }));
    lamp.position.set(x, y, z);
    parent.add(lamp);
    return lamp;
  };
  const addLabel = (parent, station, index, y) => {
    const label = makeLabel(`${String(index + 1).padStart(2, '0')} ${station.short}`, hex(station.color));
    label.position.set(0, y, 0);
    parent.add(label);
  };
  const register = (station, parts) => views.set(station.id, { scanner: null, beam: null, ...parts });

  buildBelt(group, process.belts);

  // Poste de sensor al frente de la cinta; el haz cruza la cinta mientras trabaja.
  function sensorPost(station, index, x, { panel = false } = {}) {
    const accent = accentFor(station.color);
    const g = new THREE.Group();
    g.position.set(x, 0, frontZ);
    group.add(g);
    box(g, [0.1, 0.6, 0.1], [0, 0.3, 0], dark);
    const head = panel ? box(g, [0.5, 0.34, 0.08], [0, 0.7, 0], accent) : box(g, [0.26, 0.22, 0.26], [0, 0.62, 0], accent);
    const lamp = lampAt(g, station.color, 0, head.position.y + 0.26, 0);
    let beam;
    if (panel) {
      beam = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.02, 8, 28), beamMaterial(station.color)); // ondas del lector RFID
      beam.position.set(0, 0.7, -0.45);
    } else {
      beam = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 1.1), beamMaterial(station.color));
      beam.position.set(0, 0.62, -0.55);
    }
    beam.visible = false;
    g.add(beam);
    addLabel(g, station, index, 1.55);
    register(station, { group: g, cap: head, capBaseY: head.position.y, lamp, material: accent, beam });
  }

  CELL_STATIONS.forEach((station, index) => {
    if (station.id === 'MAGAZIN') {
      // tolva sobre el inicio de la cinta
      const accent = accentFor(station.color);
      const g = new THREE.Group();
      g.position.set(CELL.entryX + 0.2, 0, beltZ);
      group.add(g);
      [[-0.62, -0.78], [0.62, -0.78], [-0.62, 0.78], [0.62, 0.78]].forEach(([lx, lz]) => box(g, [0.08, 1.1, 0.08], [lx, 0.55, lz], dark));
      const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.32, 0.8, 4, 1, true), accent);
      funnel.rotation.y = Math.PI / 4;
      funnel.position.y = 1.5;
      funnel.castShadow = true;
      funnel.material.side = THREE.DoubleSide;
      g.add(funnel);
      const gate = box(g, [0.34, 0.05, 0.34], [0, 1.03, 0], accent);
      const lamp = lampAt(g, station.color, 0, 1.95, 0.6);
      addLabel(g, station, index, 2.45);
      register(station, { group: g, cap: gate, capBaseY: 1.03, lamp, material: accent });
    } else if (station.id === 'ENTRADA') {
      sensorPost(station, index, station.x);
    } else if (station.id === 'RFID') {
      sensorPost(station, index, station.x, { panel: true });
    } else if (station.id === 'CAMARA') {
      // pórtico con la cámara sobre la cinta y su cono de visión
      const accent = accentFor(station.color);
      const g = new THREE.Group();
      g.position.set(station.x, 0, beltZ);
      group.add(g);
      box(g, [0.1, 2.0, 0.1], [0, 1.0, -1.0], dark);
      box(g, [0.1, 2.0, 0.1], [0, 1.0, 1.0], dark);
      box(g, [0.12, 0.1, 2.1], [0, 2.0, 0], metal);
      const body = box(g, [0.4, 0.28, 0.4], [0, 1.82, 0], accent);
      const lamp = lampAt(g, station.color, 0, 2.12, 0);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.25, 20, 1, true), new THREE.MeshBasicMaterial({ color: station.color, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
      cone.rotation.x = Math.PI;
      cone.position.y = 1.05;
      cone.visible = false;
      g.add(cone);
      addLabel(g, station, index, 2.55);
      register(station, { group: g, cap: body, capBaseY: 1.82, lamp, material: accent, beam: cone });
    } else if (station.id === 'SPICK') {
      // zona de pick marcada sobre la cinta, con su sensor
      sensorPost(station, index, station.x);
      const accent = views.get('SPICK').material;
      const frame = new THREE.Group();
      frame.position.set(station.x, 0.215, beltZ);
      group.add(frame);
      box(frame, [0.78, 0.02, 0.04], [0, 0, -0.37], accent, { castShadow: false });
      box(frame, [0.78, 0.02, 0.04], [0, 0, 0.37], accent, { castShadow: false });
      box(frame, [0.04, 0.02, 0.78], [-0.37, 0, 0], accent, { castShadow: false });
      box(frame, [0.04, 0.02, 0.78], [0.37, 0, 0], accent, { castShadow: false });
    }
  });

  // Cinta 2: dos zonas de clasificación
  const zoneLook = { A: 0x3b82f6, B: 0xef4444 };
  Object.entries(zones).forEach(([name, spot]) => {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.01, 2.4), new THREE.MeshBasicMaterial({ color: zoneLook[name], transparent: true, opacity: 0.28, toneMapped: false }));
    pad.position.set(spot.x, 0.215, spot.z);
    group.add(pad);
    const label = makeLabel(`ZONA ${name}`, hex(zoneLook[name]), 0.9);
    label.position.set(spot.x + 1.4, 0.9, spot.z);
    group.add(label);
  });
  const beltLabel1 = makeLabel('CINTA 1', '#98a5a1', 0.7);
  beltLabel1.position.set(CELL.entryX + 3.2, 0.2, beltZ + 1.6);
  group.add(beltLabel1);
  const beltLabel2 = makeLabel('CINTA 2', '#98a5a1', 0.7);
  beltLabel2.position.set(belt2.x + 1.4, 0.2, belt2.zMax - 0.2);
  group.add(beltLabel2);

  // Brazo SCARA: base, dos eslabones horizontales, eje Z (varilla) y pinza.
  const { x: bx, z: bz, l1, l2, linkY } = armSpec;
  const armGroup = new THREE.Group();
  group.add(armGroup);
  box(armGroup, [0.95, 0.12, 0.95], [bx, 0.06, bz], dark);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, linkY, 16), metal);
  column.position.set(bx, linkY / 2, bz);
  column.castShadow = true;
  armGroup.add(column);
  const link1 = box(armGroup, [l1, 0.14, 0.24], [0, linkY, 0], metal);
  const link2 = box(armGroup, [l2, 0.14, 0.2], [0, linkY + 0.17, 0], metal);
  const elbow = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.36, 16), dark);
  elbow.castShadow = true;
  armGroup.add(elbow);
  const quill = box(armGroup, [0.07, 1, 0.07], [0, 1, 0], makeMaterial(0x8a9895, 0.3));
  const palm = box(armGroup, [0.62, 0.06, 0.2], [0, 1, 0], dark);
  const fingerMaterial = makeMaterial(0xe8eeec, 0.4);
  const fingerL = box(armGroup, [0.05, 0.3, 0.18], [0, 1, 0], fingerMaterial);
  const fingerR = box(armGroup, [0.05, 0.3, 0.18], [0, 1, 0], fingerMaterial);
  const armLabel = makeLabel('BRAZO PICK-AND-PLACE', '#98a5a1', 1.1);
  armLabel.position.set(bx, 2.75, bz);
  armGroup.add(armLabel);

  const topY = linkY + 0.17;
  function alongXZ(mesh, from, to, y) {
    mesh.position.set((from.x + to.x) / 2, y, (from.z + to.z) / 2);
    mesh.rotation.y = Math.atan2(-(to.z - from.z), to.x - from.x);
  }
  const arm = {
    update({ x, z, y, closed }) {
      // cinemática inversa de dos eslabones en el plano horizontal (codo hacia afuera)
      let d = Math.hypot(x - bx, z - bz);
      d = Math.min(Math.max(d, 0.4), l1 + l2 - 0.02);
      const a = Math.atan2(z - bz, x - bx);
      const t = Math.acos(THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
      const shoulder = a - t;
      const joint = { x: bx + l1 * Math.cos(shoulder), z: bz + l1 * Math.sin(shoulder) };
      const tip = { x: bx + d * Math.cos(a), z: bz + d * Math.sin(a) };
      alongXZ(link1, { x: bx, z: bz }, joint, linkY);
      alongXZ(link2, joint, tip, topY);
      elbow.position.set(joint.x, linkY + 0.08, joint.z);
      quill.scale.y = topY - y;
      quill.position.set(tip.x, (topY + y) / 2, tip.z);
      palm.position.set(tip.x, y - 0.03, tip.z);
      const gap = closed ? 0.235 : 0.3;
      fingerL.position.set(tip.x - gap, y - 0.27, tip.z);
      fingerR.position.set(tip.x + gap, y - 0.27, tip.z);
    },
  };
  arm.update({ ...armSpec.home, y: 1.7, closed: false });

  return { views, arm };
}
