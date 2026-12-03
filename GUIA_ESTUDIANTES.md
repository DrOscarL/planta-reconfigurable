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
- LED en placa **WS2811 Breakout** (pines 5V, DI y GND; el lado DO no se usa)
- Módulo fuente 3,3 V / 5 V con entrada DC (conector jack) e interruptor propio
- Batería de 9 V con conector DC (plug) para el módulo fuente
- Resistencia de 330 Ω (opcional; 220 a 470 Ω sirve)
- Cables y caja impresa con su AprilTag en la tapa

## 3. Conexión

![Conexión eléctrica de un cubo-estación](Firmware%20Cubo/conexion_cubo.svg)

| Desde | Hacia | Cable |
|---|---|---|
| Batería de 9 V (conector DC) | entrada **DC-IN** del módulo fuente | plug |
| Módulo fuente **5V** | pin **5V** del ESP32-C3 y pin **5V** del LED | rojo |
| Módulo fuente **GND** | pin **GND** del ESP32-C3 y pin **GND** del LED | negro |
| ESP32-C3 pin **4** (GPIO 4) | (resistencia de 330 Ω, opcional →) pin **DI** del LED | naranja |

El **3V3** del módulo fuente no se usa.

**Cuidado con el pin de datos.** En el borde izquierdo de la SuperMini (con el USB-C arriba) los pines
van en este orden: `5V`, `GND`, `3.3`, `4`, `3`, `2`, `1`, `0`. El cable naranja va al pin rotulado
**4**, el que está *justo debajo* de `3.3`. El `3.3` es una salida de alimentación: si el dato se
conecta ahí, el LED nunca responde.

Precauciones:

- **Tierra común**: el GND del ESP32-C3 y el del LED deben ir al mismo GND del módulo; sin eso el LED
  no responde o parpadea al azar.
- **Antes de conectar el USB para grabar, apaga el interruptor del módulo fuente** (o desconecta el
  plug de la batería). Así no se juntan las dos fuentes de 5 V.
- Si tu LED es de otro tipo y su etiqueta dice 12 V, necesita alimentarse con 12 V (el dato sigue igual).
- No uses los pines GPIO 2, 8 ni 9 para el LED: intervienen en el arranque de la placa.
- Una batería de 9 V dura del orden de 3 a 5 horas con WiFi encendido. Para sesiones largas,
  alimenta el cubo por USB.

## 4. Preparar el Arduino IDE (una sola vez)

