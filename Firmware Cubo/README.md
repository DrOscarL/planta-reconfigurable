# Firmware de los cubos-estación

Cada cubo es una unidad ciberfísica: **ejecuta el proceso de su estación** con sus propios
parámetros y su propio reloj, intercambia productos virtuales con los cubos vecinos y decide su
estado, que muestra en su LED. La cámara define quiénes son sus vecinos; el gemelo digital observa
la planta y la compara con el modelo.

El mismo programa contiene los ocho procesos (ESP32-C3 SuperMini + LED WS2811). Cada cubo se
identifica por un ID de 0 a 7, que debe coincidir con el ID del AprilTag de su tapa, y ese ID
decide qué proceso ejecuta.

| Archivo (pestaña del IDE) | Contenido |
|---|---|
| `cubo_estacion.ino` | Programa principal: conexión, mensajes, LED y Monitor Serie |
| `config.h` | Red WiFi, broker y LED (**editar antes de grabar**) |
| `catalogo.h` | Las ocho estaciones: tipo, color, parámetros y salidas |
| `cubo.h` | Identidad, parámetros en memoria no volátil y publicación |
| `topologia.h` | Grafo calculado en el cubo a partir de la disposición de la cámara |
| `procesos.h` | El proceso de cada estación (una sección por estación) |
| `planta.h` | Oferta y respuesta de productos con los vecinos, y estado local |

| ID | Estación | ID | Estación |
|---|---|---|---|
| 0 | Alimentación | 4 | Mecanizado B |
| 1 | Transporte | 5 | Inspección |
| 2 | Almacén intermedio | 6 | Empaquetado |
| 3 | Mecanizado A | 7 | Salida |

## Preparación (Arduino IDE)

1. Instalar el soporte de placas **esp32** de Espressif (Gestor de placas).
2. Instalar las bibliotecas **PubSubClient** y **ArduinoJson** (versión 7). El LED lo maneja
   `cubo_estacion/led.h`; no hace falta Adafruit NeoPixel.
3. Placa: `ESP32C3 Dev Module`. Activar `USB CDC On Boot: Enabled` para ver el Monitor Serie.
4. Copiar `cubo_estacion/secretos.ejemplo.h` como `cubo_estacion/secretos.h` y completarlo con la red
   WiFi (con salida a internet) y el broker. `secretos.h` no se sube a GitHub; `config.h` solo trae los
   valores por defecto. Sin `secretos.h`, los cubos usan el broker público `broker.emqx.io` con TLS y el
   prefijo `droscarl/planta`, los mismos del gemelo web y del detector. Para el curso se recomienda
   HiveMQ Cloud (puerto 8883, TLS, usuario y clave): ver `Integracion/HIVEMQ.md`. Para el modo local
   sin internet: `MQTT_HOST` = IP del notebook, `MQTT_PORT` = 1883, `MQTT_TLS` = 0.

## Grabar los ocho cubos

Se graba el mismo programa en todos. Después, en el Monitor Serie (115200 baudios) de cada cubo:

```
id 3
```

El cubo guarda su ID, se reinicia y queda listo. El ID se conserva aunque se vuelva a grabar.
Otros comandos: `info` (estado, red y parámetros) y `reset` (parámetros por defecto).

También se puede fijar el ID en `config.h` con `CUBO_ID_FIJO` antes de grabar cada cubo.

## Comportamiento

- Al encender: LED blanco parpadeando mientras conecta a WiFi y MQTT.
- Con la topología y la orden de marcha (`planta/control`), el cubo procesa sus productos y los
  ofrece a su sucesor, que los acepta solo si tiene espacio. Si nadie los recibe, el producto queda
  bloqueado y tras 1,5 s el cubo pasa a `WARN`.
- LED según el estado que **calcula el propio cubo**: `RUN` pulsando en el color de su tipo, `WAIT`
  amarillo tenue, `WARN` amarillo parpadeando, `CONFIG` ámbar rápido (no está en un camino de
  Alimentación a Salida), `STOP` color del tipo muy tenue (planta en pausa).
