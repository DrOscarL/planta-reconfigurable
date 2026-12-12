// Intercambio de productos con los cubos vecinos (oferta y respuesta) y estado local.
//   cubo i → {raiz}/cubo/j/oferta     {"de":i,"pid":"..","edad":ms,"etapa":".."}
//   cubo j → {raiz}/cubo/i/respuesta  {"de":j,"pid":"..","ok":true|false}
#pragma once
#include "procesos.h"

const uint32_t ESPERA_RESPUESTA = 800;  // ms antes de reintentar una oferta sin respuesta
const uint32_t PAUSA_REINTENTO = 100;   // ms entre ofertas rechazadas
const uint32_t AVISO_BLOQUEO = 1500;    // ms bloqueado para pasar a WARN
uint8_t turno = 0;                      // reparto por turnos cuando hay dos sucesores

void publicarEvento(const char *t, const Producto &p, uint32_t edad) {
  JsonDocument doc;
  doc["t"] = t;
  doc["pid"] = p.pid;
  doc["etapa"] = p.etapa;
  if (edad) doc["edad"] = edad;
  sellar(doc);
  publicarJson(base + "/evento", doc);
}

bool fifo() { return cuboId == CONVEYOR || cuboId == BUFFER || cuboId == FEEDER; }

int buscar(const char *pid) {
  for (uint8_t i = 0; i < nProductos; i++) if (strcmp(productos[i].pid, pid) == 0) return i;
  return -1;
}

/* ---------- Recibir productos ---------- */

bool aceptar(JsonDocument &d) {
  const char *pid = d["pid"] | "";
  if (buscar(pid) >= 0) return true;  // oferta repetida: ya está aquí
  if (!enMarcha || !activo[cuboId] || nProductos >= capacidad() || loteRestante > 0) return false;
  Producto &p = productos[nProductos++];
  strlcpy(p.pid, pid, sizeof(p.pid));
  strlcpy(p.etapa, d["etapa"] | "crudo", sizeof(p.etapa));
  p.edad = d["edad"] | 0;
  p.entrada = millis();
  p.restante = duracionMs();
  p.listo = false;
  p.ofertado = false;
  p.reintento = 0;
  p.bloqueadoDesde = 0;
  publicarEvento("entra", p);
  if (cuboId == OUTPUT_STATION) {  // Estación 7 · Salida: el producto termina su recorrido
    publicarEvento("completa", p, p.edad);
    ultimaSalida = millis();
    quitar(nProductos - 1);
  }
  return true;
}

void alRecibirOferta(const String &json) {
  JsonDocument d;
  if (deserializeJson(d, json)) return;
  const bool ok = aceptar(d);
  JsonDocument r;
  r["de"] = cuboId;
  r["pid"] = d["pid"];
  r["ok"] = ok;
  publicarJson(raiz + "/cubo/" + String((int)(d["de"] | 0)) + "/respuesta", r);
}

void alRecibirRespuesta(const String &json) {
  JsonDocument d;
  if (deserializeJson(d, json)) return;
  const int i = buscar(d["pid"] | "");
  if (i < 0 || !productos[i].ofertado) return;
  if (d["ok"] | false) {
    quitar(i);  // el sucesor ya lo tiene
  } else {
    Producto &p = productos[i];
    p.ofertado = false;
    p.reintento = millis() + PAUSA_REINTENTO;
    if (!p.bloqueadoDesde) p.bloqueadoDesde = millis();
    turno++;
  }
}

/* ---------- Ofrecer productos terminados ---------- */

void ofrecer() {
  if (!enMarcha || nSuc[cuboId] == 0) return;
  const uint32_t ahora = millis();
  for (uint8_t i = 0; i < nProductos; i++) {
    Producto &p = productos[i];
    if (p.ofertado && ahora - p.tOferta > ESPERA_RESPUESTA) {  // sin respuesta: se reintenta
      p.ofertado = false;
      if (!p.bloqueadoDesde) p.bloqueadoDesde = ahora;
      turno++;
    }
    if (!p.listo) { if (fifo()) break; continue; }
    if (p.ofertado || (int32_t)(ahora - p.reintento) < 0) { if (fifo()) break; continue; }

    // Siguiente sucesor activo, por turnos
    uint8_t destino = 255;
    for (uint8_t k = 0; k < nSuc[cuboId]; k++) {
      const uint8_t j = sucesores[cuboId][(turno + k) % nSuc[cuboId]];
      if (activo[j]) { destino = j; turno = (turno + k) % nSuc[cuboId]; break; }
    }
    if (destino == 255) return;

    JsonDocument doc;
    doc["de"] = cuboId;
    doc["pid"] = p.pid;
    doc["etapa"] = p.etapa;
    doc["edad"] = p.edad + (ahora - p.entrada);
    publicarJson(raiz + "/cubo/" + String(destino) + "/oferta", doc);
    p.ofertado = true;
    p.destino = destino;
    p.tOferta = ahora;
    if (fifo()) break;  // en cintas y almacén nadie adelanta al primero
  }
}

/* ---------- Estado que el propio cubo calcula ---------- */

const char *estadoLocal() {
  if (!tengoTopologia || !topologiaValida || !activo[cuboId]) return "CONFIG";
  if (!enMarcha) return "STOP";
  const uint32_t ahora = millis();
  for (uint8_t i = 0; i < nProductos; i++)
    if (productos[i].bloqueadoDesde && ahora - productos[i].bloqueadoDesde > AVISO_BLOQUEO) return "WARN";
  switch (cuboId) {
    case FEEDER: return "RUN";
    case OUTPUT_STATION: return ahora - ultimaSalida < 800 ? "RUN" : "WAIT";
    case PACKING: return loteRestante > 0 ? "RUN" : "WAIT";
    default: return nProductos ? "RUN" : "WAIT";
  }
}

String ultimoEstado;
uint32_t ultimaPublicacion = 0;

void publicarEstado() {
  const String e = estadoLocal();
  if (e == ultimoEstado && millis() - ultimaPublicacion < 3000) return;
  ultimoEstado = e;
  ultimaPublicacion = millis();
  JsonDocument doc;
  doc["e"] = e;
  doc["ocup"] = nProductos;
  doc["cap"] = capacidad();
  doc["activo"] = activo[cuboId];
  sellar(doc, false);
  publicarJson(base + "/estado", doc, true);
}
