// Configuración común a los ocho cubos. Edita la red y el broker antes de grabar.
#pragma once

// Red WiFi con salida a internet
#define WIFI_SSID     "RedPlanta"
#define WIFI_PASSWORD "cambiar-clave"

// Broker MQTT en la nube (conexión cifrada TLS).
// Por defecto, el broker público de EMQX: funciona sin cuenta, pero cualquiera puede leer los
// tópicos. Para el curso conviene un broker propio con usuario y clave (HiveMQ Cloud o EMQX Cloud).
#define MQTT_HOST     "broker.emqx.io"
#define MQTT_PORT     8883                   // 8883 = TLS · 1883 = sin cifrar (broker local)
#define MQTT_TLS      1                      // 1 = cifrado, 0 = sin cifrar
#define MQTT_USUARIO  ""                     // vacío si el broker no pide usuario
#define MQTT_CLAVE    ""

// Raíz de todos los tópicos. Debe ser la MISMA en el gemelo, el detector y el emulador.
// En un broker público evita que otra planta comparta los mismos tópicos.
#define PREFIJO       "droscarl/planta"

// ID del cubo (= ID del AprilTag de la tapa, 0 a 7).
//  -1: se usa el ID guardado en memoria, que se fija desde el Monitor Serie con "id 3".
//  0..7: fuerza ese ID al grabar (útil si grabas cada cubo por separado).
#define CUBO_ID_FIJO  -1

// LED WS2811 (módulo "WS2811 Breakout": pines 5V, DI, GND). Estos valores se pueden probar sin volver
// a grabar desde el Monitor Serie: ledpin N, ledkhz 400|800 y led (ver GUIA_ESTUDIANTES.md).
#define LED_PIN       4                      // GPIO de datos: el pin rotulado "4" de la SuperMini, justo bajo "3.3"
#define LED_KHZ       800                    // velocidad: 800 (rápido) o 400 (WS2811 lento)
#define LED_ORDEN     "RGB"                  // orden de los colores; si salen cambiados prueba "GRB" o "BRG"
#define LED_BRILLO    160                    // 0 a 255
#define LED_PRUEBA_ARRANQUE 1                // 1 = al encender muestra rojo, verde, azul y blanco (comprueba el LED sin red)
