// Datos propios de tu equipo. Copia este archivo como "secretos.h" (en esta misma carpeta) y edítalo.
//
// "secretos.h" NO se sube a GitHub (está en .gitignore): aquí van la red WiFi y la clave del broker.
// No escribas estos datos en config.h ni en este archivo de ejemplo.
// Todo lo que no definas aquí usa el valor por defecto de config.h.
#pragma once

// Red WiFi con salida a internet (el ESP32-C3 solo ve redes de 2,4 GHz)
#define WIFI_SSID     "nombre-de-la-red"
#define WIFI_PASSWORD "clave-de-la-red"

// Broker HiveMQ Cloud (ver Integracion/HIVEMQ.md). Usa el usuario de los cubos, no el del gemelo.
#define MQTT_HOST     "xxxxxxxxxxxxxxxx.s1.eu.hivemq.cloud"
#define MQTT_PORT     8883
#define MQTT_TLS      1
#define MQTT_USUARIO  "usuario-de-los-cubos"
#define MQTT_CLAVE    "clave-de-ese-usuario"

// ID fijo de este cubo (0 a 7, el del AprilTag de su tapa). Opcional: también se puede fijar sin
// volver a grabar escribiendo "id 3" en el Monitor Serie.
// #define CUBO_ID_FIJO  3
