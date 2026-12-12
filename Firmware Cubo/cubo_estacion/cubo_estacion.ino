/*
  Cubo-estación de la planta reconfigurable (ESP32-C3 SuperMini + LED WS2811).

  Cada cubo es una unidad ciberfísica: EJECUTA el proceso de su estación (alimentación, transporte,
  almacén, mecanizado, inspección, empaquetado o salida) con sus propios parámetros y su propio
  reloj, intercambia productos virtuales con los cubos vecinos y decide su estado, que muestra en
  su LED. La cámara define quiénes son sus vecinos (planta/topologia) y el gemelo digital observa.

  Archivos (pestañas del IDE):
    config.h      red, broker y LED  ← editar antes de grabar
    catalogo.h    las ocho estaciones: tipo, color, parámetros y salidas
    cubo.h        comunicación, identidad y parámetros en memoria no volátil
    topologia.h   grafo calculado en el cubo a partir de la disposición
    procesos.h    el proceso de cada estación
    planta.h      intercambio de productos con los vecinos y estado local

  Contrato de mensajes: Integracion/CONTRATO_MQTT.md (todos los tópicos cuelgan de PREFIJO)
  Bibliotecas: PubSubClient y ArduinoJson 7. Placa "ESP32C3 Dev Module".
  Monitor Serie (115200): "id 3" fija el ID, "reset" restaura parámetros, "info" muestra el estado.
*/
#include "planta.h"

uint32_t localizarHasta = 0;
uint32_t ultimoIntentoMqtt = 0;
uint32_t ultimoInfo = 0;
uint32_t ultimoCiclo = 0;

/* ---------- Mensajes entrantes ---------- */

void aplicarConfiguracion(const String &json) {
  if (!modoGemelo) return;  // en modo sombra el gemelo no modifica la planta
  JsonDocument doc;
  if (deserializeJson(doc, json)) return;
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
    publicarParametros();  // confirmación: el gemelo usa el valor cuando lo recibe aquí
  }
}

void alRecibir(char *topic, byte *payload, unsigned int length) {
  String mensaje;
  mensaje.reserve(length);
  for (unsigned int i = 0; i < length; i++) mensaje += (char)payload[i];
  const String t(topic);

  if (t == base + "/oferta") alRecibirOferta(mensaje);
  else if (t == base + "/respuesta") alRecibirRespuesta(mensaje);
  else if (t == raiz + "/topologia") aplicarTopologia(mensaje.c_str());
  else if (t == raiz + "/control") enMarcha = (mensaje == "marcha");
  else if (t == raiz + "/control/reiniciar") reiniciarProceso();
  else if (t == raiz + "/modo") modoGemelo = (mensaje == "gemelo");
  else if (t == base + "/localizar") { if (modoGemelo) localizarHasta = millis() + 3000; }
  else if (t == base + "/config/set") aplicarConfiguracion(mensaje);
}

void conectarMqtt() {
  if (mqtt.connected() || millis() - ultimoIntentoMqtt < 2000) return;
  ultimoIntentoMqtt = millis();
  const String clientId = raiz + "-cubo-" + String(cuboId) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  const String presencia = base + "/presencia";
  // Testamento: si el cubo se apaga, el broker publica "offline" en su nombre.
  const bool conUsuario = strlen(MQTT_USUARIO) > 0;
  if (mqtt.connect(clientId.c_str(), conUsuario ? MQTT_USUARIO : nullptr, conUsuario ? MQTT_CLAVE : nullptr,
                   presencia.c_str(), 1, true, "offline")) {
    mqtt.publish(presencia.c_str(), "online", true);
    publicarInfo();
    publicarParametros();
    for (const char *s : {"/oferta", "/respuesta", "/localizar", "/config/set"}) mqtt.subscribe((base + s).c_str());
    for (const char *s : {"/topologia", "/control", "/control/reiniciar", "/modo"}) mqtt.subscribe((raiz + s).c_str());
    ultimoEstado = "";
    Serial.println("MQTT conectado");
  } else {
    Serial.printf("MQTT no disponible (rc=%d)\n", mqtt.state());
  }
}

/* ---------- LED ---------- */

void pintar(uint8_t r, uint8_t g, uint8_t b, float nivel = 1.0f) {
  led.color(r * nivel, g * nivel, b * nivel);
}

// Rojo, verde, azul y blanco, para comprobar el cableado del LED sin depender de la red ni del ID.
void pruebaLed() {
  Serial.println("Prueba del LED: rojo, verde, azul y blanco");
  const uint8_t colores[4][3] = {{255, 0, 0}, {0, 255, 0}, {0, 0, 255}, {255, 255, 255}};
  for (const auto &c : colores) {
    pintar(c[0], c[1], c[2]);
    delay(400);
  }
  pintar(0, 0, 0);
}

