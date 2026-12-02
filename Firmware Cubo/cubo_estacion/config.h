// Configuración común a los ocho cubos. Edita la red y el broker antes de grabar.
#pragma once

// Red WiFi (usar la misma red del notebook que ejecuta Mosquitto; se recomienda un hotspot propio)
#define WIFI_SSID     "RedPlanta"
#define WIFI_PASSWORD "cambiar-clave"

// Broker MQTT: IP del notebook en esa red
#define MQTT_HOST     "192.168.137.1"
#define MQTT_PORT     1883

// ID del cubo (= ID del AprilTag de la tapa, 0 a 7).
//  -1: se usa el ID guardado en memoria, que se fija desde el Monitor Serie con "id 3".
//  0..7: fuerza ese ID al grabar (útil si grabas cada cubo por separado).
#define CUBO_ID_FIJO  -1

// LED WS2811
#define LED_PIN       4                      // GPIO de datos
#define LED_ORDEN     NEO_RGB                // si los colores salen cambiados, prueba NEO_BRG o NEO_GRB
#define LED_VELOCIDAD NEO_KHZ800             // algunos WS2811 antiguos usan NEO_KHZ400
#define LED_BRILLO    160                    // 0 a 255
