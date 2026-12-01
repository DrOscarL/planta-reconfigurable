# Dashboard del gemelo digital

Prototipo web para visualizar una planta de hasta cinco estaciones y cubos de producto usando Three.js. Por ahora la escena y los estados son locales y simulados; no hay conexión a PLC, MQTT, OPC UA ni al detector de cámara.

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
- **Disposición de la planta**: matriz de 7 × 5 celdas que simula la detección por cámara. Selecciona un cubo y haz clic en una celda libre para moverlo; `Girar 90°` cambia su orientación; `Quitar` lo saca de la matriz (Feeder y Output son obligatorios) y los cubos sin colocar se añaden desde «Estaciones sin colocar». Cada cambio reconstruye la escena 3D, el grafo y reinicia la simulación. La disposición se recuerda en el navegador (`localStorage`); `Restablecer disposición` vuelve a la línea original.
- Arrastrar sobre la escena orbita la cámara; la rueda acerca o aleja.
- **Selector de modo** (encima de la escena): `Planta modular` (matriz editable, descrita arriba) o `Celda de clasificación`.

## Celda de clasificación

Reproduce el esquema «Celda Ciber-Física de Clasificación» (primera implementación): magazín → Cinta 1 con sensor de entrada, lector RFID, cámara + AprilTag y zona S_pick → brazo pick-and-place tipo SCARA (2 ejes + eje Z + pinza) → Cinta 2 con Zona A y Zona B.

- Cada cubo nace con un color (azul, rojo o verde), que «identifica» el RFID. Regla de clasificación, como en el esquema: **azul → Zona A, rojo → Zona B**; el esquema no asigna el verde, así que se reparte alternando A y B (`assignCube` en `src/cell.js`).
- El brazo toma el cubo en S_pick, lo gira hasta su zona y lo deja ahí; todo ocurre durante el tiempo de la estación S_pick, de modo que el brazo nunca atiende dos cubos a la vez.
- Es una simulación local: no hay lectura real de RFID, cámara ni sensores.

## Arquitectura

| Archivo | Responsabilidad |
| --- | --- |
| `src/topology.js` | Formato de la disposición, validación, grafo `G = (V, E)` y ruta de los cubos. Sin Three.js ni DOM. |
| `src/simulation.js` | Flujo: cada estación procesa un cubo a la vez, los cubos esperan en cola si la siguiente está ocupada y una cola prolongada marca la estación en ADVERTENCIA. Sin Three.js ni DOM. |
| `src/layout-editor.js` | Matriz interactiva. Solo entrega una disposición nueva; no conoce Three.js. |
| `src/cell.js` | Celda de clasificación: geometría, estaciones, regla por color y movimiento del cubo y del brazo. Sin Three.js ni DOM. |
| `src/cell-scene.js` | Dibuja la celda en 3D (cintas, sensores, cámara, brazo SCARA, zonas). |
| `src/main.js` | Dibuja la escena 3D, el panel y conecta todo lo anterior. |

## Formato de la disposición

Es el contrato que podrá entregar la detección por cámara:

```json
[
  { "type": "FEEDER",   "row": 2, "col": 1, "rotation": 0 },
  { "type": "CONVEYOR", "row": 2, "col": 2, "rotation": 0 },
  { "type": "PROCESS",  "row": 2, "col": 3, "rotation": 90 },
  { "type": "QUALITY",  "row": 2, "col": 4, "rotation": 0 },
  { "type": "OUTPUT",   "row": 2, "col": 5, "rotation": 0 }
]
```

- `type`: `FEEDER`, `CONVEYOR`, `PROCESS`, `QUALITY` u `OUTPUT` (una de cada una como máximo).
- `row`, `col`: celda de la matriz, desde 0 (5 filas, 7 columnas).
- `rotation`: orientación en grados (0, 90, 180 o 270).

Reglas para construir el proceso: el orden del flujo sigue el tipo de estación (Feeder → Conveyor → Process → Quality → Output); Feeder y Output son obligatorias; entre dos estaciones consecutivas el cubo viaja por una ruta en L (primero columnas, luego filas). La posición cambia la geometría de la planta, no el orden del flujo. Cada equipo (tolva, módulo de cinta, máquina con túnel, pórtico con monitor y portal de salida con cajas) se alinea solo con el tramo de cinta por el que llega el cubo; la orientación (`rotation`) decide hacia qué lado mira su frente (pantalla, monitor, tarima). Limitación actual: una ruta puede pasar por una celda ocupada por otra estación.

Desde la consola del navegador o desde una futura integración:

```js
plantTwin.applyTopology([{ type: 'FEEDER', row: 0, col: 0, rotation: 0 }, { type: 'OUTPUT', row: 3, col: 5, rotation: 0 }]);
plantTwin.getTopology(); // disposición vigente
```

`applyTopology` devuelve `{ ok, issues }` y no cambia nada si la disposición no es válida.

## Integración pendiente

El siguiente paso es reemplazar el generador local por el contrato que defina el proceso: por ejemplo, eventos con `stationId`, `status`, `cubeId` y marca de tiempo, transportados por WebSocket/MQTT o por el mecanismo elegido para el proyecto. La disposición que llegue de la cámara se entrega con `applyTopology`. OPC UA requeriría una pasarela, porque el navegador no lo habla directamente.
