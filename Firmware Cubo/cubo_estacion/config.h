// Configuración común a los ocho cubos.
//
// Los datos propios de cada equipo (red WiFi, y usuario y clave del broker) NO se escriben aquí:
// van en "secretos.h", que no se sube a GitHub. Copia secretos.ejemplo.h como secretos.h y edítalo.
// Lo que no definas en secretos.h usa los valores por defecto de este archivo.
#pragma once

#if __has_include("secretos.h")
#include "secretos.h"
#endif

// Red WiFi con salida a internet (el ESP32-C3 solo ve redes de 2,4 GHz)
#ifndef WIFI_SSID
#define WIFI_SSID     "RedPlanta"
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD "cambiar-clave"
#endif

// Broker MQTT en la nube (conexión cifrada TLS).
// Por defecto, el broker público de EMQX: funciona sin cuenta, pero cualquiera puede leer los
// tópicos. Para el curso conviene un broker propio con usuario y clave: HiveMQ Cloud
// (ver Integracion/HIVEMQ.md; puerto 8883, TLS activado, usuario y clave obligatorios).
#ifndef MQTT_HOST
#define MQTT_HOST     "broker.emqx.io"
#endif
#ifndef MQTT_PORT
#define MQTT_PORT     8883                   // 8883 = TLS · 1883 = sin cifrar (broker local)
#endif
#ifndef MQTT_TLS
#define MQTT_TLS      1                      // 1 = cifrado, 0 = sin cifrar
#endif
#ifndef MQTT_USUARIO
#define MQTT_USUARIO  ""                     // vacío si el broker no pide usuario
#endif
#ifndef MQTT_CLAVE
#define MQTT_CLAVE    ""
#endif

// Raíz de todos los tópicos. Debe ser la MISMA en el gemelo, el detector y el emulador.
// En un broker público evita que otra planta comparta los mismos tópicos.
#ifndef PREFIJO
#define PREFIJO       "droscarl/planta"
#endif

// ID del cubo (= ID del AprilTag de la tapa, 0 a 7).
//  -1: se usa el ID guardado en memoria, que se fija desde el Monitor Serie con "id 3".
//  0..7: fuerza ese ID al grabar (útil si grabas cada cubo por separado; se define en secretos.h).
#ifndef CUBO_ID_FIJO
#define CUBO_ID_FIJO  -1
#endif

// LED WS2811 (módulo "WS2811 Breakout": pines 5V, DI, GND). Estos valores se pueden probar sin volver
// a grabar desde el Monitor Serie: ledpin N, ledkhz 400|800 y led (ver GUIA_ESTUDIANTES.md).
#define LED_PIN       4                      // GPIO de datos: el pin rotulado "4" de la SuperMini, justo bajo "3.3"
#define LED_KHZ       800                    // velocidad: 800 (rápido) o 400 (WS2811 lento)
#define LED_ORDEN     "RGB"                  // orden de los colores; si salen cambiados prueba "GRB" o "BRG"
#define LED_BRILLO    60                     // 0 a 255 (60 basta en interior y consume la mitad que 160)

// Ahorro de energía para cubos con batería: CPU a 80 MHz y radio WiFi en modo de suspensión del módem
// una vez conectado (despierta en cada baliza del router; agrega unos 100 ms de latencia). Con alimentación
// de 5 V queda apagado: la latencia que se mide en clase es la de la red y no la del ahorro de energía.
#ifndef CUBO_AHORRO_ENERGIA
#define CUBO_AHORRO_ENERGIA 0
#endif

// Reloj: el ESP32-C3 no tiene un reloj de tiempo real con batería; al encender su hora parte en 1970.
// Se sincroniza por NTP al conectarse al WiFi y el sistema la resincroniza cada hora. Con ella cada evento
// lleva su marca de tiempo de origen (ts, milisegundos UTC) y un número de secuencia (seq).
#define NTP_SERVIDOR_1 "pool.ntp.org"
#define NTP_SERVIDOR_2 "time.google.com"
#define LED_PRUEBA_ARRANQUE 1                // 1 = al encender muestra rojo, verde, azul y blanco (comprueba el LED sin red)
