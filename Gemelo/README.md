# Gemelo digital de la planta reconfigurable

Página web que une la cámara, los ocho cubos-estación y una simulación de productos virtuales.
El proceso se define por la posición y la orientación de los cubos sobre la matriz, y el gemelo
compara lo que ocurre con lo que predice el modelo matemático de capacidad.

Funciona sin internet: Three.js y mqtt.js están incluidos en `vendor/`.

## Puesta en marcha (Windows)

1. Instalar Mosquitto (<https://mosquitto.org/download/>) y Python 3.10.
2. Doble clic en `Integracion/iniciar_demo.bat`. Levanta el broker con `Integracion/mosquitto.conf`,
   un servidor web en el puerto 8000 y abre el navegador.
3. En la página, pulsar **Conectar** (broker `ws://localhost:9001`).
4. Encender los cubos, o en su lugar ejecutar el emulador (ver abajo).
5. Ejecutar el detector con `--mqtt localhost` para que la cámara publique la disposición.

Sin cubos ni cámara la página también funciona: usa los parámetros por defecto y la
**Disposición manual** (panel inferior).

```powershell
# Emulador de los 8 cubos y de la cámara (para probar sin hardware)
py -3.10 -m pip install paho-mqtt
py -3.10 ..\Herramientas\emulador_cubos.py --broker localhost --camara
```

## Qué muestra

| Zona | Contenido |
|---|---|
| Vista 3D | Cada cubo aparece como el equipo del proceso que representa: tolva, cinta, estantería, centro de mecanizado, pórtico de inspección, encajonadora y despacho. Bajo cada equipo queda la huella del cubo con una franja de color en su frente; la luz de su torre de señalización replica el LED del cubo físico. Las cintas siguen el grafo y los productos cambian de color según su etapa. |
| Modelo frente a gemelo | Throughput medido en régimen, throughput del modelo, cuello de botella, discrepancia e<sub>TH</sub> y verificación de la ley de Little (L ≈ λ·W). |
| Estaciones | Posición, conexión del cubo (punto verde o rojo), estado y parámetros. |
| Grafo | Aristas, orden del flujo y problemas de la configuración. |

## Dinámica: planta distribuida o simulación

- **Planta de cubos (distribuida).** Cada cubo ejecuta su proceso y se pasa los productos con sus
  vecinos. El gemelo **observa**: reconstruye los productos a partir de los eventos de los cubos,
  toma el estado que cada cubo calcula y mide el throughput real. Iniciar, Pausar y Reiniciar se
  envían a la planta (`planta/control`). Corre en tiempo real.
- **Simulación en el gemelo.** Respaldo sin hardware: el gemelo simula la planta por sí mismo, con
  la velocidad elegida. No mueve los cubos.

## Modos

- **Sombra digital.** Lo físico actualiza lo digital de forma automática: disposición desde la
  cámara; presencia, parámetros, estados y productos desde los cubos. El gemelo no modifica la
  planta: los parámetros son de solo lectura.
- **Gemelo digital.** Además, lo digital actúa sobre lo físico: los parámetros editados se envían
  al cubo, que los guarda y los confirma, y el botón Localizar hace destellar el cubo. El gemelo
  **solo aplica el valor cuando el cubo lo confirma**; si el cubo no está conectado, el cambio queda
  solo en el gemelo y se indica en Eventos.

En ambos modos el LED de cada cubo muestra el estado que el propio cubo calcula. El modo se publica
retenido en `planta/modo`, de modo que los cubos que se conectan tarde lo reciben.

## Reglas del proceso

- Arista (i, j) si la estación j ocupa una celda de salida de i: `p_j = p_i + d_k(θ_i)`.
- Todas las estaciones salen por su frente, salvo el **almacén intermedio**, que reparte en diagonal
  hacia adelante a la izquierda y a la derecha. Así se montan los dos mecanizados en paralelo.
- Participan del flujo solo las estaciones que están en algún camino de Alimentación a Salida. Las
  demás aparecen en gris y, en modo gemelo, su LED parpadea en ámbar (`CONFIG`).

## Modelo

Capacidad de cada estación (productos/s): Alimentación λ = 1/t<sub>a</sub>, Transporte cap/t<sub>t</sub>,
Mecanizado 1/t<sub>p</sub>, Inspección 1/t<sub>q</sub>, Empaquetado n/t<sub>k</sub>. El throughput máximo es
el flujo máximo del grafo con capacidad en los nodos, multiplicado por (1 − p) por los rechazos. El
corte mínimo identifica el cuello de botella; en paralelo, las capacidades se suman.

Con la planta distribuida, la discrepancia e<sub>TH</sub> incluye además los efectos reales de la red
(oferta y respuesta por MQTT, reintentos, relojes independientes). Con los valores por defecto la
planta emulada entrega cerca de 20,4 productos/min frente a 21,6 del modelo; si se acortan mucho
los tiempos de proceso, el peso de la comunicación crece y la discrepancia aumenta.

La simulación mide el throughput en régimen (descarta los primeros 30 s y reinicia la medición en
cada cambio de parámetro). Los tiempos de mecanizado siguen una distribución gamma con media t<sub>p</sub>
y coeficiente de variación `cv`. Con variabilidad y bloqueos, el throughput real queda bajo el límite
del modelo: esa diferencia es el objeto de estudio.

## Experimentos sugeridos para la clase

| Ensayo | Cambio | Qué se espera |
|---|---|---|
| Línea base | valores por defecto | TH ≈ 21,6 productos/min; cuello en los dos mecanizados |
| Paralelo | retirar el Mecanizado B de la matriz | la capacidad de mecanizado cae a la mitad (≈ 10,8 productos/min) |
| Desbalance | t<sub>p</sub> del Mecanizado A = 10 s | TH ≈ 16,2; el almacén reparte de forma desigual |
| Variabilidad | `cv` = 1 en ambos mecanizados | el modelo no cambia (21,6), pero el TH medido baja (≈ 19,5) por bloqueos y esperas |
| Inspección lenta | t<sub>q</sub> = 3 s | el cuello pasa a Inspección (TH ≈ 18); los mecanizados quedan en WARN por bloqueo |
| Demanda | t<sub>a</sub> = 4 s | el cuello pasa a ser la Alimentación |
| Configuración | girar un mecanizado | queda fuera del flujo y su LED parpadea en ámbar |

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `src/estaciones.js` | Catálogo de las 8 estaciones, parámetros y disposición inicial |
| `src/grafo.js` | Grafo desde la disposición, validación y orden topológico |
| `src/modelo.js` | Capacidad, flujo máximo y cuello de botella |
| `src/simulacion.js` | Simulación de productos virtuales e indicadores en régimen (respaldo) |
| `src/observador.js` | Reconstruye la planta distribuida desde los eventos de los cubos y mide sus indicadores |
| `src/enlace.js` | Tópicos MQTT (ver `Integracion/CONTRATO_MQTT.md`) |
| `src/equipos.js` | Modelo 3D de cada equipo (avatar virtual del cubo) y sus animaciones |
| `src/escena.js` | Vista 3D: matriz, equipos, cintas y productos |
| `src/main.js` | Interfaz y unión de todo lo anterior |
| `pruebas/pruebas.mjs` | Pruebas sin navegador: `node pruebas/pruebas.mjs` |

Desde la consola del navegador: `gemelo.predecir()`, `gemelo.aplicarDisposicion([...], 'manual')`.

El prototipo anterior de las estudiantes sigue en `Dashboard/` sin cambios.
