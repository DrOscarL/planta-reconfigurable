// Controlador mínimo de un LED WS2811/WS2812 con el periférico RMT del ESP32.
//
// Sustituye a Adafruit NeoPixel: con el núcleo ESP32 3.x esa biblioteca ignora NEO_KHZ400 y siempre
// transmite a 800 kHz, de modo que un módulo WS2811 que necesita 400 kHz nunca respondería.
// Aquí la velocidad es real: 800 kHz (rápido) o 400 kHz (lento).
#pragma once
#include <Arduino.h>

class LedWs2811 {
 public:
  // pin: GPIO de datos · khz: 800 o 400 · orden: "RGB", "GRB", "BRG"... · brillo: 0 a 255
  bool begin(int pin, int khz, const char *orden, uint8_t brillo) {
    if (pin_ >= 0 && pin_ != pin) {
      rmtDeinit(pin_);
      pin_ = -1;
    }
    if (pin_ != pin && !rmtInit(pin, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000)) {  // 1 tick = 0,1 µs
      Serial.printf("ERROR: no se pudo iniciar el LED en el GPIO %d\n", pin);
      return false;
    }
    pin_ = pin;
    khz_ = khz == 400 ? 400 : 800;
    brillo_ = brillo;
    strlen(orden) == 3 ? memcpy(orden_, orden, 3) : memcpy(orden_, "RGB", 3);
    return true;
  }

  // Un solo píxel: el brillo y el orden de los colores se aplican aquí.
  void color(uint8_t r, uint8_t g, uint8_t b) {
    if (pin_ < 0) return;
    const uint8_t canales[3] = {r, g, b};
    const bool lento = khz_ == 400;
    // Duración de cada pulso, en ticks de 0,1 µs. 800 kHz: bit 1 = 0,8 µs alto + 0,4 bajo; bit 0 = 0,4 + 0,8.
    // 400 kHz: bit 1 = 1,2 µs alto + 1,3 bajo; bit 0 = 0,5 + 2,0.
    const uint16_t alto1 = lento ? 12 : 8, bajo1 = lento ? 13 : 4;
    const uint16_t alto0 = lento ? 5 : 4, bajo0 = lento ? 20 : 8;
    int i = 0;
    for (int c = 0; c < 3; c++) {
      const char letra = orden_[c];
      const uint8_t valor = canales[letra == 'R' ? 0 : letra == 'G' ? 1 : 2] * brillo_ / 255;
      for (int bit = 7; bit >= 0; bit--, i++) {
        const bool uno = valor & (1 << bit);
        datos_[i].level0 = 1;
        datos_[i].duration0 = uno ? alto1 : alto0;
        datos_[i].level1 = 0;
        datos_[i].duration1 = uno ? bajo1 : bajo0;
      }
    }
    rmtWrite(pin_, datos_, 24, RMT_WAIT_FOR_EVER);
  }

  int pin() const { return pin_; }
  int khz() const { return khz_; }

 private:
  int pin_ = -1;
  int khz_ = 800;
  char orden_[3] = {'R', 'G', 'B'};
  uint8_t brillo_ = 255;
  rmt_data_t datos_[24];
};
