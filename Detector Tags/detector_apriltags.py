"""Detector de varias familias AprilTag usando una camara USB.

Muestra la familia, el ID y el tamano aparente de cada etiqueta en pixeles.
No estima distancias, por lo que no hace falta indicar el tamano fisico del tag.
"""

from __future__ import annotations

import argparse
import getpass
import os
import sys
import time
from dataclasses import dataclass

import cv2
import numpy as np
from pupil_apriltags import Detector

from calibracion_matriz import GRID_COLS, GRID_ROWS, MatrixCalibration, calibrate
from publicador_mqtt import PublicadorTopologia


# Familias incluidas en la biblioteca AprilTag 3 usada por pupil-apriltags.
PUPIL_FAMILIES = (
    "tag16h5",
    "tag25h9",
    "tag36h11",
    "tagCircle21h7",
    "tagCircle49h12",
    "tagCustom48h12",
    "tagStandard41h12",
    "tagStandard52h13",
)

# tag36h10 esta disponible como diccionario AprilTag en OpenCV.
OPENCV_FAMILY = "tag36h10"
ALL_FAMILIES = PUPIL_FAMILIES + (OPENCV_FAMILY,)

COLORS = (
    (0, 220, 255),
    (80, 220, 80),
    (255, 160, 40),
    (220, 80, 220),
    (80, 180, 255),
    (255, 100, 100),
    (160, 255, 80),
    (255, 200, 100),
    (100, 220, 220),
)

# ID del tag = ID del cubo = tipo de estacion (Integracion/CONTRATO_MQTT.md).
PROCESS_BY_ID = {
    0: "Alimentacion",
    1: "Transporte",
    2: "Almacen intermedio",
    3: "Mecanizado A",
    4: "Mecanizado B",
    5: "Inspeccion",
    6: "Empaquetado",
    7: "Salida",
}


@dataclass
class TagDetection:
    family: str
    tag_id: int
    corners: np.ndarray
    center: np.ndarray
    hamming: int
    margin: float

    @property
    def size_px(self) -> float:
        """Longitud media de los cuatro lados del contorno detectado."""
        points = self.corners.astype(np.float32)
        return float(
            np.mean(
                [
                    np.linalg.norm(points[(i + 1) % 4] - points[i])
                    for i in range(4)
                ]
            )
        )

    @property
    def area_px(self) -> float:
        return abs(float(cv2.contourArea(self.corners.astype(np.float32))))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Detecta varias familias AprilTag desde una camara."
    )
    parser.add_argument("--camera", type=int, default=0, help="Indice de camara (0, 1, ...)")
    parser.add_argument("--width", type=int, default=1280, help="Ancho solicitado")
    parser.add_argument("--height", type=int, default=720, help="Alto solicitado")
    parser.add_argument(
        "--min-margin",
        type=float,
        default=25.0,
        help="Confianza minima para pupil-apriltags (menor detecta mas, pero puede fallar mas)",
    )
    parser.add_argument(
        "--max-hamming",
        type=int,
        choices=(0, 1, 2),
        default=1,
        help="Cantidad maxima de bits corregidos",
    )
    parser.add_argument(
        "--families",
        nargs="+",
        default=list(ALL_FAMILIES),
        choices=ALL_FAMILIES,
        help="Familias a buscar; de forma predeterminada busca todas",
    )
    parser.add_argument(
        "--calibrar",
        action="store_true",
        help="Calibra la matriz al iniciar (tambien se puede con la tecla C)",
    )
    parser.add_argument("--columnas", type=int, default=GRID_COLS, help="Columnas de la matriz al calibrar")
    parser.add_argument("--filas", type=int, default=GRID_ROWS, help="Filas de la matriz al calibrar")
    parser.add_argument(
        "--espejo",
        action="store_true",
        help="Solo si la camara muestra la imagen en espejo: permite marcar las esquinas en sentido antihorario",
    )
    parser.add_argument(
        "--mqtt",
        metavar="BROKER",
        nargs="?",
        const="mqtts://broker.emqx.io:8883",
        help="Publica la disposicion por MQTT. Sin valor usa mqtts://broker.emqx.io:8883; "
        "tambien acepta mqtt://localhost:1883",
    )
    parser.add_argument("--usuario", default="", help="Usuario del broker MQTT (si lo pide)")
    parser.add_argument(
        "--clave",
        default="",
        help="Clave del broker MQTT. Si se omite con --usuario, se toma de la variable PLANTA_MQTT_CLAVE "
        "o se pide sin mostrarla (recomendado: asi no queda en el historial)",
    )
    parser.add_argument("--prefijo", default="droscarl/planta", help="Raiz de los topicos (igual que en cubos y gemelo)")
    return parser.parse_args()