- **Modo gemelo**: además acepta cambios de parámetros desde el gemelo, los guarda en memoria no
  volátil y los confirma; y responde a **Localizar** con destellos blancos durante 3 s. En modo
  sombra ignora ambos.
- Si el cubo se apaga, el broker publica `offline` en su nombre (testamento MQTT) en unos 20 s.

Comando `info` en el Monitor Serie: muestra tipo, modo, marcha, estado, productos dentro, capacidad
y cantidad de sucesores (útil para comprobar que la topología llegó).

Comando `wifi` en el Monitor Serie: si el cubo está conectado, muestra canal, señal y estado de MQTT; si no,
escanea las redes, indica si la red configurada es visible y reintenta conectar. Cada desconexión del WiFi se
informa con su código y nombre (por ejemplo `201 (NO_AP_FOUND)`). Si el cubo no consigue conectar, se puede
bajar la potencia del WiFi con `#define CUBO_WIFI_TX_POWER WIFI_POWER_8_5dBm` en `secretos.h`. La tabla de
códigos está en `GUIA_ESTUDIANTES.md`.

Los tópicos y formatos están en `Integracion/CONTRATO_MQTT.md`.

## Conexión del LED

![Conexión eléctrica de un cubo-estación](conexion_cubo.svg)

La guía paso a paso para estudiantes está en [`GUIA_ESTUDIANTES.md`](../GUIA_ESTUDIANTES.md).

- Datos del LED (pin `DI` del WS2811 Breakout) al GPIO definido en `LED_PIN` (por defecto GPIO 4, el
  pin rotulado **4**, justo debajo de `3.3`), con una resistencia de 300 a 470 Ω en serie si se quiere.
- Tierra común entre el ESP32-C3 y la alimentación del LED.
- Si los colores salen cambiados (por ejemplo rojo en lugar de verde), cambiar `LED_ORDEN` a
  `"GRB"` o `"BRG"`, o sin volver a grabar: `ledorden GRB` en el Monitor Serie.
- **Velocidad del LED.** `LED_KHZ` admite 800 (rápido) o 400 (WS2811 lento) y ahora es real: la
  biblioteca Adafruit NeoPixel con el núcleo ESP32 3.x ignora `NEO_KHZ400` y siempre transmite a
  800 kHz, por eso el programa usa su propio controlador (`led.h`, con el periférico RMT).
- **Pruebas sin volver a grabar** (Monitor Serie, 115200): `led` repite la prueba rojo-verde-azul-blanco;
  `ledpin N` cambia el GPIO del LED (0, 1, 3, 4, 5, 6, 7, 10, 20 o 21); `ledkhz 400|800` cambia la
  velocidad; `ledorden GRB` cambia el orden de los colores. Los valores se guardan en la memoria del cubo. Al encender, el cubo ejecuta esta prueba
  de colores salvo que `LED_PRUEBA_ARRANQUE` sea 0.
- `prueba_led/prueba_led.ino` recorre todos los pines y velocidades para encontrar los que funcionan.

## Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| Parpadeo rojo al encender | el cubo no tiene ID: escribir `id N` en el Monitor Serie |
| Parpadeo blanco permanente | no conecta a la red o al broker: revisar la red WiFi, que tenga internet, y `MQTT_HOST`/`MQTT_PORT`/`MQTT_TLS` en `config.h` |
| El gemelo muestra el cubo desconectado | ID distinto al del tag, o broker o `PREFIJO` distintos a los del gemelo |
| Los cambios de parámetros no se aplican | el sistema está en modo sombra |
| LED ámbar rápido (`CONFIG`) | no llegó la topología, o el cubo está mal orientado y queda fuera del flujo |
| Todo en `STOP` | la planta está en pausa: pulsar Iniciar en el gemelo |
