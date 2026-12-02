/*
  Cubo-estación del sistema ciberfísico reconfigurable (ESP32-C3 SuperMini + LED WS2811).

  Cada cubo representa una estación del proceso. Se conecta al broker MQTT, anuncia su tipo y
  sus parámetros (guardados en memoria no volátil) y muestra en su LED:
    - modo sombra: el color de su tipo (lo digital no actúa sobre lo físico);
    - modo gemelo: el estado que el gemelo le asigna (RUN, WAIT, WARN, FAULT, STOP, CONFIG).
  En modo gemelo acepta cambios de parámetros (config/set), los guarda y los confirma.

  Contrato de mensajes: Integracion/CONTRATO_MQTT.md

  Bibliotecas (Gestor de bibliotecas de Arduino):
    - PubSubClient (Nick O'Leary)
    - ArduinoJson 7 (Benoit Blanchon)
    - Adafruit NeoPixel
  Placa: "ESP32C3 Dev Module", USB CDC On Boot: Enabled.

  Monitor Serie (115200): "id 3" fija el ID, "reset" restaura parámetros, "info" muestra el estado.
*/
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Adafruit_NeoPixel.h>
#include <Preferences.h>
#include "config.h"

static const char *FW_VERSION = "1.0.0";

/* ---------- Catálogo de estaciones (igual que el contrato) ---------- */

struct Param { const char *nombre; float defecto; float minimo; float maximo; };
struct Tipo { const char *type; uint8_t r, g, b; uint8_t nParams; Param params[2]; };

static const Tipo TIPOS[8] = {
  {"FEEDER",      40,  90, 255, 1, {{"ta", 2.0, 0.3, 60}}},
  {"CONVEYOR",   255, 150,   0, 2, {{"tt", 1.0, 0.1, 30}, {"cap", 3, 1, 10}}},
  {"BUFFER",       0, 200, 220, 1, {{"K", 4, 1, 20}}},
  {"MACHINING_A", 150,  60, 255, 2, {{"tp", 5.0, 0.2, 120}, {"cv", 0.2, 0, 1.5}}},
  {"MACHINING_B", 150,  60, 255, 2, {{"tp", 5.0, 0.2, 120}, {"cv", 0.2, 0, 1.5}}},
  {"QUALITY",      30, 220,  90, 2, {{"tq", 1.5, 0.1, 60}, {"p", 0.10, 0, 0.95}}},
  {"PACKING",     200,  90,  20, 2, {{"n", 3, 1, 12}, {"tk", 2.0, 0.1, 60}}},
  {"OUTPUT",      255,  60, 120, 0, {}},
};

/* ---------- Estado ---------- */

Adafruit_NeoPixel led(1, LED_PIN, LED_ORDEN + LED_VELOCIDAD);
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
Preferences memoria;

int cuboId = -1;
float valores[2] = {0, 0};
bool modoGemelo = false;
String estado = "STOP";
uint32_t localizarHasta = 0;
uint32_t ultimoIntentoMqtt = 0;
uint32_t ultimoInfo = 0;
String base;  // "planta/cubo/{id}"

const Tipo &tipo() { return TIPOS[cuboId]; }

/* ---------- Memoria no volátil ---------- */

