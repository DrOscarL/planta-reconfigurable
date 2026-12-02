# Firmware de los cubos-estación

Un solo programa para los ocho cubos (ESP32-C3 SuperMini + LED WS2811). Cada cubo se identifica
por un ID de 0 a 7, que debe coincidir con el ID del AprilTag pegado en su tapa.

| ID | Estación | ID | Estación |
|---|---|---|---|
| 0 | Alimentación | 4 | Mecanizado B |
| 1 | Transporte | 5 | Inspección |
| 2 | Almacén intermedio | 6 | Empaquetado |
| 3 | Mecanizado A | 7 | Salida |

## Preparación (Arduino IDE)

1. Instalar el soporte de placas **esp32** de Espressif (Gestor de placas).
2. Instalar las bibliotecas **PubSubClient**, **ArduinoJson** (versión 7) y **Adafruit NeoPixel**.
3. Placa: `ESP32C3 Dev Module`. Activar `USB CDC On Boot: Enabled` para ver el Monitor Serie.
4. Editar `cubo_estacion/config.h`: red WiFi, IP del notebook con Mosquitto y pin del LED.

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
- **Modo sombra**: color fijo del tipo de estación. Publica su presencia y sus parámetros; ignora
  los cambios que lleguen desde el gemelo.
- **Modo gemelo**: el LED muestra el estado de su estación en el gemelo (`RUN` pulsando en su color,
  `WAIT` amarillo tenue, `WARN` amarillo parpadeando, `CONFIG` ámbar rápido, `STOP` blanco muy tenue).
  Acepta cambios de parámetros, los guarda en memoria no volátil y los confirma publicándolos.
- **Localizar**: destellos blancos durante 3 s.
- Si el cubo se apaga, el broker publica `offline` en su nombre (testamento MQTT) en unos 7 s.

Los tópicos y formatos están en `Integracion/CONTRATO_MQTT.md`.

## Conexión del LED

- Datos del WS2811 al GPIO definido en `LED_PIN` (por defecto GPIO 4), con una resistencia de
  300 a 470 Ω en serie si es posible.
- Tierra común entre el ESP32-C3 y la alimentación del LED.
- Si los colores salen cambiados (por ejemplo rojo en lugar de verde), cambiar `LED_ORDEN` a
  `NEO_BRG` o `NEO_GRB`. Si el LED no responde, probar `LED_VELOCIDAD` = `NEO_KHZ400`.

## Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| Parpadeo rojo al encender | el cubo no tiene ID: escribir `id N` en el Monitor Serie |
| Parpadeo blanco permanente | no conecta a la red o al broker: revisar `config.h` y que Mosquitto escuche en el puerto 1883 |
| El gemelo muestra el cubo desconectado | ID distinto al del tag o broker diferente |
| Los cambios de parámetros no se aplican | el sistema está en modo sombra |
