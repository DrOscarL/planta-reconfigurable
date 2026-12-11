# Conjunto sintético de piezas (arandelas) conformes y defectuosas, 96x96 px, para el laboratorio de visión.
import cv2, numpy as np, os, sys, csv
rng = np.random.default_rng(7)
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
N = 600
def pieza(defecto):
    S = 96
    fondo = int(rng.integers(40, 70))
    img = np.full((S, S, 3), fondo, np.uint8)
    img = cv2.add(img, rng.normal(0, 4, img.shape).astype(np.int16).clip(0, 255).astype(np.uint8))
    cx, cy = S//2 + int(rng.integers(-5, 6)), S//2 + int(rng.integers(-5, 6))
    R = int(rng.integers(30, 35)); r = int(R*rng.uniform(0.32, 0.4))
    tono = int(rng.integers(150, 200))
    color = (tono, tono + int(rng.integers(-5, 6)), tono + int(rng.integers(-8, 4)))
    cv2.circle(img, (cx, cy), R, color, -1, cv2.LINE_AA)
    cv2.circle(img, (cx, cy), r, (fondo, fondo, fondo), -1, cv2.LINE_AA)
    # brillo metálico
    ang = rng.uniform(0, 2*np.pi)
    hx, hy = int(cx + 0.5*R*np.cos(ang)), int(cy + 0.5*R*np.sin(ang))
    capa = img.copy(); cv2.circle(capa, (hx, hy), int(R*0.35), (235, 235, 235), -1, cv2.LINE_AA)
    img = cv2.addWeighted(img, 0.85, capa, 0.15, 0)
    tipo = 'ninguno'
    if defecto:
        tipo = rng.choice(['rayado', 'mancha', 'astillado'])
        if tipo == 'rayado':
            a = rng.uniform(0, np.pi); L = rng.uniform(0.6, 1.0)*R
            p1 = (int(cx + L*np.cos(a)), int(cy + L*np.sin(a))); p2 = (int(cx - L*0.3*np.cos(a)), int(cy - L*0.3*np.sin(a)))
            g = int(rng.integers(70, 110)); cv2.line(img, p1, p2, (g, g, g), int(rng.integers(1, 3)), cv2.LINE_AA)
        elif tipo == 'mancha':
            a = rng.uniform(0, 2*np.pi); d = rng.uniform(r+4, R-5)
            c = (int(cx + d*np.cos(a)), int(cy + d*np.sin(a)))
            cv2.ellipse(img, c, (int(rng.integers(3, 7)), int(rng.integers(2, 5))), float(rng.uniform(0, 180)), 0, 360,
                        (int(rng.integers(60, 90)), int(rng.integers(80, 110)), int(rng.integers(110, 140))), -1, cv2.LINE_AA)
        else:
            a = rng.uniform(0, 2*np.pi); c = (int(cx + R*np.cos(a)), int(cy + R*np.sin(a)))
            cv2.circle(img, c, int(rng.integers(5, 9)), (fondo, fondo, fondo), -1, cv2.LINE_AA)
    img = cv2.GaussianBlur(img, (3, 3), 0)
    # variación de iluminación
    img = cv2.convertScaleAbs(img, alpha=rng.uniform(0.85, 1.15), beta=rng.uniform(-10, 10))
    return img, tipo
with open(os.path.join(out, 'etiquetas.csv'), 'w', newline='') as f:
    w = csv.writer(f); w.writerow(['archivo', 'defectuosa', 'tipo'])
    for i in range(N):
        d = i % 2 == 1
        img, tipo = pieza(d)
        nombre = f'pieza_{i:03d}.png'
        cv2.imwrite(os.path.join(out, nombre), img)
        w.writerow([nombre, int(d), tipo])
print('ok')
