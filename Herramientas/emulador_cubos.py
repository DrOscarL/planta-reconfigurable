"""Emulador de los cubos-estación (y opcionalmente de la cámara) para probar sin hardware.

Cada cubo emulado hace lo mismo que el firmware (Firmware Cubo/cubo_estacion): calcula el grafo con
la topología, EJECUTA el proceso de su estación con sus parámetros y su propio reloj, intercambia
productos virtuales con sus vecinos (oferta y respuesta por MQTT) y publica su estado y sus eventos.
Cada cubo usa su propia conexión MQTT, como los cubos reales.

Uso (por defecto usa el broker en la nube mqtts://broker.emqx.io:8883 y el prefijo droscarl/planta):
    py -3.10 -m pip install paho-mqtt
    py -3.10 emulador_cubos.py                                  # los 8 cubos
    py -3.10 emulador_cubos.py --ids 1 2 3 4 5 6 7              # todos menos el cubo 0 (que es real)
    py -3.10 emulador_cubos.py --camara                         # publica además la disposición inicial
    py -3.10 emulador_cubos.py --broker mqtt://localhost:1883   # broker local sin cifrar
"""

from __future__ import annotations

import argparse
import json
import math
import random
import threading
import time

import paho.mqtt.client as mqtt

# id: (tipo, parámetros por defecto, salidas [adelante, izquierda])
TIPOS = {
    0: ("FEEDER", {"ta": 2.0}, [(1, 0)]),
    1: ("CONVEYOR", {"tt": 1.0, "cap": 3}, [(1, 0)]),
    2: ("BUFFER", {"K": 4}, [(1, 1), (1, -1)]),
    3: ("MACHINING_A", {"tp": 5.0, "cv": 0.2}, [(1, 0)]),
    4: ("MACHINING_B", {"tp": 5.0, "cv": 0.2}, [(1, 0)]),
    5: ("QUALITY", {"tq": 1.5, "p": 0.10}, [(1, 0)]),
    6: ("PACKING", {"n": 3, "tk": 2.0}, [(1, 0)]),
    7: ("OUTPUT", {}, []),
}
FRENTES = {0: (1, 0), 90: (0, 1), 180: (-1, 0), 270: (0, -1)}
MAX_PRODUCTOS = 12
ESPERA_RESPUESTA = 0.8
PAUSA_REINTENTO = 0.1
AVISO_BLOQUEO = 1.5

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


CONEXION = {"host": "broker.emqx.io", "port": 8883, "tls": True, "usuario": "", "clave": ""}
P = "droscarl/planta"  # raíz de los tópicos


def nuevo_cliente(client_id: str) -> mqtt.Client:
    try:
        cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"{P}-{client_id}")
    except AttributeError:  # paho-mqtt 1.x
        cliente = mqtt.Client(client_id=f"{P}-{client_id}")
    if CONEXION["tls"]:
        cliente.tls_set()
    if CONEXION["usuario"]:
        cliente.username_pw_set(CONEXION["usuario"], CONEXION["clave"])
    return cliente


def conectar(cliente: mqtt.Client, keepalive: int = 15) -> None:
    cliente.connect(CONEXION["host"], CONEXION["port"], keepalive=keepalive)


def calcular_grafo(estaciones: list[dict]) -> tuple[dict[int, list[int]], set[int]]:
    """Sucesores de cada estación y conjunto de estaciones activas (misma regla que el gemelo)."""
    nodos = {e["id"]: e for e in estaciones if e["id"] in TIPOS}
    por_celda = {(e["row"], e["col"]): i for i, e in nodos.items()}
    sucesores = {}
    for i, e in nodos.items():
        fr, fc = FRENTES[int(e.get("rotation", 0)) % 360]
        ir, ic = -fc, fr
        destinos = []
        for a, b in TIPOS[i][2]:
            j = por_celda.get((e["row"] + a * fr + b * ir, e["col"] + a * fc + b * ic))
            if j is not None and j != 0:
                destinos.append(j)
        sucesores[i] = destinos

    def alcanza(inicio, vecinos):
        visto, pila = set(), [inicio] if inicio in nodos else []
        while pila:
            n = pila.pop()
            if n not in visto:
                visto.add(n)
                pila.extend(vecinos(n))
        return visto

    predecesores = {i: [j for j in nodos if i in sucesores[j]] for i in nodos}
    activos = alcanza(0, lambda n: sucesores[n]) & alcanza(7, lambda n: predecesores[n])
    return sucesores, activos


