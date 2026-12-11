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
    if (d.id < 0 || d.id > 8) continue;
    const centro = d.esquinas.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
    const celda = cal.celda(centro);
    if (!celda) continue;
    const previo = mejores.get(d.id);
    if (!previo || d.lado > previo.lado) mejores.set(d.id, { lado: d.lado, row: celda[0], col: celda[1], rotation: cal.giro(d.esquinas) });
  }
  return [...mejores.entries()].sort((a, b) => a[0] - b[0]).map(([id, v]) => ({ id, row: v.row, col: v.col, rotation: v.rotation }));
}

/* ---------- Disposición sin grilla dibujada ---------- */
//
// Los cubos definen la grilla entre ellos: la dirección de filas y columnas sale de los bordes de
// los tags (los cubos están alineados entre sí) y el tamaño de celda de la distancia entre centros
// de cubos vecinos. Cada cubo se lleva a la celda entera más cercana, de modo que basta con poner
// los cubos juntos y más o menos alineados. Con la cámara cenital, la fila crece hacia abajo de la
// imagen y la columna hacia la derecha, como antes.

const LADO_A_CELDA = 1.9; // celda ≈ 1,9 lados de tag, solo si hay un único cubo a la vista

const media = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const mediana = (xs) => { const o = [...xs].sort((a, b) => a - b); const n = o.length; return n % 2 ? o[(n - 1) / 2] : (o[n / 2 - 1] + o[n / 2]) / 2; };
const centroDe = (e) => e.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);

// detecciones: [{id, esquinas (orden aruco), lado}] · devuelve
// { estaciones: [{id,row,col,rotation}], celdas: [{id, esquinasImagen}], problema, desalineados }
export function disposicionRelativa(detecciones, { cols = 7, rows = 5, rotacion = 0 } = {}) {
  const mejores = new Map();
  for (const d of detecciones) {
    if (d.id < 0 || d.id > 8) continue;
    if (!mejores.has(d.id) || d.lado > mejores.get(d.id).lado) mejores.set(d.id, d);
  }
  const tags = [...mejores.values()].map((d) => ({ ...d, centro: centroDe(d.esquinas) }));
  if (!tags.length) return { estaciones: [], celdas: [], problema: null, desalineados: [] };

  // Dirección de la grilla: promedio circular del ángulo de los bordes, módulo 90°.
  let cx = 0;
  let sx = 0;
  for (const t of tags) {
    for (let k = 0; k < 4; k++) {
      const a = t.esquinas[k];
      const b = t.esquinas[(k + 1) % 4];
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      cx += Math.cos(4 * ang);
      sx += Math.sin(4 * ang);
    }
  }
  const th = Math.atan2(sx, cx) / 4; // entre -45° y 45°: eje de columnas, el más cercano a la derecha de la imagen
  const ex = [Math.cos(th), Math.sin(th)]; // columna +1
  const ey = [-Math.sin(th), Math.cos(th)]; // fila +1 (hacia abajo en la imagen)
  const proy = (p) => [p[0] * ex[0] + p[1] * ex[1], p[0] * ey[0] + p[1] * ey[1]];
  for (const t of tags) t.uv = proy(t.centro);

  // Tamaño de celda: mediana de la distancia de cada cubo a su vecino más cercano, medida por eje
  // (un vecino en diagonal también está a una celda).
  const lado = mediana(tags.map((t) => t.lado));
  let paso = lado * LADO_A_CELDA;
  if (tags.length > 1) {
    const vecino = tags.map((t) => Math.min(...tags.filter((o) => o !== t)
      .map((o) => Math.max(Math.abs(o.uv[0] - t.uv[0]), Math.abs(o.uv[1] - t.uv[1])))));
    const candidato = mediana(vecino);
    if (candidato > 1.1 * lado && candidato < 4 * lado) paso = candidato;
  }

  // Fase de la grilla: promedio circular de la parte fraccionaria de cada coordenada.
  const fase = (k) => {
    const c = media(tags.map((t) => Math.cos((2 * Math.PI * t.uv[k]) / paso)));
    const s = media(tags.map((t) => Math.sin((2 * Math.PI * t.uv[k]) / paso)));
    return (Math.atan2(s, c) / (2 * Math.PI)) * paso;
  };
  const off = [fase(0), fase(1)];
  const desalineados = [];
  for (const t of tags) {
    const u = (t.uv[0] - off[0]) / paso;
    const v = (t.uv[1] - off[1]) / paso;
    t.col = Math.round(u);
    t.row = Math.round(v);
    if (Math.max(Math.abs(u - t.col), Math.abs(v - t.row)) > 0.3) desalineados.push(t.id);
    // Giro: frente del cubo = borde inferior del tag impreso, expresado en los ejes de la grilla.
    const f = centroDe([t.esquinas[2], t.esquinas[3], t.esquinas[2], t.esquinas[3]]);
    const [a, b] = proy([f[0] - t.centro[0], f[1] - t.centro[1]]);
    const ang = (Math.atan2(a, b) * 180) / Math.PI;
    t.rotation = (((Math.round(ang / 90) * 90 + rotacion) % 360) + 360) % 360;
  }

  const minC = Math.min(...tags.map((t) => t.col));
  const minR = Math.min(...tags.map((t) => t.row));
  const ancho = Math.max(...tags.map((t) => t.col)) - minC + 1;
  const alto = Math.max(...tags.map((t) => t.row)) - minR + 1;
  const ocupadas = new Map();
  let problema = null;
  for (const t of tags) {
    const clave = `${t.row},${t.col}`;
    if (ocupadas.has(clave)) problema = `Los cubos ${ocupadas.get(clave)} y ${t.id} quedaron en la misma celda`;
    ocupadas.set(clave, t.id);
  }
  if (ancho > cols || alto > rows) problema = `La disposición ocupa ${ancho} × ${alto} celdas; el máximo es ${cols} × ${rows}`;

  // Se centra en la matriz del gemelo; solo importan las posiciones relativas.
  const dc = Math.floor((cols - ancho) / 2) - minC;
  const dr = Math.floor((rows - alto) / 2) - minR;
  const aImagen = (u, v) => {
    const x = off[0] + u * paso;
    const y = off[1] + v * paso;
    return [x * ex[0] + y * ey[0], x * ex[1] + y * ey[1]];
  };
  const celdas = tags.map((t) => ({
    id: t.id,
    esquinas: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([a, b]) => aImagen(t.col + a, t.row + b)),
  }));
  const estaciones = tags.map((t) => ({ id: t.id, row: t.row + dr, col: t.col + dc, rotation: t.rotation }))
    .sort((a, b) => a.id - b.id);
  return { estaciones, celdas, problema, desalineados, paso };
}
