# Guía para conectar y probar los cubos-estación

Esta guía explica cómo armar, grabar y probar cada cubo hasta verlo funcionando en el gemelo digital.

## Enlaces

| Qué | Enlace |
|---|---|
| Gemelo digital (web) | https://droscarl.github.io/planta-reconfigurable/ |
| Repositorio | https://github.com/DrOscarL/planta-reconfigurable |
| Programa de los cubos | [`Firmware Cubo/cubo_estacion/`](Firmware%20Cubo/cubo_estacion/) |
| Contrato de mensajes MQTT | [`Integracion/CONTRATO_MQTT.md`](Integracion/CONTRATO_MQTT.md) |

Para descargar todo: botón **Code → Download ZIP** en el repositorio, o
`git clone https://github.com/DrOscarL/planta-reconfigurable`.

## 1. Qué es cada cubo

Cada cubo es una estación del proceso y la ejecuta por sí mismo: procesa productos virtuales con
sus propios parámetros, se los pasa al cubo vecino y muestra su estado en el LED. El AprilTag de la
tapa le dice a la cámara qué estación es y hacia dónde mira; ese mismo número es el **ID** del cubo.

| ID | Estación | ID | Estación |
|---|---|---|---|
| 0 | Alimentación | 4 | Mecanizado B |
| 1 | Transporte | 5 | Inspección |
| 2 | Almacén intermedio | 6 | Empaquetado |
| 3 | Mecanizado A | 7 | Salida |

El **frente** del cubo es el borde inferior del tag impreso: por ahí salen los productos.

## 2. Materiales por cubo

- ESP32-C3 SuperMini
- LED WS2811 (un píxel, 5 V)
- Módulo fuente 3,3 V / 5 V
- Batería de 9 V con interruptor
- Resistencia de 330 Ω (220 a 470 Ω sirve)
- Cables y caja impresa con su AprilTag en la tapa

## 3. Conexión

![Conexión eléctrica de un cubo-estación](Firmware%20Cubo/conexion_cubo.svg)

| Desde | Hacia | Cable |
|---|---|---|
| Batería (+) | interruptor → VIN del módulo fuente | rojo |
| Batería (−) | GND del módulo fuente | negro |
| Módulo 5 V | pin **5V** del ESP32-C3 y **5V** del LED | rojo |
| Módulo GND | pin **GND** del ESP32-C3 y **GND** del LED | negro |
| ESP32-C3 **GPIO 4** | resistencia de 330 Ω → **DIN** del LED | datos |

Precauciones:

- **Tierra común**: el GND del ESP32-C3 y el del LED deben ir al mismo GND del módulo; sin eso el LED
  no responde o parpadea al azar.
- **Antes de conectar el USB para grabar, apaga el interruptor de la batería.** Así no se juntan
  las dos fuentes de 5 V.
- Revisa la etiqueta del LED: si dice 12 V, necesita alimentarse con 12 V (el dato sigue igual).
- No uses los pines GPIO 2, 8 ni 9 para el LED: intervienen en el arranque de la placa.
- Una batería de 9 V dura del orden de 3 a 5 horas con WiFi encendido. Para sesiones largas,
  alimenta el cubo por USB.

## 4. Preparar el Arduino IDE (una sola vez)

