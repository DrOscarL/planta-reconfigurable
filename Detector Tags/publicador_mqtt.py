"""Publica en MQTT la disposicion de los cubos detectada por la camara.

Tópico `{prefijo}/topologia` (retenido), con el formato de Integracion/CONTRATO_MQTT.md:
    {"fuente": "camara", "t": ..., "estaciones": [{"id": 0, "row": 2, "col": 0, "rotation": 90}, ...]}

Solo publica cuando la disposicion cambia y se mantiene igual durante `estable_s` segundos,
para no enviar lecturas intermedias mientras alguien mueve un cubo.
"""

from __future__ import annotations

import json
import time

PREFIJO = "droscarl/planta"
IDS_VALIDOS = range(8)  # 0..7: un cubo por tipo de estacion


def disposicion(detections, calibration) -> tuple:
    """Lista ordenada de (id, fila, columna, giro) de los tags 0..7 que caen dentro de la matriz.

    Si un mismo ID aparece dos veces (por ejemplo en dos familias), se queda el de mayor tamano."""
    mejores = {}
    for tag in detections:
        if tag.tag_id not in IDS_VALIDOS:
            continue
        cell = calibration.cell_of(tag.center)
        if cell is None:
            continue
        previo = mejores.get(tag.tag_id)
        if previo is None or tag.size_px > previo[0]:
            mejores[tag.tag_id] = (tag.size_px, cell[0], cell[1], calibration.rotation_of(tag.corners))
    return tuple(sorted((tag_id, row, col, rot) for tag_id, (_, row, col, rot) in mejores.items()))


def leer_broker(url: str) -> tuple[str, int, bool]:
    """"mqtts://host:8883" (cifrado), "mqtt://host:1883" o "host" (sin cifrar) -> (host, puerto, tls)."""
    tls = url.startswith("mqtts://")
    resto = url.split("://", 1)[-1]
    host, _, puerto = resto.partition(":")
    return host, int(puerto) if puerto else (8883 if tls else 1883), tls


class PublicadorTopologia:
    def __init__(self, broker: str, usuario: str = "", clave: str = "", prefijo: str = PREFIJO, estable_s: float = 0.8) -> None:
        try:
            import paho.mqtt.client as mqtt
        except ImportError as error:  # pragma: no cover - depende de la instalacion
            raise RuntimeError("Falta paho-mqtt: py -3.10 -m pip install paho-mqtt") from error

        host, port, tls = leer_broker(broker)
        client_id = f"{prefijo}-detector-{time.time_ns() % 100000}"
        try:  # paho-mqtt 2.x
            self._client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
        except AttributeError:  # paho-mqtt 1.x
            self._client = mqtt.Client(client_id=client_id)
        if tls:
            self._client.tls_set()
        if usuario:
            self._client.username_pw_set(usuario, clave)
        self._client.connect_async(host, port, keepalive=20)
        self._client.loop_start()
        self.host = host
        self.topico = f"{prefijo}/topologia"
        self.estable_s = estable_s
        self._candidata = None
        self._desde = 0.0
        self.publicada = None

    @property
    def conectado(self) -> bool:
        return self._client.is_connected()

    def actualizar(self, detections, calibration, ahora: float | None = None) -> bool:
        """Llamar en cada cuadro. Devuelve True si publico una disposicion nueva."""
        if calibration is None:
            return False
        ahora = time.time() if ahora is None else ahora
        actual = disposicion(detections, calibration)
        if actual != self._candidata:
            self._candidata = actual
            self._desde = ahora
            return False
        if actual == self.publicada or ahora - self._desde < self.estable_s or not self.conectado:
            return False
        mensaje = {
            "fuente": "camara",
            "t": round(ahora, 2),
            "estaciones": [
                {"id": tag_id, "row": row, "col": col, "rotation": rot} for tag_id, row, col, rot in actual
            ],
        }
        self._client.publish(self.topico, json.dumps(mensaje), qos=1, retain=True)
        self.publicada = actual
        return True

    def cerrar(self) -> None:
        self._client.loop_stop()
        self._client.disconnect()