void cargarParametros() {
  memoria.begin("cubo", true);
  for (uint8_t i = 0; i < tipo().nParams; i++) {
    valores[i] = memoria.getFloat(tipo().params[i].nombre, tipo().params[i].defecto);
  }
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

/* ---------- MQTT ---------- */

void publicarParametros() {
  JsonDocument doc;
  for (uint8_t i = 0; i < tipo().nParams; i++) doc[tipo().params[i].nombre] = valores[i];
  if (tipo().nParams == 0) doc.to<JsonObject>();
  char buffer[160];
  size_t n = serializeJson(doc, buffer);
  mqtt.publish((base + "/params").c_str(), (const uint8_t *)buffer, n, true);
}

void publicarInfo() {
  JsonDocument doc;
  doc["id"] = cuboId;
  doc["type"] = tipo().type;
  doc["fw"] = FW_VERSION;
  doc["ip"] = WiFi.localIP().toString();
  doc["rssi"] = WiFi.RSSI();
  char buffer[200];
  size_t n = serializeJson(doc, buffer);
  mqtt.publish((base + "/info").c_str(), (const uint8_t *)buffer, n, true);
}

// Aplica un cambio parcial {"tp": 6.5}. Solo en modo gemelo; valores fuera de rango se recortan.
void aplicarConfiguracion(const char *json) {
  if (!modoGemelo) {
    Serial.println("config/set ignorado: el cubo está en modo sombra");
    return;
  }
  JsonDocument doc;
  if (deserializeJson(doc, json)) {
    Serial.println("config/set con JSON inválido");
    return;
  }
  bool cambio = false;
  for (uint8_t i = 0; i < tipo().nParams; i++) {
    const Param &p = tipo().params[i];
    if (doc[p.nombre].is<float>()) {
      valores[i] = constrain(doc[p.nombre].as<float>(), p.minimo, p.maximo);
      cambio = true;
    }
  }
  if (cambio) {
    guardarParametros();
    publicarParametros();  // la confirmación: el gemelo solo usa el valor cuando lo recibe aquí
    Serial.println("Parámetros actualizados y confirmados");
  }
}

void alRecibir(char *topic, byte *payload, unsigned int length) {
  String mensaje;
  mensaje.reserve(length);
  for (unsigned int i = 0; i < length; i++) mensaje += (char)payload[i];
  String t(topic);

  if (t == "planta/modo") {
    modoGemelo = (mensaje == "gemelo");
    if (!modoGemelo) estado = "STOP";
    Serial.printf("Modo: %s\n", modoGemelo ? "gemelo" : "sombra");
  } else if (t == base + "/estado") {
    if (modoGemelo) estado = mensaje;
  } else if (t == base + "/localizar") {
    localizarHasta = millis() + 3000;
  } else if (t == base + "/config/set") {
    aplicarConfiguracion(mensaje.c_str());
  }
}

void conectarMqtt() {
  if (mqtt.connected() || millis() - ultimoIntentoMqtt < 2000) return;
  ultimoIntentoMqtt = millis();
  String clientId = "cubo-" + String(cuboId) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  String presencia = base + "/presencia";
  // Testamento: si el cubo se apaga, el broker publica "offline" por él.
  if (mqtt.connect(clientId.c_str(), presencia.c_str(), 1, true, "offline")) {
    mqtt.publish(presencia.c_str(), "online", true);
    publicarInfo();
    publicarParametros();
    mqtt.subscribe("planta/modo");
    mqtt.subscribe((base + "/estado").c_str());
    mqtt.subscribe((base + "/localizar").c_str());
    mqtt.subscribe((base + "/config/set").c_str());
    Serial.println("MQTT conectado");
  } else {
    Serial.printf("MQTT no disponible (rc=%d)\n", mqtt.state());
  }
}

/* ---------- LED ---------- */

void pintar(uint8_t r, uint8_t g, uint8_t b, float nivel = 1.0f) {
  led.setPixelColor(0, led.Color(r * nivel, g * nivel, b * nivel));
  led.show();
}

void actualizarLed() {
  const uint32_t t = millis();
  const bool parpadeo = (t / 250) % 2;
  const bool parpadeoRapido = (t / 100) % 2;
  const float pulso = 0.35f + 0.65f * (0.5f + 0.5f * sinf(t * 0.006f));
  const Tipo &k = tipo();

  if (t < localizarHasta) return pintar(255, 255, 255, parpadeoRapido ? 1.0f : 0.0f);
  if (WiFi.status() != WL_CONNECTED || !mqtt.connected()) return pintar(255, 255, 255, parpadeo ? 0.6f : 0.0f);
  if (!modoGemelo) return pintar(k.r, k.g, k.b, 0.45f);

  if (estado == "RUN") return pintar(k.r, k.g, k.b, pulso);
  if (estado == "WAIT") return pintar(255, 180, 0, 0.25f);
  if (estado == "WARN") return pintar(255, 180, 0, parpadeo ? 1.0f : 0.1f);
  if (estado == "FAULT") return pintar(255, 0, 0, parpadeo ? 1.0f : 0.0f);
  if (estado == "CONFIG") return pintar(255, 110, 0, parpadeoRapido ? 1.0f : 0.0f);
  pintar(255, 255, 255, 0.06f);  // STOP
}

/* ---------- Monitor Serie ---------- */

void atenderSerie() {
  if (!Serial.available()) return;
  String linea = Serial.readStringUntil('\n');
  linea.trim();
  if (linea.startsWith("id ")) {
    int id = linea.substring(3).toInt();
    if (id >= 0 && id <= 7) {
      guardarId(id);
      Serial.printf("ID %d guardado. Reiniciando...\n", id);
      delay(300);
      ESP.restart();
    }
    Serial.println("El ID debe estar entre 0 y 7");
  } else if (linea == "reset") {
    restaurarParametros();
    if (mqtt.connected()) publicarParametros();
    Serial.println("Parámetros restaurados");
  } else if (linea == "info") {
    Serial.printf("Cubo %d (%s) · modo %s · estado %s · WiFi %s · MQTT %s\n", cuboId, tipo().type,
                  modoGemelo ? "gemelo" : "sombra", estado.c_str(),
                  WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString().c_str() : "sin conexión",
                  mqtt.connected() ? "conectado" : "desconectado");
    for (uint8_t i = 0; i < tipo().nParams; i++) Serial.printf("  %s = %.3f\n", tipo().params[i].nombre, valores[i]);
  }
}

/* ---------- Programa ---------- */

void setup() {
  Serial.begin(115200);
  led.begin();
  led.setBrightness(LED_BRILLO);
  pintar(0, 0, 0);
  delay(500);

  cuboId = CUBO_ID_FIJO >= 0 ? CUBO_ID_FIJO : leerIdGuardado();
  if (CUBO_ID_FIJO >= 0) guardarId(CUBO_ID_FIJO);
  while (cuboId < 0 || cuboId > 7) {
    // Sin ID: parpadeo rojo y espera "id N" por el Monitor Serie.
    pintar(255, 0, 0, (millis() / 400) % 2 ? 0.5f : 0.0f);
    Serial.println("Cubo sin ID. Escribe por ejemplo: id 3");
    uint32_t espera = millis();
    while (millis() - espera < 1000) atenderSerie();
  }

  base = "planta/cubo/" + String(cuboId);
  cargarParametros();
  Serial.printf("Cubo %d · %s · firmware %s\n", cuboId, tipo().type, FW_VERSION);

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(alRecibir);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(5);  // el broker detecta un cubo apagado en unos 7 s
}

void loop() {
  atenderSerie();
  if (WiFi.status() == WL_CONNECTED) {
    conectarMqtt();
    mqtt.loop();
    if (mqtt.connected() && millis() - ultimoInfo > 15000) {  // RSSI actualizado
      ultimoInfo = millis();
      publicarInfo();
    }
  }
  actualizarLed();
  delay(10);
}
