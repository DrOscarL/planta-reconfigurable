# Contrato de mensajes MQTT

Este documento fija cómo se comunican las cuatro partes del sistema. Cualquier componente
nuevo (por ejemplo PLCnext) debe respetar estos tópicos y formatos.

```
 Cámara + detector ──planta/topologia──►  Broker MQTT  ◄──presencia, params── Cubos (ESP32-C3)
                                              │  ▲                              ▲
                               topología,     │  │  estado, config/set,         │
                               presencia,     ▼  │  localizar, modo             │
                               params      Gemelo web (maestro) ────────────────┘
```

- **Broker**: Mosquitto en el notebook de la demostración. Puerto `1883` (TCP) para el
  detector y los cubos, y `9001` (WebSocket) para el navegador. Ver `mosquitto.conf`.
- **Codificación**: texto UTF-8. Los mensajes con estructura son JSON.
- **Índices**: fila y columna parten en 0. La celda (0, 0) es la esquina superior izquierda.

## Estaciones

El ID del AprilTag pegado en la tapa es el ID del cubo, y define su tipo.

| ID | Tipo (`type`) | Nombre | Parámetros (valores por defecto) | Salidas según orientación |
|---|---|---|---|---|
| 0 | `FEEDER` | Alimentación | `ta` = 2,0 s (intervalo entre llegadas) | frente |
| 1 | `CONVEYOR` | Transporte | `tt` = 1,0 s (tránsito), `cap` = 3 | frente |
| 2 | `BUFFER` | Almacén intermedio | `K` = 4 (capacidad) | diagonal frente-izquierda y frente-derecha |
| 3 | `MACHINING_A` | Mecanizado A | `tp` = 5,0 s, `cv` = 0,2 | frente |
| 4 | `MACHINING_B` | Mecanizado B | `tp` = 5,0 s, `cv` = 0,2 | frente |
| 5 | `QUALITY` | Inspección | `tq` = 1,5 s, `p` = 0,10 (prob. de rechazo) | frente (aprobados) |
| 6 | `PACKING` | Empaquetado | `n` = 3 (lote), `tk` = 2,0 s | frente |
| 7 | `OUTPUT` | Salida | (ninguno) | ninguna |

`cv` es el coeficiente de variación del tiempo de mecanizado (0 = determinista).

### Orientación y conexiones

`rotation` indica hacia dónde mira el **frente** del cubo, que es el borde inferior del tag
impreso: `0` = hacia abajo (fila + 1), `90` = derecha (columna + 1), `180` = arriba
(fila − 1), `270` = izquierda (columna − 1). Es la misma convención del detector.

Existe la arista (i, j) si la estación j ocupa una de las celdas de salida de i:

    p_j = p_i + d_k(θ_i),   para algún d_k ∈ D(τ_i)

donde `D(τ)` es el conjunto de salidas del tipo (tabla anterior). El almacén intermedio es el
único que reparte hacia dos celdas, lo que permite montar dos mecanizados en paralelo.

## Tópicos

| Tópico | Publica | Retenido | Contenido |
|---|---|---|---|
| `planta/topologia` | detector | sí | disposición detectada (ver abajo) |
| `planta/modo` | gemelo | sí | `sombra` o `gemelo` |
| `planta/cubo/{id}/presencia` | cubo (y su testamento LWT) | sí | `online` u `offline` |
| `planta/cubo/{id}/info` | cubo | sí | `{"id":3,"type":"MACHINING_A","fw":"1.0.0","ip":"192.168.1.20","rssi":-58}` |
| `planta/cubo/{id}/params` | cubo | sí | parámetros vigentes, p. ej. `{"tp":5.0,"cv":0.2}` |
| `planta/cubo/{id}/config/set` | gemelo | no | cambio parcial, p. ej. `{"tp":6.5}` |
| `planta/cubo/{id}/estado` | gemelo | no | `RUN`, `WAIT`, `WARN`, `FAULT`, `STOP` o `CONFIG` |
| `planta/cubo/{id}/localizar` | gemelo | no | vacío; el cubo destella 3 s |
| `planta/gemelo/kpi` | gemelo | no | indicadores cada 1 s (ver abajo) |

### `planta/topologia`

```json
{
  "fuente": "camara",
  "t": 1733150000.25,
  "estaciones": [
    { "id": 0, "row": 2, "col": 0, "rotation": 90 },
    { "id": 1, "row": 2, "col": 1, "rotation": 90 }
  ]
}
```

El detector publica solo cuando la disposición cambia y se mantiene igual durante
0,8 s, para no inundar el broker con lecturas intermedias mientras alguien mueve un cubo.

### `planta/gemelo/kpi`

```json
{ "th": 21.4, "th_pred": 21.6, "e_th": 0.009, "wip": 6.1, "w": 17.2,
  "rechazos": 3, "salidas": 42, "cuello": "MACHINING_A" }
```

`th` y `th_pred` están en productos por minuto; `w` en segundos.

## Modos de operación

| | Sombra digital | Gemelo digital |
|---|---|---|
| Físico → digital | automático: topología, presencia y parámetros | automático |
| Digital → físico | manual (no se envía nada a los cubos) | automático: estado en el LED, parámetros y localizar |
| LED del cubo | color fijo del tipo de estación | color del estado de su estación |
| Parámetros | solo lectura en el gemelo | editables desde el gemelo; el cubo los guarda y confirma |

En modo gemelo, un cambio de parámetro **solo se aplica cuando el cubo lo confirma**
publicando de nuevo `params`. Si el cubo está desconectado, el cambio no se aplica.

## Colores del LED

| Situación | Color |
|---|---|
| Conectando a WiFi o MQTT | blanco parpadeando |
| Modo sombra | color del tipo, fijo y tenue |
| `RUN` | color del tipo, pulsando |
| `WAIT` | amarillo tenue fijo |
| `WARN` | amarillo parpadeando |
| `FAULT` | rojo parpadeando |
| `CONFIG` (estación sin conexión válida en el grafo) | ámbar parpadeo rápido |
| `STOP` | blanco muy tenue |
| Localizar | destellos blancos durante 3 s |

| Tipo | Color |
|---|---|
| Alimentación | azul |
| Transporte | amarillo anaranjado |
| Almacén | cian |
| Mecanizado A y B | violeta |
| Inspección | verde |
| Empaquetado | café anaranjado |
| Salida | rosado |