1. **Archivo → Preferencias → URLs adicionales de gestor de placas**:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
2. **Herramientas → Placa → Gestor de placas**: instalar **esp32** (Espressif Systems).
3. **Programa → Incluir biblioteca → Administrar bibliotecas**: instalar **PubSubClient**
   (Nick O'Leary) y **ArduinoJson** (versión 7, Benoit Blanchon). El LED lo maneja el propio
   programa (`led.h`), no hace falta ninguna biblioteca más.
4. Placa: **ESP32C3 Dev Module**. Activar **USB CDC On Boot: Enabled**.

## 5. Configurar y grabar

1. Abrir `Firmware Cubo/cubo_estacion/cubo_estacion.ino`. Se abren varias pestañas; cada una
   tiene una parte del programa (la lógica de cada estación está en `procesos.h`).
2. En la carpeta del programa, copiar `secretos.ejemplo.h` como `secretos.h` y completarlo con la red
   WiFi (con internet, de 2,4 GHz) y los datos del broker que indique el profesor (por ejemplo
   HiveMQ Cloud, ver [`Integracion/HIVEMQ.md`](Integracion/HIVEMQ.md)):
   ```cpp
   #define WIFI_SSID     "nombre-de-la-red"
   #define WIFI_PASSWORD "clave-de-la-red"
   #define MQTT_HOST     "xxxxxxxxxxxxxxxx.s1.eu.hivemq.cloud"
   #define MQTT_USUARIO  "usuario-de-los-cubos"
   #define MQTT_CLAVE    "clave-de-ese-usuario"
   ```
   `secretos.h` **no se sube a GitHub**: nunca escribas la red ni las claves en `config.h`. El broker
   y el `PREFIJO` deben ser iguales en todos los cubos, en el detector y en el gemelo.
   Para fijar el ID al grabar, agrega en `secretos.h` la línea `#define CUBO_ID_FIJO 3`.
3. Conectar el cubo por USB-C (batería apagada) y pulsar **Subir**. Si no aparece el puerto,
   mantener presionado el botón **BOOT** de la placa al conectar el cable.
4. Abrir el **Monitor Serie** a **115200** baudios. El cubo pide su ID; escribir, por ejemplo:
   ```
   id 3
   ```
   El cubo lo guarda en su memoria y se reinicia. El ID debe ser el número del AprilTag de su tapa.
   No hace falta repetirlo aunque se vuelva a grabar el programa.

## 6. Verificar el cubo

Al encender, el LED muestra **rojo, verde, azul y blanco, en ese orden** (casi 2 s). Eso prueba el
LED sin necesitar red ni ID. Si ves otros colores, o el rojo sale verde, el LED tiene otro orden de
colores: escribe en el Monitor Serie `ledorden GRB` (ver «Si el LED no responde»). Después, mira el LED
en este orden:

| LED | Significa | Qué hacer |
|---|---|---|
| Rojo parpadeando | no tiene ID | escribir `id N` en el Monitor Serie |
| Blanco parpadeando | conectando a WiFi o al broker | esperar; si sigue más de 30 s, revisar red y clave |
| Ámbar parpadeo rápido | conectado, pero sin disposición válida (`CONFIG`) | normal si la cámara aún no publica, o si el cubo está mal orientado |
| Color del tipo, muy tenue | conectado y en su lugar, planta en pausa (`STOP`) | listo |
| Color del tipo, pulsando | procesando (`RUN`) | — |
| Amarillo fijo / parpadeando | esperando trabajo (`WAIT`) / producto bloqueado (`WARN`) | — |

**Color de cada estación.** «Color del tipo» es el de la estación del cubo. Ninguna señal de estado es
verde: el único verde de la tabla es el de la estación 5.

| ID | Estación | Color del tipo |
|---|---|---|
| 0 | Alimentación | azul |
| 1 | Transporte | naranja |
| 2 | Almacén intermedio | celeste (cian) |
| 3 y 4 | Mecanizado A y B | violeta |
| 5 | Inspección | **verde** |
| 6 | Empaquetado | naranja rojizo |
| 7 | Salida | rosa |

**¿Ves un verde parpadeando?** Depende de qué cubo sea:

- **Cubo 5 (Inspección):** es el color de su estación. Pulsando suave = procesando (`RUN`); muy tenue
  y fijo = planta en pausa (`STOP`).
- **Cualquier otro cubo:** casi seguro es el **rojo parpadeando de «sin ID»** visto con los colores
  cambiados (el LED es GRB). Escribe `ledorden GRB`: si desde entonces ves rojo, el LED era GRB y solo
  falta ponerle ID (`id N`). Para confirmarlo, escribe `info` en el Monitor Serie.

En el Monitor Serie, el comando `info` muestra el estado completo. Ejemplo de un cubo listo:

```
Cubo 3 (MACHINING_A) · sombra · pausa · estado STOP · productos 0/1 · sucesores 1
  tp = 5.000
  cv = 0.200
```

`sucesores 1` indica que la disposición llegó y que el cubo sabe a quién entregar sus productos
(el Almacén muestra 2; la Salida, 0).

### Si el LED no responde

Sigue estos pasos en orden y detente cuando el LED funcione:

1. **Revisa el pin de datos.** El cable naranja debe ir al pin rotulado **4**, justo debajo de `3.3`
   (paso 3). Revisa también `5V` y `GND` del LED y que el GND sea común.
2. **Busca el pin y la velocidad que sí funcionan.** Graba `Firmware Cubo/prueba_led/prueba_led.ino`
   y abre el Monitor Serie (115200). Recorre los pines y las velocidades (800 y 400 kHz) y, en cada
   paso, pone rojo y luego blanco. Anota en qué línea del monitor se enciende el LED, por ejemplo
   `GPIO 4 · 800 kHz`.
3. **Aplica lo encontrado.** Con el programa completo ya grabado no hace falta volver a grabar:
   escribe en el Monitor Serie `ledpin 4` y/o `ledkhz 400` (o `800`). El cubo lo guarda en su
   memoria y repite la prueba de colores. El comando `led` repite la prueba cuando quieras.
   Para dejarlo fijo en el programa, cambia `LED_PIN` y `LED_KHZ` en `config.h`.
4. **Si no enciende en ningún pin ni velocidad**, el problema suele ser el voltaje: el WS2811
   alimentado a 5 V espera un «1» de unos 3,5 V y el ESP32-C3 entrega 3,3 V. Pon un diodo de silicio
   (1N4148 o 1N4007) en serie en el cable de 5V del LED, con la banda del diodo hacia el LED: baja la
   alimentación a unos 4,4 V y el LED pasa a leer bien los 3,3 V.
5. **Colores cambiados** (por ejemplo verde en lugar de rojo): escribe en el Monitor Serie
   `ledorden GRB` (o `BRG`, `RBG`...). El cubo lo guarda y repite la prueba de colores, que debe verse
   rojo, verde, azul y blanco. Para dejarlo fijo en el programa, cambia `LED_ORDEN` en `config.h`.

### Si el cubo no conecta al WiFi

El LED parpadea en blanco mientras el cubo no consigue conectar. Para saber por qué:

1. Mira el Monitor Serie: cada vez que el WiFi falla o se cae, el cubo escribe una línea como
   `WiFi desconectado: 201 (NO_AP_FOUND)`. El número y el nombre dicen la causa:

   | Código | Nombre | Qué suele significar |
   |---|---|---|
   | 201 | `NO_AP_FOUND` | no ve la red: nombre mal escrito (mayúsculas incluidas), red de 5 GHz o fuera de alcance |
   | 202 | `AUTH_FAIL` | clave incorrecta |
   | 15 | `4WAY_HANDSHAKE_TIMEOUT` | clave incorrecta o señal muy débil |
   | 204 | `HANDSHAKE_TIMEOUT` | igual que el anterior |
   | 2 | `AUTH_EXPIRE` | la autenticación venció: señal débil o clave incorrecta |
   | 200 | `BEACON_TIMEOUT` | perdió la señal del router |
   | 205 | `CONNECTION_FAIL` | el router rechazó la conexión |

2. Escribe `wifi` en el Monitor Serie. Si el cubo está conectado, muestra el canal, la señal (RSSI) y si
   MQTT está conectado. Si no lo está, escanea las redes, indica si **tu red es visible** (con su canal y
   señal) y vuelve a intentar conectar.
3. Revisa que la red sea de **2,4 GHz** (con el hotspot del iPhone, activa «Maximizar compatibilidad»),
   que no aísle a los dispositivos entre sí y que `WIFI_SSID` y `WIFI_PASSWORD` de `secretos.h` estén bien.
4. Si la red y la clave están bien y sigue cayéndose, baja la potencia del WiFi: algunas ESP32-C3
   SuperMini no conectan a potencia completa. En `secretos.h` agrega
   `#define CUBO_WIFI_TX_POWER WIFI_POWER_8_5dBm` y vuelve a grabar.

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
| No compila: falta `PubSubClient.h` o `ArduinoJson.h` | falta instalar esa biblioteca (paso 4) |
| No aparece el puerto al subir | cable solo de carga, o mantener **BOOT** al conectar |
| El LED no enciende | ver «Si el LED no responde» (paso 6): pin 4 (no 3.3), `prueba_led`, `ledpin` / `ledkhz`, diodo |
| Colores cambiados (verde en lugar de rojo) | cambiar `LED_ORDEN` a `"GRB"` o `"BRG"` en `config.h` |
| Blanco parpadeando siempre | red sin internet, clave errónea, o la red bloquea el puerto 8883 |
| El gemelo muestra el cubo desconectado | ID distinto al del tag, o `PREFIJO` distinto al del gemelo |
| Ámbar rápido con la planta armada | el cubo está mal orientado o no está alineado con su vecino |
| Los cambios de parámetros no se aplican | el gemelo está en modo sombra |
