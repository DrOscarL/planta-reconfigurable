# Contrato de mensajes MQTT

Este documento fija cómo se comunican las cuatro partes del sistema. Cualquier componente
nuevo (por ejemplo PLCnext) debe respetar estos tópicos y formatos.

```
 Cámara + detector ──planta/topologia──►  Broker MQTT  ◄──── estado, eventos, params ──── Cubos (ESP32-C3)
                                              │  ▲              oferta ⇄ respuesta entre cubos   ▲
                                              ▼  │                                            │
                                         Gemelo web  ── control, modo, config/set, localizar ──┘
```

- **Broker**: por defecto en la nube, `broker.emqx.io`, con TLS: puerto `8883` para cubos,
  detector y emulador, y `wss://broker.emqx.io:8084/mqtt` para el navegador. Para el curso se
  recomienda **HiveMQ Cloud** (con usuario y clave; ver `HIVEMQ.md`). Como respaldo sin
  internet, Mosquitto en el notebook (`1883` y `ws://…:9001`, ver `mosquitto.conf`).
- **Prefijo**: todos los tópicos cuelgan de una raíz común, por defecto `droscarl/planta`. En este
  documento se escribe `planta/…` por brevedad: el tópico real es `droscarl/planta/…`.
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

## Ejecución distribuida

Cada cubo **ejecuta el proceso de su estación**: genera, transforma, inspecciona o empaca los
productos virtuales con sus propios parámetros y su propio reloj, y decide su estado. Con la
topología publicada por la cámara, cada cubo calcula el grafo completo y sabe quiénes son sus
sucesores. Los productos pasan de un cubo a otro mediante una oferta con respuesta, de modo que
un cubo nunca supera su capacidad:

```
 cubo i (producto terminado)                     cubo j (sucesor)
   ── planta/cubo/j/oferta {"de":i,"pid":"F-12","edad":8350,"etapa":"mecanizado"} ──►
   ◄── planta/cubo/i/respuesta {"de":j,"pid":"F-12","ok":true} ──  (o "ok":false si está lleno)
```

Si la respuesta no llega en 0,8 s, el cubo i reintenta (con otro sucesor si tiene varios). El
cubo j ignora ofertas repetidas del mismo producto. `edad` es el tiempo acumulado del producto en
la planta, en milisegundos, medido por los relojes de los cubos.

El gemelo **observa** la planta a partir de los eventos y estados que publican los cubos, y en
paralelo calcula el modelo. La diferencia entre ambos (e<sub>TH</sub>) incluye ahora los efectos reales
de la red: retardos, reintentos y relojes independientes.

## Tópicos

| Tópico | Publica | Retenido | Contenido |
|---|---|---|---|
| `planta/topologia` | detector | sí | disposición detectada (ver abajo) |
| `planta/modo` | gemelo | sí | `sombra` o `gemelo` |
| `planta/control` | gemelo | sí | `marcha` o `pausa` |
| `planta/control/reiniciar` | gemelo | no | vacío; cada cubo descarta sus productos |
| `planta/cubo/{id}/presencia` | cubo (y su testamento LWT) | sí | `online` u `offline` |
| `planta/cubo/{id}/info` | cubo | sí | `{"id":3,"type":"MACHINING_A","fw":"2.0.0","ip":"192.168.1.20","rssi":-58}` |
| `planta/cubo/{id}/params` | cubo | sí | parámetros vigentes, p. ej. `{"tp":5.0,"cv":0.2}` |
| `planta/cubo/{id}/config/set` | gemelo | no | cambio parcial, p. ej. `{"tp":6.5}` (solo modo gemelo) |
| `planta/cubo/{id}/estado` | cubo | sí | `{"e":"RUN","ocup":1,"cap":1,"activo":true}` al cambiar y cada 3 s |
| `planta/cubo/{id}/evento` | cubo | no | `{"t":"entra","pid":"F-12","etapa":"crudo"}`, `{"t":"completa","pid":..,"edad":41230}`, `{"t":"rechazo",..}` |
| `planta/cubo/{id}/oferta` | cubo antecesor | no | producto ofrecido (ver arriba) |
| `planta/cubo/{id}/respuesta` | cubo sucesor | no | aceptación o rechazo de la oferta |
| `planta/cubo/{id}/localizar` | gemelo | no | vacío; el cubo destella 3 s (solo modo gemelo) |
| `planta/gemelo/kpi` | gemelo | no | indicadores cada 1 s (ver abajo) |

Estados (`e`): `RUN` procesando, `WAIT` sin trabajo o esperando completar lote, `WARN` producto
terminado bloqueado más de 1,5 s, `CONFIG` el cubo no está en un camino de Alimentación a Salida,
`STOP` planta en pausa.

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
  "rechazos": 3, "salidas": 42, "cuello": "MACHINING_A", "fuente": "planta" }
```

`th` y `th_pred` están en productos por minuto; `w` en segundos.

## Modos de operación

| | Sombra digital | Gemelo digital |
|---|---|---|
| Físico → digital | automático: topología, estados, eventos y parámetros | automático |
| Digital → físico | solo marcha y pausa (operación) | además: parámetros y localizar |
| Parámetros | solo lectura en el gemelo | editables; el cubo los guarda y confirma |

En ambos modos el LED muestra el estado que el propio cubo calcula. En modo gemelo, un cambio de
parámetro **solo se aplica cuando el cubo lo confirma** publicando de nuevo `params`.

## Colores del LED

| Situación | Color |
|---|---|
| Conectando a WiFi o MQTT | blanco parpadeando |
| `RUN` | color del tipo, pulsando |
| `WAIT` | amarillo tenue fijo |
| `WARN` | amarillo parpadeando |
| `FAULT` | rojo parpadeando |
| `CONFIG` (estación fuera del flujo o sin topología) | ámbar parpadeo rápido |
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
