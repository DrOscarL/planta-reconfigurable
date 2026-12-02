// El proceso que ejecuta este cubo. Cada sección corresponde a una estación: el mismo programa
// contiene los ocho procesos y el ID del cubo decide cuál corre.
//
// Los productos son virtuales: este cubo guarda los que tiene adentro, los procesa con sus
// parámetros y su propio reloj, y cuando están listos los ofrece a su sucesor (ver planta.h).
#pragma once
#include "topologia.h"

struct Producto {
  char pid[16];
  char etapa[12];          // crudo, mecanizado, aprobado, empacado
  uint32_t edad;           // ms acumulados en la planta antes de llegar a este cubo
  uint32_t entrada;        // millis() al entrar a este cubo
  int32_t restante;        // ms de proceso pendientes
  bool listo;              // terminó su proceso aquí
  bool ofertado;           // hay una oferta en curso
  uint8_t destino;
  uint32_t tOferta;
  uint32_t reintento;      // no volver a ofrecer antes de este instante
  uint32_t bloqueadoDesde; // 0 = no bloqueado
};

const uint8_t MAX_PRODUCTOS = 12;
Producto productos[MAX_PRODUCTOS];
uint8_t nProductos = 0;
uint32_t contadorPid = 0;
int32_t relojAlimentacion = 0;
int32_t loteRestante = 0;
uint32_t ultimaSalida = 0;

void publicarEvento(const char *t, const Producto &p, uint32_t edad = 0);  // en planta.h

float uniforme() { return (esp_random() + 0.5f) / 4294967296.0f; }

// Gamma(k, 1) por Marsaglia y Tsang, para tiempos de proceso con media y variación dadas.
float muestraGamma(float k) {
  if (k < 1) return muestraGamma(k + 1) * powf(uniforme(), 1.0f / k);
  const float d = k - 1.0f / 3, c = 1.0f / sqrtf(9 * d);
  for (;;) {
    float x, v;
    do {
      x = sqrtf(-2 * logf(uniforme())) * cosf(2 * PI * uniforme());
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    if (logf(uniforme()) < 0.5f * x * x + d - d * v + d * logf(v)) return d * v;
  }
}

void quitar(uint8_t i) {
  for (uint8_t k = i; k + 1 < nProductos; k++) productos[k] = productos[k + 1];
  nProductos--;
}

/* ---------- Capacidad y tiempo de proceso de cada estación ---------- */

uint8_t capacidad() {
  uint8_t c = 1;
  switch (cuboId) {
    case CONVEYOR: c = lroundf(param("cap")); break;  // productos en tránsito sobre la cinta
    case BUFFER: c = lroundf(param("K")); break;       // capacidad del almacén
    case PACKING: c = lroundf(param("n")); break;      // un lote
    case OUTPUT_STATION: c = MAX_PRODUCTOS; break;
  }
  return constrain(c, 1, MAX_PRODUCTOS);
}

int32_t duracionMs() {
  switch (cuboId) {
    case CONVEYOR: return param("tt") * 1000;
    case MACHINING_A:
    case MACHINING_B: {
      const float tp = param("tp"), cv = param("cv");
      return 1000 * (cv > 0 ? muestraGamma(1 / (cv * cv)) * tp * cv * cv : tp);
    }
    case QUALITY: return param("tq") * 1000;
    default: return 0;
  }
}

/* ---------- Avance del proceso durante dt milisegundos ---------- */

void procesar(uint32_t dt) {
  switch (cuboId) {
    // Estación 0 · Alimentación: crea un producto cada ta segundos si el anterior ya salió.
    case FEEDER: {
      relojAlimentacion += dt;
      if (relojAlimentacion >= param("ta") * 1000 && nProductos == 0) {
        Producto &p = productos[nProductos++];
        snprintf(p.pid, sizeof(p.pid), "%lX-%lu", (unsigned long)(esp_random() & 0xFFF), (unsigned long)++contadorPid);
        strcpy(p.etapa, "crudo");
        p.edad = 0;
        p.entrada = millis();
        p.restante = 0;
        p.listo = true;
        p.ofertado = false;
        p.reintento = 0;
        p.bloqueadoDesde = 0;
        relojAlimentacion = 0;
        publicarEvento("entra", p);
      }
      break;
    }

    // Estación 6 · Empaquetado: espera completar el lote de n productos y lo empaca en tk segundos.
    case PACKING: {
      bool algunoListo = false;
      for (uint8_t i = 0; i < nProductos; i++) algunoListo |= productos[i].listo;
      if (loteRestante > 0) {
        loteRestante -= dt;
        if (loteRestante <= 0)
          for (uint8_t i = 0; i < nProductos; i++) { productos[i].listo = true; strcpy(productos[i].etapa, "empacado"); }
      } else if (nProductos >= capacidad() && !algunoListo) {
        loteRestante = param("tk") * 1000;
      }
      break;
    }

    // Estación 7 · Salida: recibe y registra los productos al aceptarlos (planta.h).
    case OUTPUT_STATION: break;

    // Estaciones 1 a 5 · Transporte, Almacén, Mecanizado A y B, Inspección.
    default: {
      for (uint8_t i = 0; i < nProductos; i++) {
        Producto &p = productos[i];
        if (p.listo) continue;
        p.restante -= dt;
        if (p.restante > 0) continue;
        if (cuboId == QUALITY) {
          if (uniforme() < param("p")) {  // Estación 5 · Inspección: rechaza con probabilidad p
            publicarEvento("rechazo", p, p.edad + (millis() - p.entrada));
            quitar(i--);
            continue;
          }
          strcpy(p.etapa, "aprobado");
        }
        if (cuboId == MACHINING_A || cuboId == MACHINING_B) strcpy(p.etapa, "mecanizado");
        p.listo = true;
      }
    }
  }
}

void reiniciarProceso() {
  nProductos = 0;
  loteRestante = 0;
  relojAlimentacion = 0;
}