class CuboEmulado:
    def __init__(self, cubo_id: int) -> None:
        self.id = cubo_id
        self.tipo, defecto, _ = TIPOS[cubo_id]
        self.params = dict(defecto)
        self.base = f"{P}/cubo/{cubo_id}"
        self.gemelo = False
        self.marcha = False
        self.sucesores: list[int] = []
        self.activos: set[int] = set()
        self.topologia = False
        self.productos: list[dict] = []
        self.reloj = 0.0
        self.lote = 0.0
        self.turno = 0
        self.contador = 0
        self.ultima_salida = 0.0
        self.ultimo_estado = None
        self.ultima_pub = 0.0
        self.lock = threading.Lock()

        self.cliente = nuevo_cliente(f"emulador-cubo-{cubo_id}-{random.randrange(1 << 16):04x}")
        self.cliente.will_set(f"{self.base}/presencia", "offline", qos=1, retain=True)
        self.cliente.on_connect = self._al_conectar
        self.cliente.on_message = self._al_recibir
        conectar(self.cliente)
        self.cliente.loop_start()

    # ---------- comunicación ----------

    def pub(self, topico: str, datos, retener: bool = False) -> None:
        self.cliente.publish(topico, datos if isinstance(datos, str) else json.dumps(datos), retain=retener)

    def _al_conectar(self, cliente, *_args) -> None:
        self.pub(f"{self.base}/presencia", "online", True)
        self.pub(f"{self.base}/info", {"id": self.id, "type": self.tipo, "fw": "emulador-2.0"}, True)
        self.pub(f"{self.base}/params", self.params, True)
        for sufijo in ("oferta", "respuesta", "localizar", "config/set"):
            cliente.subscribe(f"{self.base}/{sufijo}")
        for sufijo in ("topologia", "control", "control/reiniciar", "modo"):
            cliente.subscribe(f"{P}/{sufijo}")
        self.ultimo_estado = None

    def _al_recibir(self, _cliente, _datos, mensaje) -> None:
        texto = mensaje.payload.decode()
        t = mensaje.topic
        with self.lock:
            if t == f"{self.base}/oferta":
                self._recibir_oferta(json.loads(texto))
            elif t == f"{self.base}/respuesta":
                self._recibir_respuesta(json.loads(texto))
            elif t == f"{P}/topologia":
                datos = json.loads(texto)
                sucesores, self.activos = calcular_grafo(datos.get("estaciones", []))
                self.sucesores = sucesores.get(self.id, [])
                self.topologia = True
            elif t == f"{P}/control":
                self.marcha = texto == "marcha"
            elif t == f"{P}/control/reiniciar":
                self.productos.clear()
                self.lote = self.reloj = 0.0
            elif t == f"{P}/modo":
                self.gemelo = texto == "gemelo"
            elif t == f"{self.base}/localizar" and self.gemelo:
                print(f"[cubo {self.id} {self.tipo}] LOCALIZAR: destellos blancos")
            elif t == f"{self.base}/config/set" and self.gemelo:
                cambio = json.loads(texto)
                self.params.update({k: float(v) for k, v in cambio.items() if k in self.params})
                self.pub(f"{self.base}/params", self.params, True)
                print(f"[cubo {self.id} {self.tipo}] parámetros guardados y confirmados: {self.params}")

    def _sellar(self, datos: dict, con_secuencia: bool = True) -> dict:
        """Igual que el firmware 2.3.0: marca de tiempo de origen (ms UTC) y, en los eventos, número de secuencia."""
        datos = {**datos, "ts": int(time.time() * 1000)}
        if con_secuencia:
            self.secuencia = getattr(self, "secuencia", 0) + 1
            datos["seq"] = self.secuencia
        return datos

    def _evento(self, t: str, p: dict, edad: float | None = None) -> None:
        datos = {"t": t, "pid": p["pid"], "etapa": p["etapa"]}
        if edad is not None:
            datos["edad"] = round(edad * 1000)
        self.pub(f"{self.base}/evento", self._sellar(datos))

    # ---------- proceso de la estación ----------

    @property
    def valido(self) -> bool:
        return self.topologia and 0 in self.activos and 7 in self.activos and self.id in self.activos

    def capacidad(self) -> int:
        clave = {"CONVEYOR": "cap", "BUFFER": "K", "PACKING": "n"}.get(self.tipo)
        if self.tipo == "OUTPUT":
            return MAX_PRODUCTOS
        return max(1, min(MAX_PRODUCTOS, round(self.params[clave]))) if clave else 1

    def duracion(self) -> float:
        if self.tipo == "CONVEYOR":
            return self.params["tt"]
        if self.tipo.startswith("MACHINING"):
            tp, cv = self.params["tp"], self.params["cv"]
            return random.gammavariate(1 / cv**2, tp * cv**2) if cv > 0 else tp
        if self.tipo == "QUALITY":
            return self.params["tq"]
        return 0.0

    def procesar(self, dt: float) -> None:
        if self.tipo == "FEEDER":
            self.reloj += dt
            if self.reloj >= self.params["ta"] and not self.productos:
                self.contador += 1
                p = self._nuevo(f"{random.randrange(0xFFF):X}-{self.contador}", "crudo", 0.0)
                p["listo"] = True
                self.productos.append(p)
                self.reloj = 0.0
                self._evento("entra", p)
        elif self.tipo == "PACKING":
            if self.lote > 0:
                self.lote -= dt
                if self.lote <= 0:
                    for p in self.productos:
                        p["listo"], p["etapa"] = True, "empacado"
            elif len(self.productos) >= self.capacidad() and not any(p["listo"] for p in self.productos):
                self.lote = self.params["tk"]
        elif self.tipo != "OUTPUT":
            for p in list(self.productos):
                if p["listo"]:
                    continue
                p["restante"] -= dt
                if p["restante"] > 0:
                    continue
                if self.tipo == "QUALITY":
                    if random.random() < self.params["p"]:
                        self._evento("rechazo", p, p["edad"] + time.monotonic() - p["entrada"])
                        self.productos.remove(p)
                        continue
                    p["etapa"] = "aprobado"
                if self.tipo.startswith("MACHINING"):
                    p["etapa"] = "mecanizado"
                p["listo"] = True

    def _nuevo(self, pid: str, etapa: str, edad: float) -> dict:
        return {"pid": pid, "etapa": etapa, "edad": edad, "entrada": time.monotonic(), "restante": self.duracion(),
                "listo": False, "ofertado": False, "t_oferta": 0.0, "reintento": 0.0, "bloqueado": None}

    # ---------- intercambio con los vecinos ----------

    def _recibir_oferta(self, d: dict) -> None:
        ok = self._aceptar(d)
        self.pub(f"{P}/cubo/{d['de']}/respuesta", {"de": self.id, "pid": d["pid"], "ok": ok})

    def _aceptar(self, d: dict) -> bool:
        if any(p["pid"] == d["pid"] for p in self.productos):
            return True
        if not self.marcha or not self.valido or len(self.productos) >= self.capacidad() or self.lote > 0:
            return False
        p = self._nuevo(d["pid"], d.get("etapa", "crudo"), d.get("edad", 0) / 1000)
        self.productos.append(p)
        self._evento("entra", p)
        if self.tipo == "OUTPUT":
            self._evento("completa", p, p["edad"])
            self.ultima_salida = time.monotonic()
            self.productos.remove(p)
        return True

    def _recibir_respuesta(self, d: dict) -> None:
        p = next((x for x in self.productos if x["pid"] == d["pid"] and x["ofertado"]), None)
        if p is None:
            return
        if d.get("ok"):
            self.productos.remove(p)
        else:
            p["ofertado"] = False
            p["reintento"] = time.monotonic() + PAUSA_REINTENTO
            p["bloqueado"] = p["bloqueado"] or time.monotonic()
            self.turno += 1

    def ofrecer(self) -> None:
        if not self.sucesores:
            return
        ahora = time.monotonic()
        fifo = self.tipo in ("CONVEYOR", "BUFFER", "FEEDER")
        for p in self.productos:
            if p["ofertado"] and ahora - p["t_oferta"] > ESPERA_RESPUESTA:
                p["ofertado"] = False
                p["bloqueado"] = p["bloqueado"] or ahora
                self.turno += 1
            if not p["listo"] or p["ofertado"] or ahora < p["reintento"]:
                if fifo:
                    break
                continue
            candidatos = [j for j in self.sucesores if j in self.activos]
            if not candidatos:
                return
            destino = candidatos[self.turno % len(candidatos)]
            edad = p["edad"] + ahora - p["entrada"]
            self.pub(f"{P}/cubo/{destino}/oferta", {"de": self.id, "pid": p["pid"], "etapa": p["etapa"], "edad": round(edad * 1000)})
            p["ofertado"], p["t_oferta"] = True, ahora
            if fifo:
                break

    def estado(self) -> str:
        if not self.valido:
            return "CONFIG"
        if not self.marcha:
            return "STOP"
        ahora = time.monotonic()
        if any(p["bloqueado"] and ahora - p["bloqueado"] > AVISO_BLOQUEO for p in self.productos):
            return "WARN"
        if self.tipo == "FEEDER":
            return "RUN"
        if self.tipo == "OUTPUT":
            return "RUN" if ahora - self.ultima_salida < 0.8 else "WAIT"
        if self.tipo == "PACKING":
            return "RUN" if self.lote > 0 else "WAIT"
        return "RUN" if self.productos else "WAIT"

    def ciclo(self, dt: float) -> None:
        with self.lock:
            if self.marcha and self.valido and self.cliente.is_connected():
                self.procesar(dt)
                self.ofrecer()
            presente = len(self.productos) > 0
            if presente != getattr(self, "sensor_presente", False):
                self.sensor_presente = presente
                self.pub(f"{self.base}/evento", self._sellar({"t": "sensor", "v": 1 if presente else 0, "ocup": len(self.productos)}))
            e = self.estado()
            ahora = time.monotonic()
            if e != self.ultimo_estado or ahora - self.ultima_pub > 3:
                self.ultimo_estado, self.ultima_pub = e, ahora
                self.pub(f"{self.base}/estado", self._sellar({"e": e, "ocup": len(self.productos), "cap": self.capacidad(), "activo": self.id in self.activos}, False), True)

    def cerrar(self) -> None:
        self.pub(f"{self.base}/presencia", "offline", True)
        time.sleep(0.1)
        self.cliente.loop_stop()
        self.cliente.disconnect()


