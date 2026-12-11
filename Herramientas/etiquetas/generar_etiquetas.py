"""Genera etiquetas_planta.pdf: tarjetas de 6 cm con AprilTag tag36h11 para la planta tangible y la celda digital."""
import cv2, tempfile, os
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.pdfgen import canvas

TARJETAS = [
    (0, 'Alimentación', 'salida ↓'), (1, 'Transporte', 'salida ↓'), (2, 'Almacén intermedio', 'salidas ↙ ↘'),
    (3, 'Mecanizado A', 'salida ↓'), (4, 'Mecanizado B', 'salida ↓'), (5, 'Inspección', 'salida ↓'),
    (6, 'Empaquetado', 'salida ↓'), (7, 'Salida', ''), (8, 'Celda robotizada', 'salida ↓'),
    (9, 'Base del robot', 'celda robotizada'), (10, 'Toma', 'celda robotizada'), (11, 'Depósito', 'celda robotizada'), (12, 'Descarte', 'celda robotizada'),
]
LADO, TAG = 6 * cm, 4.2 * cm
dic = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_APRILTAG_36h11)
tmp = tempfile.mkdtemp()
c = canvas.Canvas('etiquetas_planta.pdf', pagesize=A4)
W, H = A4
c.setTitle('Etiquetas AprilTag · Módulo 2')
c.setFont('Helvetica-Bold', 13)
c.drawString(2 * cm, H - 1.6 * cm, 'Etiquetas de la planta tangible · Módulo 2')
c.setFont('Helvetica', 9)
for k, t in enumerate([
    'Imprimir al 100 % (sin «ajustar a la página»). Cada tarjeta mide 6 × 6 cm; recortar por la línea gris.',
    'El nombre de la estación marca la parte de atrás: el producto sale por el borde opuesto (indicado con la flecha).',
    'Para formar la línea, poner las tarjetas una al lado de la otra, alineadas en una grilla, y apuntar la cámara desde arriba.',
]):
    c.drawString(2 * cm, H - 2.3 * cm - k * 0.45 * cm, t)
x0, y0 = (W - 3 * LADO) / 2, H - 4.2 * cm - LADO
for i, (tid, nombre, nota) in enumerate(TARJETAS):
    if i and i % 12 == 0:
        c.showPage()
    k = i % 12
    x, y = x0 + (k % 3) * LADO, y0 - (k // 3) * LADO
    c.setStrokeColorRGB(.7, .7, .7); c.setDash(2, 2); c.rect(x, y, LADO, LADO); c.setDash()
    img = cv2.generateImageMarker if False else cv2.aruco.generateImageMarker(dic, tid, 400)
    img = cv2.copyMakeBorder(img, 50, 50, 50, 50, cv2.BORDER_CONSTANT, value=255)
    p = os.path.join(tmp, f'{tid}.png'); cv2.imwrite(p, cv2.resize(img, (500, 500), interpolation=cv2.INTER_NEAREST))
    # el tag con su borde blanco ocupa 4.2 cm · 500/400
    s = TAG * 500 / 400
    c.drawImage(p, x + (LADO - s) / 2, y + (LADO - s) / 2 - 0.1 * cm, s, s)
    c.setFillColorRGB(0, 0, 0)
    c.setFont('Helvetica-Bold', 9); c.drawCentredString(x + LADO / 2, y + LADO - 0.42 * cm, f'{tid} · {nombre}')
    cx, by = x + LADO / 2, y + 0.22 * cm
    def flecha(dx):
        p = c.beginPath(); p.moveTo(cx + dx - 0.18 * cm, by + 0.22 * cm); p.lineTo(cx + dx + 0.18 * cm, by + 0.22 * cm)
        p.lineTo(cx + dx, by); p.close(); c.drawPath(p, fill=1, stroke=0)
    c.setFont('Helvetica', 7)
    if nota == 'salida ↓':
        flecha(0); c.drawString(cx + 0.3 * cm, by + 0.05 * cm, 'salida')
    elif nota.startswith('salidas'):
        flecha(-2.4 * cm); flecha(2.4 * cm); c.drawCentredString(cx, by + 0.05 * cm, 'salidas en diagonal')
    elif nota:
        c.drawCentredString(cx, by + 0.05 * cm, nota)
c.showPage(); c.save()
print('ok')
