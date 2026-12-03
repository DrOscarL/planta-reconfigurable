"""Calibracion de la matriz: convierte posiciones de la imagen en celdas (fila, columna).

Se marcan con el mouse las cuatro esquinas del tablero. Con ellas se calcula una
homografia que lleva cualquier pixel de la camara a coordenadas de la matriz, y de
ahi salen la celda y el giro de cada tag. La calibracion se guarda en
calibracion.json; mientras la camara y el tablero no se muevan, no hay que repetirla.

La matriz (columnas x filas) debe ser igual a GRID de Dashboard/src/topology.js.
"""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np

GRID_COLS = 7
GRID_ROWS = 5
CALIBRATION_FILE = Path(__file__).with_name("calibracion.json")
CORNER_NAMES = ("arriba-izquierda", "arriba-derecha", "abajo-derecha", "abajo-izquierda")
MIN_AREA_PX = 2000.0
RATIO_MIN, RATIO_MAX = 0.55, 1.8  # ancho/alto razonable de una celda vista desde arriba


class MatrixCalibration:
    """Homografia imagen -> matriz. `corners` van en este orden, como se ve el tablero:
    arriba-izquierda, arriba-derecha, abajo-derecha, abajo-izquierda."""

    def __init__(
        self,
        corners,
        cols: int = GRID_COLS,
        rows: int = GRID_ROWS,
        rotation_offset: int = 0,
        mirrored: bool = False,
    ) -> None:
        points = np.asarray(corners, dtype=np.float32).reshape(4, 2)
        if abs(rotation_offset) % 90 != 0:
            raise ValueError("rotation_offset debe ser multiplo de 90")
        # Un cuadrilatero valido es convexo (los cuatro giros van al mismo lado) y no es diminuto.
        # Los giros positivos son el sentido de las agujas del reloj sobre la imagen.
        turns = [
            float((points[(i + 1) % 4] - points[i])[0] * (points[(i + 2) % 4] - points[(i + 1) % 4])[1]
                  - (points[(i + 1) % 4] - points[i])[1] * (points[(i + 2) % 4] - points[(i + 1) % 4])[0])
            for i in range(4)
        ]
        area = abs(float(cv2.contourArea(points)))
        clockwise = all(t > 0 for t in turns)
        counter = all(t < 0 for t in turns)
        if not (clockwise or counter) or area < MIN_AREA_PX:
            raise ValueError(
                "Las esquinas no forman un cuadrilatero valido. "
                "Marcalas en orden: " + ", ".join(CORNER_NAMES) + "."
            )
        if counter and not mirrored:
            raise ValueError(
                "Las esquinas quedaron en sentido ANTIHORARIO. Marcalas en el sentido de las agujas del reloj: "
                + ", ".join(CORNER_NAMES) + ". (Si tu camara espeja la imagen, usa --espejo.)"
            )
        self.mirrored = bool(mirrored)
        self.corners = points
        self.cols = int(cols)
        self.rows = int(rows)
        self.rotation_offset = int(rotation_offset)
        target = np.float32([[0, 0], [self.cols, 0], [self.cols, self.rows], [0, self.rows]])
        self.to_grid = cv2.getPerspectiveTransform(points, target)
        self.to_image = np.linalg.inv(self.to_grid)

    def cell_ratio(self) -> float:
        """Ancho / alto de una celda tal como se ve en la imagen. Con una camara cenital queda cerca de 1."""
        c = self.corners
        ancho = (np.linalg.norm(c[1] - c[0]) + np.linalg.norm(c[2] - c[3])) / 2 / self.cols
        alto = (np.linalg.norm(c[3] - c[0]) + np.linalg.norm(c[2] - c[1])) / 2 / self.rows
        return float(ancho / alto)

    def revision(self) -> str | None:
        """Aviso si la calibracion parece mal hecha (celdas muy alargadas), o None si se ve razonable."""
        ratio = self.cell_ratio()
        if RATIO_MIN <= ratio <= RATIO_MAX:
            return None
        return (
            f"Las celdas se ven alargadas (ancho/alto = {ratio:.2f}). Revisa que marcaste las esquinas en el orden "
            f"pedido y que el tablero tenga {self.cols} columnas y {self.rows} filas (--columnas / --filas)."
        )

    @staticmethod
    def _project(matrix: np.ndarray, points) -> np.ndarray:
        pts = np.asarray(points, dtype=np.float32).reshape(-1, 1, 2)
        return cv2.perspectiveTransform(pts, matrix).reshape(-1, 2)

    def grid_point(self, point) -> tuple[float, float]:
        """(columna, fila) en unidades de celda; la celda (0, 0) va de 0 a 1."""
        col, row = self._project(self.to_grid, [point])[0]
        return float(col), float(row)

    def cell_of(self, point) -> tuple[int, int] | None:
        """(fila, columna) desde 0, o None si el punto cae fuera de la matriz."""
        col, row = self.grid_point(point)
        if 0.0 <= col < self.cols and 0.0 <= row < self.rows:
            return int(row), int(col)
        return None

    def rotation_of(self, corners) -> int:
        """Orientacion del tag: 0, 90, 180 o 270, como `rotation` del dashboard.

        El frente del cubo es el borde inferior del tag impreso (el lado opuesto al que el
        detector marca en rojo). Frente hacia abajo de la matriz (fila creciente) = 0, es
        decir, un tag que se lee derecho; hacia la derecha = 90; hacia arriba = 180;
        hacia la izquierda = 270. Girar el cubo en sentido antihorario suma 90."""
        quad = np.asarray(corners, dtype=np.float32).reshape(4, 2)
        center = quad.mean(axis=0)
        front = (quad[2] + quad[3]) / 2.0
        (col0, row0), (col1, row1) = self._project(self.to_grid, [center, front])
        angle = np.degrees(np.arctan2(col1 - col0, row1 - row0))
        return int((int(np.round(angle / 90.0)) * 90 + self.rotation_offset) % 360)

    def save(self, path: Path = CALIBRATION_FILE) -> None:
        data = {
            "cols": self.cols,
            "rows": self.rows,
            "rotation_offset": self.rotation_offset,
            "mirrored": self.mirrored,
            "corners": [[round(float(x), 1), round(float(y), 1)] for x, y in self.corners],
        }
        Path(path).write_text(json.dumps(data, indent=2), encoding="utf-8")

    @classmethod
    def load(cls, path: Path = CALIBRATION_FILE) -> "MatrixCalibration | None":
        """Lee la calibracion guardada; devuelve None si no existe o no se puede usar."""
        path = Path(path)
        if not path.exists():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return cls(
                data["corners"],
                cols=data.get("cols", GRID_COLS),
                rows=data.get("rows", GRID_ROWS),
                rotation_offset=data.get("rotation_offset", 0),
                mirrored=data.get("mirrored", False),
            )
        except (ValueError, KeyError, TypeError) as error:
            print(f"AVISO: no se pudo usar {path.name} ({error}). Hay que recalibrar.")
            return None

    def draw(self, frame: np.ndarray, color: tuple[int, int, int] = (0, 200, 255)) -> None:
        """Dibuja la cuadricula sobre la imagen para comprobar que coincide con el tablero."""
        for col in range(self.cols + 1):
            edge = col in (0, self.cols)
            line = self._project(self.to_image, [(col, 0), (col, self.rows)])
            cv2.line(frame, tuple(np.round(line[0]).astype(int)), tuple(np.round(line[1]).astype(int)), color, 2 if edge else 1, cv2.LINE_AA)
        for row in range(self.rows + 1):
            edge = row in (0, self.rows)
            line = self._project(self.to_image, [(0, row), (self.cols, row)])
            cv2.line(frame, tuple(np.round(line[0]).astype(int)), tuple(np.round(line[1]).astype(int)), color, 2 if edge else 1, cv2.LINE_AA)
        # La celda (fila 1, columna 1) queda marcada para confirmar hacia donde crecen filas y columnas.
        origin = np.round(self._project(self.to_image, [(0.5, 0.5)])[0]).astype(int)
        cv2.putText(frame, "F1 C1", (int(origin[0]) - 22, int(origin[1]) + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 2, cv2.LINE_AA)


def _banner(frame: np.ndarray, lines: list[str]) -> None:
    height = 14 + 24 * len(lines)
    overlay = frame.copy()
    cv2.rectangle(overlay, (0, 0), (frame.shape[1], height), (10, 10, 10), cv2.FILLED)
    cv2.addWeighted(overlay, 0.75, frame, 0.25, 0, frame)
    for index, text in enumerate(lines):
        cv2.putText(frame, text, (16, 28 + 24 * index), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1, cv2.LINE_AA)


def calibrate(
    camera: cv2.VideoCapture,
    window_name: str,
    cols: int = GRID_COLS,
    rows: int = GRID_ROWS,
    rotation_offset: int = 0,
    mirrored: bool = False,
) -> MatrixCalibration | None:
    """Calibracion interactiva: congela la imagen y pide las cuatro esquinas del tablero.

    Devuelve la calibracion (ya guardada) o None si se cancela."""
    points: list[tuple[int, int]] = []
    state: dict[str, np.ndarray | None] = {"frozen": None}
    message = ""

    def on_mouse(event: int, x: int, y: int, _flags: int, _param: object) -> None:
        if event == cv2.EVENT_LBUTTONDOWN and state["frozen"] is not None and len(points) < 4:
            points.append((x, y))

    cv2.setMouseCallback(window_name, on_mouse)
    try:
        while True:
            if state["frozen"] is None:
                ok, frame = camera.read()
                if not ok:
                    print("ERROR: la camara dejo de entregar imagenes.")
                    return None
                live = frame.copy()
                _banner(live, [
                    "CALIBRAR MATRIZ (1/2): deja el tablero a la vista y sin tapar",
                    "ESPACIO: congelar la imagen   |   Esc: cancelar",
                ])
                shown = live
                last_frame = frame
            else:
                shown = state["frozen"].copy()
                for index, point in enumerate(points):
                    cv2.circle(shown, point, 7, (0, 255, 255), cv2.FILLED, cv2.LINE_AA)
                    cv2.putText(shown, f"{index + 1} {CORNER_NAMES[index]}", (point[0] + 10, point[1] - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 255, 255), 2, cv2.LINE_AA)
                    if index > 0:
                        cv2.line(shown, points[index - 1], point, (0, 255, 255), 1, cv2.LINE_AA)
                if len(points) == 4:
                    try:
                        preview = MatrixCalibration(points, cols, rows, rotation_offset, mirrored)
                        preview.draw(shown)
                        aviso = preview.revision()
                        lines = [
                            "Revisa que la cuadricula coincida con el tablero",
                            "Enter: guardar   |   Retroceso: quitar punto   |   R: repetir   |   Esc: cancelar",
                        ]
                        if aviso:
                            lines.insert(0, "OJO: " + aviso)
                    except ValueError as error:
                        lines = [str(error), "Retroceso: quitar punto   |   R: repetir   |   Esc: cancelar"]
                else:
                    lines = [
                        f"CALIBRAR MATRIZ (2/2): clic en la esquina {len(points) + 1} de 4: {CORNER_NAMES[len(points)]}",
                        "Esquinas del borde exterior de la matriz, en este orden. Retroceso: quitar punto   |   Esc: cancelar",
                    ]
                if message:
                    lines.append(message)
                _banner(shown, lines)

            cv2.imshow(window_name, shown)
            key = cv2.waitKey(20) & 0xFF
            if key == 27:
                return None
            if key == 32 and state["frozen"] is None:
                state["frozen"] = last_frame.copy()
                points.clear()
                message = ""
            elif key in (ord("r"), ord("R")):
                state["frozen"] = None
                points.clear()
                message = ""
            elif key == 8 and state["frozen"] is not None:
                if points:
                    points.pop()
                else:
                    state["frozen"] = None
            elif key == 13 and len(points) == 4:
                try:
                    calibration = MatrixCalibration(points, cols, rows, rotation_offset, mirrored)
                except ValueError as error:
                    message = str(error)
                    continue
                calibration.save(CALIBRATION_FILE)
                print(f"Calibracion guardada en {CALIBRATION_FILE.name}")
                if calibration.revision():
                    print("AVISO: " + calibration.revision())
                return calibration
    finally:
        cv2.setMouseCallback(window_name, lambda *_args: None)
