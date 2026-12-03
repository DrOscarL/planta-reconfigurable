"""Autoprueba de la calibracion de la matriz con un tablero sintetico (sin camara).

Dibuja un tablero con tags en celdas y giros conocidos, lo ve "en perspectiva" como lo
veria una camara inclinada, lo pasa por el detector real y comprueba que la calibracion
devuelve la celda y el giro correctos.

Ejecutar:  py -3.10 test_calibracion.py
"""

from __future__ import annotations

import tempfile
from pathlib import Path

import cv2
import numpy as np

from calibracion_matriz import GRID_COLS, GRID_ROWS, MatrixCalibration
from detector_apriltags import create_detectors, detect_tags

CELL = 100  # pixeles por celda en el tablero "visto desde arriba"
TAG = 70
WORLD = (GRID_COLS * CELL, GRID_ROWS * CELL)
# Esquinas del tablero en la imagen de la camara: arriba-izq, arriba-der, abajo-der, abajo-izq.
CAMERA_CORNERS = np.float32([[210, 110], [1010, 150], [1080, 640], [150, 590]])

# id -> (fila, columna, cuartos de giro del tag en sentido antihorario)
PLACEMENTS = {0: (2, 1, 0), 1: (0, 5, 1), 3: (4, 3, 2), 5: (1, 2, 3), 6: (3, 6, 0)}


def camera_image(dictionary_id: int) -> np.ndarray:
    dictionary = cv2.aruco.getPredefinedDictionary(dictionary_id)
    world = np.full((WORLD[1], WORLD[0]), 255, np.uint8)
    for tag_id, (row, col, quarter_turns) in PLACEMENTS.items():
        marker = np.rot90(cv2.aruco.generateImageMarker(dictionary, tag_id, TAG), quarter_turns)
        y, x = row * CELL + (CELL - TAG) // 2, col * CELL + (CELL - TAG) // 2
        world[y : y + TAG, x : x + TAG] = marker
    source = np.float32([[0, 0], [WORLD[0], 0], [WORLD[0], WORLD[1]], [0, WORLD[1]]])
    matrix = cv2.getPerspectiveTransform(source, CAMERA_CORNERS)
    return cv2.warpPerspective(world, matrix, (1280, 720), borderValue=90)


def check_family(family: str, dictionary_id: int, calibration: MatrixCalibration) -> int:
    pupil, opencv_detector = create_detectors([family])
    detections = detect_tags(camera_image(dictionary_id), pupil, opencv_detector, 25.0, 1)
    found = {d.tag_id: d for d in detections}
    assert set(found) == set(PLACEMENTS), f"{family}: se esperaban {sorted(PLACEMENTS)} y se detectaron {sorted(found)}"

    base = calibration.rotation_of(found[0].corners)  # el tag 0 va sin girar
    for tag_id, (row, col, quarter_turns) in PLACEMENTS.items():
        cell = calibration.cell_of(found[tag_id].center)
        assert cell == (row, col), f"{family} id {tag_id}: celda {cell}, se esperaba {(row, col)}"
        rotation = calibration.rotation_of(found[tag_id].corners)
        expected = (base + 90 * quarter_turns) % 360
        assert rotation == expected, f"{family} id {tag_id}: giro {rotation}, se esperaba {expected}"
    return base


def main() -> None:
    calibration = MatrixCalibration(CAMERA_CORNERS)

    # La cuadricula cae sobre las esquinas y los centros de celda.
    assert calibration.cell_of(CAMERA_CORNERS[0] + [3, 3]) == (0, 0)
    assert calibration.cell_of(CAMERA_CORNERS[2] - [3, 3]) == (GRID_ROWS - 1, GRID_COLS - 1)
    assert calibration.cell_of(CAMERA_CORNERS[0] - [30, 30]) is None
    assert calibration.cell_of((5, 5)) is None

    bases = {
        "tag36h11": check_family("tag36h11", cv2.aruco.DICT_APRILTAG_36h11, calibration),
        "tag36h10": check_family("tag36h10", cv2.aruco.DICT_APRILTAG_36h10, calibration),
    }
    print("Giro de un tag derecho (debe ser 0 en todas las familias):", bases)
    assert set(bases.values()) == {0}, f"un tag derecho no da 0 grados: {bases}"

    # Guardar y cargar devuelve lo mismo.
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "calibracion.json"
        MatrixCalibration(CAMERA_CORNERS, rotation_offset=90).save(path)
        loaded = MatrixCalibration.load(path)
        assert loaded is not None and loaded.rotation_offset == 90
        assert np.allclose(loaded.corners, CAMERA_CORNERS, atol=0.1)
        assert MatrixCalibration.load(Path(folder) / "no-existe.json") is None
        (Path(folder) / "roto.json").write_text("{ no es json", encoding="utf-8")
        assert MatrixCalibration.load(Path(folder) / "roto.json") is None

    # Orden de las esquinas: el sentido horario es obligatorio, el antihorario solo con camara en espejo.
    assert calibration.revision() is None and 0.8 < calibration.cell_ratio() < 1.6, calibration.cell_ratio()
    tl, tr, br, bl = CAMERA_CORNERS
    try:
        MatrixCalibration([tl, bl, br, tr])
        raise AssertionError("se acepto un orden antihorario sin --espejo")
    except ValueError as error:
        assert "ANTIHORARIO" in str(error), error
    espejo = MatrixCalibration([tl, bl, br, tr], mirrored=True)
    assert espejo.mirrored
    with tempfile.TemporaryDirectory() as folder:
        espejo.save(Path(folder) / "e.json")
        assert MatrixCalibration.load(Path(folder) / "e.json").mirrored

    # Caso real de una calibracion mal hecha: esquinas antihorarias de un tablero horizontal. En el orden
    # correcto las celdas se ven razonables; en el orden equivocado quedan alargadas y se avisa.
    real = [(280, 159), (269, 511), (1005, 500), (1019, 174)]
    mal = MatrixCalibration(real, mirrored=True)
    assert mal.revision() is not None and mal.cell_ratio() < 0.55, mal.cell_ratio()
    bien = MatrixCalibration([real[0], real[3], real[2], real[1]])
    assert bien.revision() is None, bien.cell_ratio()

    # Esquinas invalidas: cruzadas o diminutas.
    for bad in ([[0, 0], [10, 0], [0, 10], [10, 10]], [[0, 0], [5, 0], [5, 5], [0, 5]]):
        try:
            MatrixCalibration(bad)
        except ValueError:
            continue
        raise AssertionError(f"se acepto un cuadrilatero invalido: {bad}")

    print("OK: celda y giro correctos en las dos familias, guardado y validacion.")


if __name__ == "__main__":
    main()