def create_detectors(families: list[str]) -> tuple[dict[str, Detector], object | None]:
    """Crea un detector por familia; el binding solo activa una por instancia."""
    thread_count = max(1, min(4, os.cpu_count() or 1))
    pupil_detectors: dict[str, Detector] = {}

    for family in families:
        if family not in PUPIL_FAMILIES:
            continue
        pupil_detectors[family] = Detector(
            families=family,
            nthreads=thread_count,
            quad_decimate=1.0,
            quad_sigma=0.0,
            refine_edges=1,
            decode_sharpening=0.25,
            debug=0,
        )

    opencv_detector = None
    if OPENCV_FAMILY in families:
        dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_APRILTAG_36h10)
        parameters = cv2.aruco.DetectorParameters()
        parameters.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
        opencv_detector = cv2.aruco.ArucoDetector(dictionary, parameters)

    return pupil_detectors, opencv_detector


def detect_tags(
    gray: np.ndarray,
    pupil_detectors: dict[str, Detector],
    opencv_detector: object | None,
    min_margin: float,
    max_hamming: int,
) -> list[TagDetection]:
    detections: list[TagDetection] = []

    for family, detector in pupil_detectors.items():
        for tag in detector.detect(gray, estimate_tag_pose=False):
            if tag.hamming > max_hamming or tag.decision_margin < min_margin:
                continue
            detections.append(
                TagDetection(
                    family=family,
                    tag_id=int(tag.tag_id),
                    corners=np.asarray(tag.corners, dtype=np.float32),
                    center=np.asarray(tag.center, dtype=np.float32),
                    hamming=int(tag.hamming),
                    margin=float(tag.decision_margin),
                )
            )

    if opencv_detector is not None:
        corners, ids, _rejected = opencv_detector.detectMarkers(gray)
        if ids is not None:
            for marker_corners, marker_id in zip(corners, ids.flatten()):
                points = np.asarray(marker_corners, dtype=np.float32).reshape(4, 2)
                detections.append(
                    TagDetection(
                        family=OPENCV_FAMILY,
                        tag_id=int(marker_id),
                        corners=points,
                        center=np.mean(points, axis=0),
                        hamming=0,
                        margin=100.0,
                    )
                )

    return remove_cross_family_duplicates(detections)


def remove_cross_family_duplicates(detections: list[TagDetection]) -> list[TagDetection]:
    """Elimina lecturas de familias distintas que usan practicamente el mismo cuadro."""
    ordered = sorted(detections, key=lambda d: (d.hamming, -d.margin))
    accepted: list[TagDetection] = []

    for candidate in ordered:
        duplicate = False
        for previous in accepted:
            if candidate.family == previous.family:
                continue
            reference_size = max(candidate.size_px, previous.size_px, 1.0)
            center_distance = float(np.linalg.norm(candidate.center - previous.center))
            area_ratio = max(candidate.area_px, previous.area_px) / max(
                min(candidate.area_px, previous.area_px), 1.0
            )
            if center_distance < 0.12 * reference_size and area_ratio < 1.35:
                duplicate = True
                break
        if not duplicate:
            accepted.append(candidate)

    return accepted


def draw_label(
    frame: np.ndarray, text: str, origin: tuple[int, int], color: tuple[int, int, int]
) -> None:
    font = cv2.FONT_HERSHEY_SIMPLEX
    scale = 0.58
    thickness = 2
    (text_width, text_height), baseline = cv2.getTextSize(
        text, font, scale, thickness
    )
    x = max(4, min(origin[0], frame.shape[1] - text_width - 8))
    y = max(text_height + 8, min(origin[1], frame.shape[0] - baseline - 5))
    cv2.rectangle(
        frame,
        (x - 4, y - text_height - 5),
        (x + text_width + 4, y + baseline + 4),
        (20, 20, 20),
        cv2.FILLED,
    )
    cv2.putText(frame, text, (x, y), font, scale, color, thickness, cv2.LINE_AA)


def draw_detections(
    frame: np.ndarray,
    detections: list[TagDetection],
    calibration: MatrixCalibration | None = None,
) -> None:
    for tag in detections:
        color = COLORS[ALL_FAMILIES.index(tag.family) % len(COLORS)]
        corners = np.round(tag.corners).astype(np.int32)
        center = tuple(np.round(tag.center).astype(int))
        cv2.polylines(frame, [corners], True, color, 3, cv2.LINE_AA)
        cv2.circle(frame, center, 5, color, cv2.FILLED, cv2.LINE_AA)

        # El primer lado se marca para ayudar a visualizar la orientacion.
        cv2.line(frame, tuple(corners[0]), tuple(corners[1]), (0, 0, 255), 4, cv2.LINE_AA)
        top_left = corners[np.argmin(corners[:, 1])]
        process = PROCESS_BY_ID.get(tag.tag_id, "Sin asignar")
        label = f"{tag.family} | ID {tag.tag_id} | {process} | {tag.size_px:.0f} px"
        if calibration is not None:
            cell = calibration.cell_of(tag.center)
            if cell is None:
                label += " | fuera de la matriz"
            else:
                label += f" | fila {cell[0] + 1} col {cell[1] + 1} | giro {calibration.rotation_of(tag.corners)}"
        draw_label(frame, label, (int(top_left[0]), int(top_left[1]) - 8), color)