void iniciarLed() {
  const String orden = leerOrdenLed();
  led.begin(leerPinLed(), leerKhzLed(), orden.c_str(), LED_BRILLO);
  Serial.printf("LED WS2811: GPIO %d · %d kHz · orden %s\n", led.pin(), led.khz(), orden.c_str());
}

// Sensor virtual de presencia: la estación emula un sensor que se activa cuando entra la primera pieza
// y se desactiva cuando sale la última. Cada cambio se publica como evento "sensor" con su hora de origen
// (ts) y número de secuencia (seq), y en ese mismo instante el LED da un destello blanco: así el cambio
// del sensor virtual deja una huella física que se puede filmar y comparar con la pantalla del gemelo.
#define DESTELLO_MS 300
void actualizarLed();
bool sensorPresente = false;
uint32_t destelloHasta = 0;

void revisarSensorVirtual() {
  const bool presente = nProductos > 0;
  if (presente == sensorPresente) return;
  sensorPresente = presente;
  destelloHasta = millis() + DESTELLO_MS;
  actualizarLed();  // el destello se enciende antes de publicar: el LED marca el instante del sensor
  JsonDocument doc;
  doc["t"] = "sensor";
  doc["v"] = presente ? 1 : 0;
  doc["ocup"] = nProductos;
  sellar(doc);
  publicarJson(base + "/evento", doc);
}

void actualizarLed() {
  const uint32_t t = millis();
  const bool parpadeo = (t / 250) % 2;
  const bool rapido = (t / 100) % 2;
  const Tipo &k = tipo();
  if (t < localizarHasta) return pintar(255, 255, 255, rapido ? 1.0f : 0.0f);
  if (t < destelloHasta) return pintar(255, 255, 255, 1.0f);  // destello del sensor virtual
  if (WiFi.status() != WL_CONNECTED || !mqtt.connected()) return pintar(255, 255, 255, parpadeo ? 0.6f : 0.0f);

  const String e = estadoLocal();
  if (e == "RUN") return pintar(k.r, k.g, k.b, 0.35f + 0.65f * (0.5f + 0.5f * sinf(t * 0.006f)));
  if (e == "WAIT") return pintar(255, 180, 0, 0.25f);
  if (e == "WARN") return pintar(255, 180, 0, parpadeo ? 1.0f : 0.1f);
  if (e == "CONFIG") return pintar(255, 110, 0, rapido ? 1.0f : 0.0f);
  pintar(k.r, k.g, k.b, 0.12f);  // STOP: color del tipo, tenue
}

/* ---------- Monitor Serie ---------- */

void atenderSerie() {
  if (!Serial.available()) return;
  String linea = Serial.readStringUntil('\n');
  linea.trim();
  if (linea == "wifi" && cuboId >= 0) {
    if (WiFi.status() == WL_CONNECTED) {
      Serial.printf("WiFi conectado: canal %d, RSSI %d dBm, MQTT %s\n",
                    (int)WiFi.channel(), (int)WiFi.RSSI(), mqtt.connected() ? "conectado" : "desconectado");
      return;
    }
    WiFi.mode(WIFI_OFF);
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false);
#ifdef CUBO_WIFI_TX_POWER
    WiFi.setTxPower(CUBO_WIFI_TX_POWER);  // apagar la radio revierte la potencia: se vuelve a aplicar
#endif
    const int redes = WiFi.scanNetworks(false, true);
    if (redes < 0) Serial.printf("WiFi escaneo fallido: %d\n", redes);
    else Serial.printf("WiFi escaneo: %d redes\n", redes);
    for (int i = 0; i < redes; i++) {
      if (WiFi.SSID(i) == WIFI_SSID) {
        Serial.printf("WiFi red configurada visible: canal %d, RSSI %d dBm\n",
                      (int)WiFi.channel(i), (int)WiFi.RSSI(i));
      }
    }
    WiFi.scanDelete();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  } else if (linea.startsWith("id ")) {
    const int id = linea.substring(3).toInt();
    if (id >= 0 && id <= 7) {
      guardarId(id);
      Serial.printf("ID %d guardado. Reiniciando...\n", id);
      delay(300);
      ESP.restart();
    }
    Serial.println("El ID debe estar entre 0 y 7");
  } else if (linea == "led") {
    pruebaLed();
  } else if (linea.startsWith("ledpin ")) {
    const int pin = linea.substring(7).toInt();
    if (pinLedValido(pin)) {
      guardarAjusteLed("ledpin", pin);
      iniciarLed();
      pruebaLed();
    } else {
      Serial.println("GPIO no valido. Usa 0, 1, 3, 4, 5, 6, 7, 10, 20 o 21");
    }
  } else if (linea.startsWith("ledorden ")) {
    String orden = linea.substring(9);
    orden.trim();
    orden.toUpperCase();
    if (ordenLedValido(orden)) {
      guardarOrdenLed(orden);
      iniciarLed();
      pruebaLed();
    } else {
      Serial.println("El orden son las tres letras R, G y B, sin repetir. Por ejemplo: ledorden GRB");
    }
  } else if (linea.startsWith("ledkhz ")) {
    const int khz = linea.substring(7).toInt();
    if (khz == 400 || khz == 800) {
      guardarAjusteLed("ledkhz", khz);
      iniciarLed();
      pruebaLed();
    } else {
      Serial.println("La velocidad debe ser 400 u 800");
    }
  } else if (linea == "reset" && cuboId >= 0) {
    restaurarParametros();
    if (mqtt.connected()) publicarParametros();
    Serial.println("Parámetros restaurados");
  } else if (linea == "info" && cuboId >= 0) {
    Serial.printf("Cubo %d (%s) · %s · %s · estado %s · productos %d/%d · sucesores %d\n", cuboId, tipo().type,
                  modoGemelo ? "gemelo" : "sombra", enMarcha ? "marcha" : "pausa", estadoLocal(), nProductos,
                  capacidad(), nSuc[cuboId]);
    for (uint8_t i = 0; i < tipo().nParams; i++) Serial.printf("  %s = %.3f\n", tipo().params[i].nombre, valores[i]);
    const uint64_t ts = tiempoMs();
    if (ts) Serial.printf("  reloj NTP: %llu ms UTC · secuencia %lu\n", ts, (unsigned long)secuencia);
    else Serial.println("  reloj NTP: sin sincronizar");
  }
}

