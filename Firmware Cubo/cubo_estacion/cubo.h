// Estado global del cubo: comunicación, identidad y parámetros guardados en memoria.
#pragma once
#define ARDUINOJSON_USE_LONG_LONG 1  // marcas de tiempo de 64 bits (milisegundos desde 1970)
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <sys/time.h>
#include <time.h>
#include "config.h"
#include "catalogo.h"
#include "led.h"

static const char *FW_VERSION = "2.3.0";

LedWs2811 led;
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

/* ---------- Reloj sincronizado por NTP ---------- */

uint32_t secuencia = 0;  // número de secuencia de los eventos (permite detectar eventos perdidos o desordenados)

// Milisegundos UTC desde 1970; 0 mientras el reloj no se haya sincronizado por NTP.
uint64_t tiempoMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000) return 0;  // antes de noviembre de 2023: el reloj aún no tiene la hora
  return (uint64_t)tv.tv_sec * 1000ULL + (uint64_t)(tv.tv_usec / 1000);
}
bool relojSincronizado() { return tiempoMs() != 0; }

// Agrega la marca de tiempo de origen y, a los eventos, el número de secuencia.
void sellar(JsonDocument &doc, bool conSecuencia = true) {
  const uint64_t ts = tiempoMs();
  if (ts) doc["ts"] = ts;
  if (conSecuencia) doc["seq"] = ++secuencia;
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

// Pin y velocidad del LED: valen los de config.h salvo que se hayan cambiado por el Monitor Serie
// (ledpin N, ledkhz N), así se corrige un cubo mal cableado sin volver a grabarlo.
// GPIO usables de la SuperMini para el LED (se evitan 2, 8 y 9, que intervienen en el arranque, y 18/19, que son el USB).
bool pinLedValido(int pin) {
  for (int p : {0, 1, 3, 4, 5, 6, 7, 10, 20, 21})
    if (p == pin) return true;
  return false;
}

int leerPinLed() {
  memoria.begin("cubo", true);
  int pin = memoria.getInt("ledpin", LED_PIN);
  memoria.end();
  return pinLedValido(pin) ? pin : LED_PIN;
}

int leerKhzLed() {
  memoria.begin("cubo", true);
  int khz = memoria.getInt("ledkhz", LED_KHZ);
  memoria.end();
  return khz == 400 ? 400 : 800;
}

// Orden de los colores del LED: tres letras R, G y B, cada una una sola vez ("RGB", "GRB", "BRG"...).
bool ordenLedValido(const String &orden) {
  return orden.length() == 3 && orden.indexOf('R') >= 0 && orden.indexOf('G') >= 0 && orden.indexOf('B') >= 0;
}

String leerOrdenLed() {
  memoria.begin("cubo", true);
  String orden = memoria.getString("ledorden", LED_ORDEN);
  memoria.end();
  return ordenLedValido(orden) ? orden : String(LED_ORDEN);
}

void guardarOrdenLed(const String &orden) {
  memoria.begin("cubo", false);
  memoria.putString("ledorden", orden);
  memoria.end();
}

void guardarAjusteLed(const char *clave, int valor) {
  memoria.begin("cubo", false);
  memoria.putInt(clave, valor);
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
  doc["ntp"] = relojSincronizado();
  publicarJson(base + "/info", doc, true);
}
