// Calibración de la matriz para el detector web: la misma geometría que
// "Detector Tags/calibracion_matriz.py". Sin DOM ni OpenCV, para poder probarla en Node.
//
// Las esquinas del tablero se marcan en sentido horario, como se ven en la imagen:
// arriba-izquierda (F1 C1), arriba-derecha, abajo-derecha, abajo-izquierda.
// Una homografía H lleva cada punto de la imagen a (columna, fila) en unidades de celda.

// Homografía que lleva los 4 puntos `de` a los 4 puntos `a` (resolución directa de 8 incógnitas).
export function homografia(de, a) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = de[i];
    const [u, v] = a[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = resolver(A, b);
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
}

function resolver(A, b) {
  const n = b.length;
  const M = A.map((fila, i) => [...fila, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) throw new Error('Esquinas degeneradas');
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((fila, i) => fila[n] / fila[i]);
}

export function proyectar(H, [x, y]) {
  const w = H[2][0] * x + H[2][1] * y + H[2][2];
  return [(H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w];
}

// Valida el orden de las esquinas: deben formar un cuadrilátero convexo recorrido en sentido horario
// sobre la imagen (y hacia abajo). Devuelve null si está bien o un texto con el problema.
export function revisarEsquinas(esq, { espejo = false } = {}) {
  if (esq.length !== 4) return 'Faltan esquinas';
  const giros = esq.map((p, i) => {
    const q = esq[(i + 1) % 4];
    const r = esq[(i + 2) % 4];
    return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
  });
  const horario = giros.every((g) => g > 0);
  const antihorario = giros.every((g) => g < 0);
  if (!horario && !antihorario) return 'Las esquinas no forman un cuadrilátero válido; márcalas en orden';
  if (antihorario && !espejo) return 'Las esquinas quedaron en sentido antihorario; márcalas en el sentido de las agujas del reloj';
  return null;
}

export function crearCalibracion({ esquinas, cols = 7, rows = 5, rotacion = 0 }) {
  const H = homografia(esquinas, [[0, 0], [cols, 0], [cols, rows], [0, rows]]);
  const Hinv = homografia([[0, 0], [cols, 0], [cols, rows], [0, rows]], esquinas);
  return {
    esquinas, cols, rows, rotacion,
    // (fila, columna) desde 0, o null si cae fuera de la matriz
    celda(punto) {
      const [c, r] = proyectar(H, punto);
      return c >= 0 && c < cols && r >= 0 && r < rows ? [Math.floor(r), Math.floor(c)] : null;
    },
    // Esquinas en el orden de OpenCV aruco: arriba-izq, arriba-der, abajo-der, abajo-izq del tag impreso.
    // El frente del cubo es el borde inferior del tag impreso. Frente hacia fila creciente = 0,
    // hacia la derecha = 90, hacia arriba = 180, hacia la izquierda = 270 (giro antihorario suma 90).
    giro(esq) {
      const centro = esq.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
      const frente = [(esq[2][0] + esq[3][0]) / 2, (esq[2][1] + esq[3][1]) / 2];
      const [c0, r0] = proyectar(H, centro);
      const [c1, r1] = proyectar(H, frente);
      const angulo = (Math.atan2(c1 - c0, r1 - r0) * 180) / Math.PI;
      return (((Math.round(angulo / 90) * 90 + rotacion) % 360) + 360) % 360;
    },
    // Punto de la imagen para la esquina de celda (columna, fila), para dibujar la cuadrícula
    aImagen: (c, r) => proyectar(Hinv, [c, r]),
  };
}

// Disposición publicable a partir de las detecciones [{id, esquinas, lado}]: un cubo por ID (0..7),
// el de mayor tamaño si se repite, dentro de la matriz. Misma regla que publicador_mqtt.py.
export function disposicion(detecciones, cal) {
  const mejores = new Map();
  for (const d of detecciones) {
    if (d.id < 0 || d.id > 7) continue;
    const centro = d.esquinas.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
    const celda = cal.celda(centro);
    if (!celda) continue;
    const previo = mejores.get(d.id);
    if (!previo || d.lado > previo.lado) mejores.set(d.id, { lado: d.lado, row: celda[0], col: celda[1], rotation: cal.giro(d.esquinas) });
  }
  return [...mejores.entries()].sort((a, b) => a[0] - b[0]).map(([id, v]) => ({ id, row: v.row, col: v.col, rotation: v.rotation }));
}
