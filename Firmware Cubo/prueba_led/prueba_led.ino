/*
  Prueba de montaje del cubo: encuentra en qué pin está conectado el LED y a qué velocidad responde.

  Recorre los GPIO libres de la SuperMini y, en cada uno, transmite rojo y luego blanco, primero a
  800 kHz y después a 400 kHz. Mira el LED y el Monitor Serie (115200): cuando el LED se encienda,
  anota el GPIO y la velocidad que decía el monitor en ese momento. Luego ponlos en cubo_estacion/config.h
  (LED_PIN y LED_KHZ) o, con el programa completo ya grabado, con los comandos "ledpin N" y "ledkhz N".

  Si el LED enciende pero el ROJO se ve verde (o los colores salen cambiados), su orden de colores
  no es RGB: en el programa completo usa el comando "ledorden GRB" (o BRG) y repite hasta que coincidan.

  Si no enciende en ningún pin:
   - Revisar la alimentación (5V), la tierra común (GND) y que el cable de datos (DI) no esté en el pin 3.3.
   - Si todo está bien, el WS2811 alimentado a 5 V puede no leer el "1" de 3,3 V del ESP32:
     ver "Si el LED no responde" en GUIA_ESTUDIANTES.md.

  Placa: "ESP32C3 Dev Module", USB CDC On Boot: Enabled. No necesita bibliotecas.
*/
#include <Arduino.h>

// Mismo controlador que cubo_estacion/led.h (copiado para que esta prueba sea una sola carpeta).
class LedWs2811 {
 public:
  bool begin(int pin, int khz, const char *orden, uint8_t brillo) {
    if (pin_ >= 0 && pin_ != pin) {
      rmtDeinit(pin_);
      pin_ = -1;
    }
    if (pin_ != pin && !rmtInit(pin, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000)) {
      Serial.printf("ERROR: no se pudo iniciar el LED en el GPIO %d\n", pin);
      return false;
    }
    pin_ = pin;
    khz_ = khz == 400 ? 400 : 800;
    brillo_ = brillo;
    strlen(orden) == 3 ? memcpy(orden_, orden, 3) : memcpy(orden_, "RGB", 3);
    return true;
  }

  void color(uint8_t r, uint8_t g, uint8_t b) {
    if (pin_ < 0) return;
    const uint8_t canales[3] = {r, g, b};
    const bool lento = khz_ == 400;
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

 private:
  int pin_ = -1;
  int khz_ = 800;
  char orden_[3] = {'R', 'G', 'B'};
  uint8_t brillo_ = 255;
  rmt_data_t datos_[24];
};

LedWs2811 led;

// GPIO libres de la SuperMini (sin 2, 8 y 9, que intervienen en el arranque, ni 18/19, que son el USB).
const int PINES[] = {4, 3, 5, 6, 7, 10, 20, 21, 1, 0};
const int VELOCIDADES[] = {800, 400};

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("Prueba de LED del cubo: barrido de pines y velocidades");
}

void loop() {
  for (int pin : PINES) {
    for (int khz : VELOCIDADES) {
      led.begin(pin, khz, "RGB", 120);
      Serial.printf("GPIO %d · %d kHz -> debe verse ROJO y luego BLANCO\n", pin, khz);
      led.color(255, 0, 0);
      delay(700);
      led.color(255, 255, 255);
      delay(700);
      led.color(0, 0, 0);
      delay(300);
    }
  }
  Serial.println("--- fin del barrido; se repite ---");
}
