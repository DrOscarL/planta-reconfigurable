# Dashboard del gemelo digital

Prototipo web para visualizar una línea de cinco estaciones y cubos de producto usando Three.js. Por ahora la escena y los estados son locales y simulados; no hay conexión a PLC, MQTT, OPC UA ni al detector de cámara.

## Ejecutar en Windows

Abre PowerShell en esta carpeta y ejecuta:

```powershell
py -m http.server 8000
```

Luego abre <http://localhost:8000>. Three.js y OrbitControls se cargan desde jsDelivr, por lo que el navegador requiere conexión a internet.

## Controles

- **Iniciar simulación**: mueve cubos por la línea y cambia el estado de estaciones.
- **Pausar simulación**: congela el flujo.
- **Reiniciar**: limpia la simulación y vuelve a los contadores iniciales.
- Arrastrar sobre la escena orbita la cámara; la rueda acerca o aleja.

## Integración pendiente

La visualización ya concentra los estados en `STATIONS` y las funciones `setStationStatus`, `createProduct` y `updateProducts` dentro de `src/main.js`. El siguiente paso es reemplazar el generador local por el contrato que defina el proceso: por ejemplo, eventos con `stationId`, `status`, `cubeId` y marca de tiempo, transportados por WebSocket/MQTT o por el mecanismo elegido para el proyecto.
