# Usar HiveMQ Cloud como broker

HiveMQ Cloud es un broker MQTT en la nube con **usuario y clave**, que reemplaza al broker público de
EMQX (donde cualquiera puede leer los tópicos) y al Mosquitto local. Su plan gratuito alcanza para
ocho cubos, el detector y el navegador; conviene revisar sus límites vigentes de conexiones y tráfico
en la página de HiveMQ.

Los cubos, el detector, el emulador y el gemelo ya admiten cifrado TLS y usuario y clave: no hay que
cambiar código, solo configurar cada parte con los datos de tu clúster.

> **Las claves no van a GitHub.** Los datos de tu clúster (usuario y clave) solo se escriben en
> `secretos.h` (cubos) y en la línea de comandos o la barra del gemelo. Nunca en `config.h`, en un
> archivo del repositorio ni en una dirección web.

## 1. Crear el clúster (una sola vez, lo hace una persona del grupo)

1. Crear una cuenta en HiveMQ Cloud y un clúster gratuito (**Serverless**).
2. En la página del clúster, anotar la **dirección** (algo como `xxxxxxxxxxxxxxxx.s1.eu.hivemq.cloud`).
   Se llama `CLUSTER` en el resto de esta guía.
3. En **Access Management** crear dos usuarios, ambos con permiso de **publicar y suscribirse**:

   | Usuario | Lo usan |
   |---|---|
   | `cubos` | los ocho cubos, el detector y el emulador |
   | `gemelo` | el navegador (gemelo web) |

   Con un usuario por componente se puede revocar uno sin afectar a los demás. Compartir las claves
   solo con quien las necesita.

## 2. Valores para cada parte

| Parte | Dirección | Puerto | Cifrado |
|---|---|---|---|
| Cubos, detector y emulador | `CLUSTER` | `8883` | TLS |
| Gemelo (navegador) | `wss://CLUSTER:8884/mqtt` | `8884` | TLS (WebSocket) |

HiveMQ Cloud no acepta conexiones sin cifrar: el puerto `1883` y `MQTT_TLS 0` no sirven.

### Cubos

Copiar `Firmware Cubo/cubo_estacion/secretos.ejemplo.h` como `secretos.h` (en la misma carpeta) y
completarlo; ese archivo no se sube a GitHub:

```cpp
#define WIFI_SSID     "nombre-de-la-red"
#define WIFI_PASSWORD "clave-de-la-red"
#define MQTT_HOST     "CLUSTER"
#define MQTT_PORT     8883
#define MQTT_TLS      1
#define MQTT_USUARIO  "cubos"
#define MQTT_CLAVE    "la-clave-del-usuario-cubos"
```

La red WiFi debe tener salida a internet y ser de 2,4 GHz. El `PREFIJO` puede quedar en
`droscarl/planta`: en un broker propio nadie más comparte esos tópicos, pero debe ser el mismo en
todas las partes.

### Detector

```powershell
py -3.10 detector_apriltags.py --mqtt mqtts://CLUSTER:8883 --usuario cubos --families tag36h11
```

El detector pide la clave sin mostrarla (o la toma de la variable de entorno `PLANTA_MQTT_CLAVE`), de modo
que no queda escrita en la terminal ni en su historial.

### Emulador (cubos que faltan)

```powershell
py -3.10 Herramientas\emulador_cubos.py --broker mqtts://CLUSTER:8883 --usuario cubos --clave "la-clave" --ids 1 2 3 --camara
```

### Gemelo

Abrir el gemelo (desde GitHub Pages o desde la carpeta `Gemelo` con `py -3.10 -m http.server 8000`)
y, en la barra superior:

- **Broker**: `wss://CLUSTER:8884/mqtt`
- **Usuario**: `gemelo` · **Clave**: la del usuario `gemelo` (se escribe a mano; el navegador no la guarda)

También se puede compartir un enlace que ya trae el broker y el usuario, pero **sin la clave**:
`…/Gemelo/?broker=wss://CLUSTER:8884/mqtt&usuario=gemelo`

## 3. Comprobar que funciona

- En la consola de HiveMQ hay un **Web Client**: conectarlo con el usuario `gemelo` y suscribirse a
  `droscarl/planta/#`. Al encender un cubo debe aparecer `droscarl/planta/cubo/N/presencia` con
  `online`.
- En el gemelo, el indicador de la barra superior pasa a «MQTT conectado» y los puntos de
  «Estaciones» pasan a verde a medida que los cubos se conectan.
- Si un cubo parpadea en blanco sin conectar: revisar la red WiFi (2,4 GHz y con internet), el
  usuario y la clave, y que `MQTT_TLS` sea 1 y `MQTT_PORT` sea 8883.

## 4. Seguridad: lo que conviene saber

- Los cubos cifran la conexión, pero no verifican el certificado del servidor (`setInsecure`): una
  conexión interceptada por un tercero no se detectaría. Para el curso es aceptable; para producción
  habría que incluir el certificado raíz del broker en el programa.
- Si una clave se publica por error (por ejemplo en GitHub), hay que **cambiarla de inmediato** en
  Access Management: borrarla del historial de git no basta.
- Para volver al modo local sin internet, ver `mosquitto.conf` e `iniciar_demo.bat`.
