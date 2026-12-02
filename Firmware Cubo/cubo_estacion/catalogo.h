// Catálogo de las ocho estaciones: tipo, color, parámetros y salidas.
// Debe coincidir con Integracion/CONTRATO_MQTT.md y con Gemelo/src/estaciones.js.
#pragma once

enum TipoEstacion { FEEDER, CONVEYOR, BUFFER, MACHINING_A, MACHINING_B, QUALITY, PACKING, OUTPUT_STATION };

struct Param { const char *nombre; float defecto; float minimo; float maximo; };

struct Tipo {
  const char *type;
  uint8_t r, g, b;          // color del tipo en el LED
  uint8_t nParams;
  Param params[2];
  uint8_t nSalidas;
  int8_t salidas[2][2];     // desplazamientos [adelante, izquierda] respecto del frente
};

static const Tipo TIPOS[8] = {
  {"FEEDER",       40,  90, 255, 1, {{"ta", 2.0, 0.3, 60}},                        1, {{1, 0}}},
  {"CONVEYOR",    255, 150,   0, 2, {{"tt", 1.0, 0.1, 30}, {"cap", 3, 1, 10}},     1, {{1, 0}}},
  {"BUFFER",        0, 200, 220, 1, {{"K", 4, 1, 10}},                            2, {{1, 1}, {1, -1}}},
  {"MACHINING_A", 150,  60, 255, 2, {{"tp", 5.0, 0.2, 120}, {"cv", 0.2, 0, 1.5}}, 1, {{1, 0}}},
  {"MACHINING_B", 150,  60, 255, 2, {{"tp", 5.0, 0.2, 120}, {"cv", 0.2, 0, 1.5}}, 1, {{1, 0}}},
  {"QUALITY",      30, 220,  90, 2, {{"tq", 1.5, 0.1, 60}, {"p", 0.10, 0, 0.95}},  1, {{1, 0}}},
  {"PACKING",     200,  90,  20, 2, {{"n", 3, 1, 10}, {"tk", 2.0, 0.1, 60}},      1, {{1, 0}}},
  {"OUTPUT",      255,  60, 120, 0, {},                                           0, {}},
};