1. **Archivo → Preferencias → URLs adicionales de gestor de placas**:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
2. **Herramientas → Placa → Gestor de placas**: instalar **esp32** (Espressif Systems).
3. **Programa → Incluir biblioteca → Administrar bibliotecas**: instalar **PubSubClient**
   (Nick O'Leary), **ArduinoJson** (versión 7, Benoit Blanchon) y **Adafruit NeoPixel**.
4. Placa: **ESP32C3 Dev Module**. Activar **USB CDC On Boot: Enabled**.

## 5. Configurar y grabar

1. Abrir `Firmware Cubo/cubo_estacion/cubo_estacion.ino`. Se abren varias pestañas; cada una
   tiene una parte del programa (la lógica de cada estación está en `procesos.h`).
2. En la pestaña `config.h`, escribir la red WiFi del laboratorio (debe tener internet):
   ```cpp
   #define WIFI_SSID     "nombre-de-la-red"
   #define WIFI_PASSWORD "clave-de-la-red"
   ```
   No cambies el broker ni el `PREFIJO` salvo que el profesor lo indique: deben ser iguales en
   todos los cubos, en el detector y en el gemelo.
3. Conectar el cubo por USB-C (batería apagada) y pulsar **Subir**. Si no aparece el puerto,
   mantener presionado el botón **BOOT** de la placa al conectar el cable.
4. Abrir el **Monitor Serie** a **115200** baudios. El cubo pide su ID; escribir, por ejemplo:
   ```
   id 3
   ```
   El cubo lo guarda en su memoria y se reinicia. El ID debe ser el número del AprilTag de su tapa.
   No hace falta repetirlo aunque se vuelva a grabar el programa.

## 6. Verificar el cubo

Mira el LED en este orden:

| LED | Significa | Qué hacer |
|---|---|---|
| Rojo parpadeando | no tiene ID | escribir `id N` en el Monitor Serie |
| Blanco parpadeando | conectando a WiFi o al broker | esperar; si sigue más de 30 s, revisar red y clave |
| Ámbar parpadeo rápido | conectado, pero sin disposición válida (`CONFIG`) | normal si la cámara aún no publica, o si el cubo está mal orientado |
| Color del tipo, muy tenue | conectado y en su lugar, planta en pausa (`STOP`) | listo |
| Color del tipo, pulsando | procesando (`RUN`) | — |
| Amarillo fijo / parpadeando | esperando trabajo (`WAIT`) / producto bloqueado (`WARN`) | — |

En el Monitor Serie, el comando `info` muestra el estado completo. Ejemplo de un cubo listo:

```
Cubo 3 (MACHINING_A) · sombra · pausa · estado STOP · productos 0/1 · sucesores 1
  tp = 5.000
  cv = 0.200
```

`sucesores 1` indica que la disposición llegó y que el cubo sabe a quién entregar sus productos
(el Almacén muestra 2; la Salida, 0).

## 7. Probar con el gemelo

1. Abrir el gemelo: https://droscarl.github.io/planta-reconfigurable/ y pulsar **Conectar**.
2. En **Estaciones**, el punto verde indica que el cubo está en línea. Si el cubo no aparece, es
   porque la disposición todavía no lo incluye; aparece cuando la cámara lo detecta.
3. **Prueba de un cubo sin tener los demás.** El profesor puede emular el resto desde su
   computador, por ejemplo para probar solo el cubo 3:
   ```
   py -3.10 Herramientas/emulador_cubos.py --ids 0 1 2 4 5 6 7 --camara
   ```
   El cubo real y los emulados forman juntos la planta completa.
4. Con la dinámica **Planta de cubos (distribuida)**, pulsar **Iniciar**. El LED del cubo debe
   empezar a pulsar cuando le llegan productos y el gemelo debe mostrar los productos pasando por
   su equipo.
5. Cambiar a **Gemelo digital** y probar:
   - **Localizar**: el cubo destella en blanco 3 s.
   - Cambiar un parámetro (por ejemplo `tp` del mecanizado): el gemelo muestra "esperando
     confirmación" y, cuando el cubo lo guarda, aparece el valor confirmado en Eventos.

## 8. Registro de pruebas

Completar una fila por cubo:

| ID | Estación | LED correcto | Conecta (verde en el gemelo) | `info` muestra sucesores | Localizar | Cambio de parámetro confirmado | Observaciones |
|---|---|---|---|---|---|---|---|
| 0 | Alimentación | | | | | | |
| 1 | Transporte | | | | | | |
| 2 | Almacén intermedio | | | | | | |
| 3 | Mecanizado A | | | | | | |
| 4 | Mecanizado B | | | | | | |
| 5 | Inspección | | | | | | |
| 6 | Empaquetado | | | | | | |
| 7 | Salida | | | | | | |

## 9. Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| No compila: falta `PubSubClient.h`, `ArduinoJson.h` o `Adafruit_NeoPixel.h` | falta instalar esa biblioteca (paso 4) |
| No aparece el puerto al subir | cable solo de carga, o mantener **BOOT** al conectar |
| El LED no enciende | revisar GND común, GPIO 4 y la resistencia; probar `LED_VELOCIDAD` = `NEO_KHZ400` |
| Colores cambiados (verde en lugar de rojo) | cambiar `LED_ORDEN` a `NEO_GRB` o `NEO_BRG` en `config.h` |
| Blanco parpadeando siempre | red sin internet, clave errónea, o la red bloquea el puerto 8883 |
| El gemelo muestra el cubo desconectado | ID distinto al del tag, o `PREFIJO` distinto al del gemelo |
| Ámbar rápido con la planta armada | el cubo está mal orientado o no está alineado con su vecino |
| Los cambios de parámetros no se aplican | el gemelo está en modo sombra |