def main() -> int:
    global P
    parser = argparse.ArgumentParser(description="Emula los cubos-estación por MQTT")
    parser.add_argument("--broker", default="mqtts://broker.emqx.io:8883", help="mqtts://host:puerto (cifrado) o mqtt://host:puerto")
    parser.add_argument("--usuario", default="")
    parser.add_argument("--clave", default="")
    parser.add_argument("--prefijo", default=P, help="Raíz de los tópicos (igual que en cubos y gemelo)")
    parser.add_argument("--ids", type=int, nargs="+", default=list(TIPOS), choices=list(TIPOS))
    parser.add_argument("--camara", action="store_true", help="Publica la disposicion inicial completa (8 estaciones) como si fuera la camara")
    args = parser.parse_args()

    P = args.prefijo
    tls = args.broker.startswith("mqtts://")
    host, _, puerto = args.broker.split("://", 1)[-1].partition(":")
    CONEXION.update(host=host, port=int(puerto) if puerto else (8883 if tls else 1883), tls=tls, usuario=args.usuario, clave=args.clave)

    cubos = [CuboEmulado(i) for i in args.ids]
    if args.camara:
        camara = nuevo_cliente("emulador-camara")
        conectar(camara)
        camara.loop_start()
        # La disposición incluye los 8 cubos, también los reales que no se emulan (por ejemplo, un cubo
        # real con el resto emulado): la cámara ve la matriz completa, no solo los cubos emulados.
        estaciones = DISPOSICION_INICIAL
        camara.publish(f"{P}/topologia", json.dumps({"fuente": "camara", "t": time.time(), "estaciones": estaciones}), qos=1, retain=True)
        print(f"Disposición publicada con {len(estaciones)} estaciones")
    print(f"{len(cubos)} cubos emulados en {args.broker} (prefijo {P}). Ctrl+C para terminar.", flush=True)
    try:
        anterior = time.monotonic()
        while True:
            time.sleep(0.02)
            ahora = time.monotonic()
            for cubo in cubos:
                cubo.ciclo(ahora - anterior)
            anterior = ahora
    except KeyboardInterrupt:
        pass
    finally:
        for cubo in cubos:
            cubo.cerrar()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