/* ---------- Programa ---------- */

void setup() {
#if CUBO_AHORRO_ENERGIA
  setCpuFrequencyMhz(80);  // mínimo con WiFi en el ESP32-C3
#endif
  Serial.begin(115200);
  delay(500);
  iniciarLed();
#if LED_PRUEBA_ARRANQUE
  pruebaLed();
#endif
  Serial.println("Comandos: id N · wifi · led · ledpin N · ledkhz 400|800 · ledorden RGB|GRB|BRG... · info · reset");
  Serial.println("La prueba de arranque muestra ROJO, VERDE, AZUL y BLANCO. Si el rojo se ve verde, usa: ledorden GRB");

  cuboId = CUBO_ID_FIJO >= 0 ? CUBO_ID_FIJO : leerIdGuardado();
  if (CUBO_ID_FIJO >= 0) guardarId(CUBO_ID_FIJO);
  while (cuboId < 0 || cuboId > 7) {  // sin ID: parpadeo rojo hasta recibir "id N"
    pintar(255, 0, 0, (millis() / 400) % 2 ? 0.5f : 0.0f);
    Serial.println("Cubo sin ID. Escribe por ejemplo: id 3");
    const uint32_t espera = millis();
    while (millis() - espera < 1000) atenderSerie();
  }

  base = raiz + "/cubo/" + String(cuboId);
  cargarParametros();
  Serial.printf("Cubo %d · %s · firmware %s\n", cuboId, tipo().type, FW_VERSION);

  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
    const auto motivo = (wifi_err_reason_t)info.wifi_sta_disconnected.reason;
    Serial.printf("WiFi desconectado: %d (%s)\n", (int)motivo, WiFi.STA.disconnectReasonName(motivo));
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
#ifdef CUBO_WIFI_TX_POWER
  WiFi.setTxPower(CUBO_WIFI_TX_POWER);
#endif
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTime(0, 0, NTP_SERVIDOR_1, NTP_SERVIDOR_2);  // hora UTC; SNTP la pide cuando hay WiFi y la renueva cada hora
#if MQTT_TLS
  wifiClient.setInsecure();
#endif
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(alRecibir);
  mqtt.setBufferSize(1024);  // la topología completa ocupa unos 500 bytes
  mqtt.setKeepAlive(15);  // por internet; el broker declara "offline" al cubo en unos 20 s si se apaga
  mqtt.setSocketTimeout(5);
  ultimoCiclo = millis();
}

void loop() {
  atenderSerie();
  static bool avisoReloj = false;
  if (!avisoReloj && relojSincronizado()) { avisoReloj = true; Serial.println("Reloj sincronizado por NTP"); }
  if (WiFi.status() == WL_CONNECTED) {
#if CUBO_AHORRO_ENERGIA
    if (!WiFi.getSleep()) WiFi.setSleep(true);  // se conecta con la radio despierta y luego la suspende
#endif
    conectarMqtt();
    mqtt.loop();
  }
  const uint32_t ahora = millis();
  const uint32_t dt = ahora - ultimoCiclo;
  ultimoCiclo = ahora;
  if (enMarcha && mqtt.connected() && topologiaValida && activo[cuboId]) {
    procesar(dt);  // el proceso de esta estación avanza con el reloj del cubo
    ofrecer();     // los productos terminados pasan al cubo siguiente
  }
  if (mqtt.connected()) {
    revisarSensorVirtual();
    publicarEstado();
    if (ahora - ultimoInfo > 15000) { ultimoInfo = ahora; publicarInfo(); }
  }
  actualizarLed();
  delay(5);
}
