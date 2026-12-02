/*
  Prueba de montaje del cubo: verifica el LED WS2811 antes de grabar el firmware completo.

  Muestra rojo, verde, azul y blanco, un segundo cada uno, y lo informa por el Monitor Serie (115200).
  - Si el LED no enciende: revisar alimentación, tierra común y el pin de datos (LED_PIN).
  - Si los colores salen en otro orden (por ejemplo dice "ROJO" y se ve verde), cambiar LED_ORDEN
    aquí y en cubo_estacion/config.h hasta que coincidan.

  Biblioteca: Adafruit NeoPixel. Placa: "ESP32C3 Dev Module", USB CDC On Boot: Enabled.
*/
#include <Adafruit_NeoPixel.h>

#define LED_PIN       4          // GPIO de datos (el mismo de config.h)
#define LED_ORDEN     NEO_RGB    // probar NEO_BRG o NEO_GRB si los colores no coinciden
#define LED_VELOCIDAD NEO_KHZ800 // algunos WS2811 antiguos usan NEO_KHZ400

Adafruit_NeoPixel led(1, LED_PIN, LED_ORDEN + LED_VELOCIDAD);

struct Color { const char *nombre; uint8_t r, g, b; };
const Color COLORES[] = {{"ROJO", 255, 0, 0}, {"VERDE", 0, 255, 0}, {"AZUL", 0, 0, 255}, {"BLANCO", 255, 255, 255}};

void setup() {
  Serial.begin(115200);
  led.begin();
  led.setBrightness(120);
  delay(500);
  Serial.println("Prueba de LED del cubo");
}

void loop() {
  for (const Color &c : COLORES) {
    Serial.printf("Debe verse: %s\n", c.nombre);
    led.setPixelColor(0, led.Color(c.r, c.g, c.b));
    led.show();
    delay(1000);
  }
}
