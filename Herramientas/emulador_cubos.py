"""Emulador de los cubos-estación (y opcionalmente de la cámara) para probar sin hardware.

Cada cubo emulado se comporta como el firmware: anuncia presencia (con testamento LWT), info y
parámetros; en modo gemelo acepta config/set, lo guarda y lo confirma, y muestra en consola el
estado que le asigna el gemelo.

Uso:
    py -3.10 -m pip install paho-mqtt
    py -3.10 emulador_cubos.py --broker localhost                 # los 8 cubos
    py -3.10 emulador_cubos.py --broker localhost --ids 0 1 2 3   # solo algunos
    py -3.10 emulador_cubos.py --broker localhost --camara        # publica además la disposición inicial
"""

from __future__ import annotations

import argparse
import json
import time

import paho.mqtt.client as mqtt

TIPOS = {
    0: ("FEEDER", {"ta": 2.0}),
    1: ("CONVEYOR", {"tt": 1.0, "cap": 3}),
    2: ("BUFFER", {"K": 4}),
    3: ("MACHINING_A", {"tp": 5.0, "cv": 0.2}),
    4: ("MACHINING_B", {"tp": 5.0, "cv": 0.2}),
    5: ("QUALITY", {"tq": 1.5, "p": 0.10}),
    6: ("PACKING", {"n": 3, "tk": 2.0}),
    7: ("OUTPUT", {}),
}

DISPOSICION_INICIAL = [
    {"id": 0, "row": 2, "col": 0, "rotation": 90},
    {"id": 1, "row": 2, "col": 1, "rotation": 90},
    {"id": 2, "row": 2, "col": 2, "rotation": 90},
    {"id": 3, "row": 1, "col": 3, "rotation": 0},
    {"id": 4, "row": 3, "col": 3, "rotation": 180},
    {"id": 5, "row": 2, "col": 3, "rotation": 90},
    {"id": 6, "row": 2, "col": 4, "rotation": 90},
    {"id": 7, "row": 2, "col": 5, "rotation": 90},
]


def nuevo_cliente(client_id: str) -> mqtt.Client:
    try:
        return mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
    except AttributeError:  # paho-mqtt 1.x
        return mqtt.Client(client_id=client_id)


class CuboEmulado:
    def __init__(self, cubo_id: int, broker: str, port: int) -> None:
        self.id = cubo_id
        self.tipo, defecto = TIPOS[cubo_id]
        self.params = dict(defecto)
        self.gemelo = False
        self.estado = "STOP"
        self.base = f"planta/cubo/{cubo_id}"
        self.cliente = nuevo_cliente(f"emulador-cubo-{cubo_id}")
        self.cliente.will_set(f"{self.base}/presencia", "offline", qos=1, retain=True)
        self.cliente.on_connect = self._al_conectar
        self.cliente.on_message = self._al_recibir
        self.cliente.connect(broker, port, keepalive=5)
        self.cliente.loop_start()

    def _al_conectar(self, cliente, *_args) -> None:
        cliente.publish(f"{self.base}/presencia", "online", qos=1, retain=True)
        cliente.publish(f"{self.base}/info", json.dumps({"id": self.id, "type": self.tipo, "fw": "emulador"}), retain=True)
        self._publicar_params()
        for sufijo in ("estado", "localizar", "config/set"):
            cliente.subscribe(f"{self.base}/{sufijo}")
        cliente.subscribe("planta/modo")

    def _publicar_params(self) -> None:
        self.cliente.publish(f"{self.base}/params", json.dumps(self.params), qos=1, retain=True)

    def _al_recibir(self, _cliente, _datos, mensaje) -> None:
        texto = mensaje.payload.decode()
        topico = mensaje.topic
        if topico == "planta/modo":
            self.gemelo = texto == "gemelo"
            print(f"[cubo {self.id} {self.tipo}] modo {texto}")
        elif topico.endswith("/estado") and self.gemelo and texto != self.estado:
            self.estado = texto
            print(f"[cubo {self.id} {self.tipo}] LED -> {texto}")
        elif topico.endswith("/localizar"):
            print(f"[cubo {self.id} {self.tipo}] LOCALIZAR: destellos blancos")
        elif topico.endswith("/config/set"):
            if not self.gemelo:
                print(f"[cubo {self.id}] config/set ignorado (modo sombra)")
                return
            cambio = json.loads(texto)
            self.params.update({k: float(v) for k, v in cambio.items() if k in self.params})
            print(f"[cubo {self.id} {self.tipo}] parámetros guardados y confirmados: {self.params}")
            self._publicar_params()

    def cerrar(self) -> None:
        self.cliente.publish(f"{self.base}/presencia", "offline", qos=1, retain=True)
        time.sleep(0.1)
        self.cliente.loop_stop()
        self.cliente.disconnect()


def main() -> int:
    parser = argparse.ArgumentParser(description="Emula los cubos-estación por MQTT")
    parser.add_argument("--broker", default="localhost")
    parser.add_argument("--port", type=int, default=1883)
    parser.add_argument("--ids", type=int, nargs="+", default=list(TIPOS), choices=list(TIPOS))
    parser.add_argument("--camara", action="store_true", help="Publica la disposicion inicial como si fuera la camara")
    args = parser.parse_args()

    cubos = [CuboEmulado(i, args.broker, args.port) for i in args.ids]
    if args.camara:
        camara = nuevo_cliente("emulador-camara")
        camara.connect(args.broker, args.port)
        camara.loop_start()
        estaciones = [e for e in DISPOSICION_INICIAL if e["id"] in args.ids]
        camara.publish("planta/topologia", json.dumps({"fuente": "camara", "t": time.time(), "estaciones": estaciones}), qos=1, retain=True)
        print(f"Disposición publicada con {len(estaciones)} estaciones")
    print(f"{len(cubos)} cubos emulados en {args.broker}:{args.port}. Ctrl+C para terminar.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for cubo in cubos:
            cubo.cerrar()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
