// Estado global del cubo: comunicación, identidad y parámetros guardados en memoria.
#pragma once
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Adafruit_NeoPixel.h>
#include <Preferences.h>
#include "config.h"
#include "catalogo.h"

static const char *FW_VERSION = "2.0.0";

Adafruit_NeoPixel led(1, LED_PIN, LED_ORDEN + LED_VELOCIDAD);
#if MQTT_TLS
WiFiClientSecure wifiClient;  // TLS sin validar el certificado del broker (setInsecure en setup)
#else
WiFiClient wifiClient;
#endif
PubSubClient mqtt(wifiClient);
Preferences memoria;

int cuboId = -1;           // 0..7 = ID del AprilTag de la tapa
const String raiz = PREFIJO; // raíz de los tópicos, p. ej. "droscarl/planta"
String base;               // "{raiz}/cubo/{id}"
float valores[2] = {0, 0}; // parámetros vigentes del proceso
bool modoGemelo = false;   // planta/modo
bool enMarcha = false;     // planta/control

const Tipo &tipo() { return TIPOS[cuboId]; }

// Valor de un parámetro del proceso por su nombre.
float param(const char *nombre) {
  for (uint8_t i = 0; i < tipo().nParams; i++)
    if (strcmp(tipo().params[i].nombre, nombre) == 0) return valores[i];
  return 0;
}

void publicarJson(const String &topico, JsonDocument &doc, bool retener = false) {
  char buffer[384];
  size_t n = serializeJson(doc, buffer, sizeof(buffer));
  mqtt.publish(topico.c_str(), (const uint8_t *)buffer, n, retener);
}

/* ---------- Memoria no volátil ---------- */

void cargarParametros() {
  memoria.begin("cubo", true);
  for (uint8_t i = 0; i < tipo().nParams; i++) valores[i] = memoria.getFloat(tipo().params[i].nombre, tipo().params[i].defecto);
  memoria.end();
}

void guardarParametros() {
  memoria.begin("cubo", false);
  for (uint8_t i = 0; i < tipo().nParams; i++) memoria.putFloat(tipo().params[i].nombre, valores[i]);
  memoria.end();
}

void restaurarParametros() {
  for (uint8_t i = 0; i < tipo().nParams; i++) valores[i] = tipo().params[i].defecto;
  guardarParametros();
}

int leerIdGuardado() {
  memoria.begin("cubo", true);
  int id = memoria.getInt("id", -1);
  memoria.end();
  return id;
}

void guardarId(int id) {
  memoria.begin("cubo", false);
  memoria.putInt("id", id);
  memoria.end();
}

void publicarParametros() {
  JsonDocument doc;
  doc.to<JsonObject>();
  for (uint8_t i = 0; i < tipo().nParams; i++) doc[tipo().params[i].nombre] = valores[i];
  publicarJson(base + "/params", doc, true);
}

void publicarInfo() {
  JsonDocument doc;
  doc["id"] = cuboId;
  doc["type"] = tipo().type;
  doc["fw"] = FW_VERSION;
  doc["ip"] = WiFi.localIP().toString();
  doc["rssi"] = WiFi.RSSI();
  publicarJson(base + "/info", doc, true);
}