def draw_status(
    frame: np.ndarray,
    detections: list[TagDetection],
    fps: float,
    family_count: int,
    calibration: MatrixCalibration | None = None,
    publisher: PublicadorTopologia | None = None,
) -> None:
    overlay = frame.copy()
    cv2.rectangle(overlay, (0, 0), (frame.shape[1], 72), (10, 10, 10), cv2.FILLED)
    cv2.addWeighted(overlay, 0.72, frame, 0.28, 0, frame)
    if calibration is None:
        matrix = "SIN CALIBRAR (pulsa C)"
    elif calibration.revision():
        matrix = f"REVISAR {calibration.cols}x{calibration.rows} (pulsa C)"
    else:
        matrix = f"calibrada {calibration.cols}x{calibration.rows}"
    link = ""
    if publisher is not None:
        link = f"  |  MQTT: {'conectado' if publisher.conectado else 'sin conexion'} ({publisher.host})"
    cv2.putText(
        frame,
        f"AprilTags: {len(detections)}  |  FPS: {fps:.1f}  |  Matriz: {matrix}{link}",
        (16, 28),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.68,
        (255, 255, 255),
        2,
        cv2.LINE_AA,
    )
    cv2.putText(
        frame,
        "Q o Esc: salir   |   R: reiniciar FPS   |   C: calibrar matriz",
        (16, 57),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.52,
        (190, 190, 190),
        1,
        cv2.LINE_AA,
    )


def open_camera(index: int, width: int, height: int) -> cv2.VideoCapture:
    backend = cv2.CAP_DSHOW if sys.platform.startswith("win") else cv2.CAP_ANY
    camera = cv2.VideoCapture(index, backend)
    if not camera.isOpened() and backend != cv2.CAP_ANY:
        camera.release()
        camera = cv2.VideoCapture(index)
    if not camera.isOpened():
        raise RuntimeError(
            f"No se pudo abrir la camara {index}. Prueba otra con --camera 1."
        )
    camera.set(cv2.CAP_PROP_FRAME_WIDTH, width)
    camera.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
    camera.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return camera


def main() -> int:
    args = parse_args()
    families = list(dict.fromkeys(args.families))
    if args.mqtt and args.usuario and not args.clave:
        # La clave se toma del entorno o se pide sin mostrarla: asi no queda en el historial de la terminal.
        args.clave = os.environ.get("PLANTA_MQTT_CLAVE") or getpass.getpass(
            f"Clave MQTT del usuario '{args.usuario}': "
        )
    print("Creando detectores para:", ", ".join(families))
    pupil_detectors, opencv_detector = create_detectors(families)

    try:
        camera = open_camera(args.camera, args.width, args.height)
    except RuntimeError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1

    print("Camara iniciada. Haz clic sobre la ventana del video (solo asi recibe las teclas): C calibra, Q o Esc sale.")
    window_name = "Detector universal de AprilTags"
    cv2.namedWindow(window_name, cv2.WINDOW_NORMAL)

    publisher = None
    if args.mqtt:
        publisher = PublicadorTopologia(args.mqtt, args.usuario, args.clave, args.prefijo)
        print(f"Publicando la disposicion en {args.mqtt} -> {publisher.topico}")

    calibration = MatrixCalibration.load()
    if calibration is not None and calibration.revision():
        print("AVISO: " + calibration.revision() + " Pulsa C en la ventana para recalibrar.")
    if args.calibrar or calibration is None:
        # Sin calibracion tambien se puede detectar: Esc en la calibracion la omite.
        calibration = calibrate(camera, window_name, args.columnas, args.filas, mirrored=args.espejo) or calibration

    fps = 0.0
    last_time = time.perf_counter()
    try:
        while True:
            ok, frame = camera.read()
            if not ok:
                print("ERROR: la camara dejo de entregar imagenes.", file=sys.stderr)
                return 1

            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            detections = detect_tags(
                gray,
                pupil_detectors,
                opencv_detector,
                args.min_margin,
                args.max_hamming,
            )
            if calibration is not None:
                calibration.draw(frame)
            draw_detections(frame, detections, calibration)

            now = time.perf_counter()
            instant_fps = 1.0 / max(now - last_time, 1e-6)
            fps = instant_fps if fps == 0.0 else 0.90 * fps + 0.10 * instant_fps
            last_time = now
            if publisher is not None and publisher.actualizar(detections, calibration):
                print("Disposicion publicada:", publisher.publicada)
            draw_status(frame, detections, fps, len(families), calibration, publisher)

            cv2.imshow(window_name, frame)
            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), ord("Q"), 27):
                break
            if key in (ord("r"), ord("R")):
                fps = 0.0
                last_time = time.perf_counter()
            if key in (ord("c"), ord("C")):
                calibration = calibrate(camera, window_name, args.columnas, args.filas, mirrored=args.espejo) or calibration
                fps = 0.0
                last_time = time.perf_counter()
            if cv2.getWindowProperty(window_name, cv2.WND_PROP_VISIBLE) < 1:
                break
    finally:
        if publisher is not None:
            publisher.cerrar()
        camera.release()
        cv2.destroyAllWindows()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
