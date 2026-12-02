// Topología: con la disposición publicada por la cámara, cada cubo calcula el grafo completo
// y sabe quiénes son sus sucesores y si participa del flujo (misma regla que el gemelo):
//   existe la arista (i, j) si j ocupa una celda de salida de i:  p_j = p_i + d_k(θ_i)
#pragma once
#include "cubo.h"

struct Nodo { bool presente; int8_t row, col; int16_t rot; };

Nodo nodos[8];
uint8_t sucesores[8][2];
uint8_t nSuc[8];
bool activo[8];
bool tengoTopologia = false;
bool topologiaValida = false;

// Frente según la rotación: 0 abajo (fila+1), 90 derecha (col+1), 180 arriba, 270 izquierda.
void frente(int rot, int &fr, int &fc) {
  switch (((rot % 360) + 360) % 360) {
    case 90: fr = 0; fc = 1; break;
    case 180: fr = -1; fc = 0; break;
    case 270: fr = 0; fc = -1; break;
    default: fr = 1; fc = 0;
  }
}

int estacionEn(int row, int col) {
  for (int j = 0; j < 8; j++) if (nodos[j].presente && nodos[j].row == row && nodos[j].col == col) return j;
  return -1;
}

void calcularGrafo() {
  for (int i = 0; i < 8; i++) {
    nSuc[i] = 0;
    if (!nodos[i].presente) continue;
    int fr, fc;
    frente(nodos[i].rot, fr, fc);
    const int ir = -fc, ic = fr;  // izquierda = frente girado 90° antihorario
    for (uint8_t k = 0; k < TIPOS[i].nSalidas; k++) {
      const int a = TIPOS[i].salidas[k][0], b = TIPOS[i].salidas[k][1];
      const int j = estacionEn(nodos[i].row + a * fr + b * ir, nodos[i].col + a * fc + b * ic);
      if (j > 0) sucesores[i][nSuc[i]++] = j;  // nada entra a la Alimentación (id 0)
    }
  }
  // Activas: alcanzables desde la Alimentación y que llegan a la Salida.
  bool desde[8] = {false}, hacia[8] = {false};
  desde[0] = nodos[0].presente;
  hacia[7] = nodos[7].presente;
  for (int vuelta = 0; vuelta < 8; vuelta++) {
    for (int i = 0; i < 8; i++)
      for (int k = 0; k < nSuc[i]; k++) {
        const int j = sucesores[i][k];
        if (desde[i]) desde[j] = true;
        if (hacia[j]) hacia[i] = true;
      }
  }
  for (int i = 0; i < 8; i++) activo[i] = desde[i] && hacia[i];
  topologiaValida = activo[0] && activo[7];
}

void aplicarTopologia(const char *json) {
  JsonDocument doc;
  if (deserializeJson(doc, json)) return;
  for (int i = 0; i < 8; i++) nodos[i].presente = false;
  for (JsonObject e : doc["estaciones"].as<JsonArray>()) {
    const int id = e["id"] | -1;
    if (id < 0 || id > 7) continue;
    nodos[id] = {true, (int8_t)(e["row"] | 0), (int8_t)(e["col"] | 0), (int16_t)(e["rotation"] | 0)};
  }
  calcularGrafo();
  tengoTopologia = true;
  Serial.printf("Topología: %s, sucesores de este cubo: %d\n", topologiaValida ? "válida" : "incompleta", nSuc[cuboId]);
}
