# Planta reconfigurable con cubos-estación

Proyecto desarrollado a partir del trabajo de Cinthia y Valeria ([KvFG-0812/Sistema-Cubos-CiberFisicos](https://github.com/KvFG-0812/Sistema-Cubos-CiberFisicos)), cuyo historial se conserva en este repositorio.

Repositorio del proyecto de automatización y gemelo digital: una planta reconfigurable en la que
cada cubo físico es una estación del proceso. La posición y la orientación de los cubos sobre la
matriz definen el proceso, y un gemelo digital lo simula y lo compara con un modelo matemático.

**Estudiantes:** empezar por la [Guía para conectar y probar los cubos](GUIA_ESTUDIANTES.md).

## Contenido

- **`Gemelo/`**: gemelo digital web (modos sombra y gemelo, 8 estaciones, mecanizado en paralelo, modelo de capacidad). Consulta su [README](Gemelo/README.md).
- **`Firmware Cubo/`**: programa de los cubos-estación (ESP32-C3 + LED WS2811); cada cubo ejecuta el proceso de su estación e intercambia productos virtuales con sus vecinos. Consulta su [README](Firmware%20Cubo/README.md).
- **`Detector Tags/`**: detector de AprilTags con calibración de la matriz; con `--mqtt` publica la disposición. Consulta su [README](Detector%20Tags/README.md).
- **`Integracion/`**: contrato de mensajes MQTT, configuración de Mosquitto y script de inicio de la demostración.
- **`Herramientas/emulador_cubos.py`**: emula los ocho cubos (con la misma lógica distribuida del firmware) y la cámara, para probar sin hardware.
- **`Dashboard/`**: prototipo web anterior (línea de cinco estaciones y celda de clasificación), sin cambios.
- **Archivos CAD y GIF**: diseños de la torre alimentadora y registros de sus pruebas mecánicas.

## Demostración

**Gemelo en la web:** https://droscarl.github.io/planta-reconfigurable/

```
Cámara + detector ─┐                         ┌─ Gemelo web (cualquier navegador)
                   ├──► Broker MQTT en la nube ◄┤
8 cubos (ESP32-C3) ─┘    (TLS, prefijo droscarl/planta)
```

1. Grabar los cubos con la red WiFi del laboratorio en `Firmware Cubo/cubo_estacion/config.h`.
2. En el notebook de la cámara: `cd "Detector Tags"` y `py -3.10 detector_apriltags.py --mqtt`.
3. Abrir el gemelo, pulsar **Conectar** y, con la dinámica **Planta de cubos (distribuida)**,
   pulsar **Iniciar**. Alternar entre **Sombra digital** y **Gemelo digital**.

Sin hardware: `py -3.10 Herramientas/emulador_cubos.py --camara`. Sin internet: ver
"Modo local" en el [README del gemelo](Gemelo/README.md).

## Requisitos principales

- Windows con Python 3.10 para el detector (Mosquitto solo para el modo local).
- Navegador moderno.
- Arduino IDE con soporte ESP32 para grabar los cubos.
- Autodesk Fusion para editar los archivos `.f3d`.
