# Laboratorio web: maestro y grupos

Todo funciona en el navegador, publicado en GitHub Pages. No hace falta Python.

| Página | Quién | Para qué |
|---|---|---|
| `Gemelo/maestro.html` | Profesor, en el PC con la cámara | Detector de AprilTags (sin calibración), operación de la planta física y cola de experimentos |
| `Gemelo/grupo.html` | Cada grupo (G1 a Gn; el número se fija en la página del maestro) | Ver la planta física, planta virtual propia, enviar experimentos, predecir y descargar históricos |
| `Gemelo/` | Cualquiera | El gemelo original, sin roles |

La dirección del broker no está escrita en el código: va en el link, con `?broker=`.

```
https://droscarl.github.io/planta-reconfigurable/?broker=wss://CLUSTER.s1.eu.hivemq.cloud:8884/mqtt
```

## Cámara sin grilla

El detector web no necesita calibración. La grilla se deduce de los propios cubos:
- la dirección de filas y columnas sale de los bordes de los tags;
- el tamaño de celda, de la distancia entre cubos vecinos;
- cada cubo va a la celda entera más cercana.

Basta con poner los cubos juntos y alineados entre sí, en cualquier parte de la mesa, con la cámara cenital. Si un cubo queda a más de 0,3 celdas de su posición ideal, su celda se dibuja en naranja como aviso. Si dos cubos caen en la misma celda, la disposición no se publica.

## Usuarios en HiveMQ Cloud

El plan Serverless asigna un permiso por credencial, con un filtro de tópico.

| Usuario | Permiso | Filtro | Lo usa |
|---|---|---|---|
| `cubos` | Publish and Subscribe | `#` | cubos y página del maestro |
| `ver-planta` | Subscribe Only | `droscarl/planta/#` | página de los grupos (lectura) |
| `publicar-grupos` | Publish Only | `droscarl/planta/grupos/#` | página de los grupos (envíos) |

`ver-planta` y `publicar-grupos` llevan la misma clave, que es la clave del curso. Con estos permisos ningún estudiante puede publicar en los tópicos de los cubos. (Otros nombres de usuario se indican en el link con `&ver=...&publicar=...`.) Para comprobarlo, en el Web Client de HiveMQ conéctate como `publicar-grupos` y publica en `droscarl/planta/control`: el broker debe rechazarlo.

## Flujo de un experimento

1. El grupo prepara los parámetros en su planta virtual y envía el experimento con su predicción de throughput (`grupos/Gk/experimento`).
2. El maestro lo aprueba o lo rechaza. Con «Ejecución automática» activa, los aprobados se ejecutan en orden:
   1. modo gemelo;
   2. pausa y reinicio;
   3. parámetros a los 8 cubos, que confirman;
   4. marcha durante la duración pedida;
   5. pausa.
3. Mientras está pendiente o aprobado, los otros grupos envían sus predicciones (`grupos/Gk/prediccion`).
4. Al terminar, el maestro publica el resultado en `laboratorio/cola` y los datos completos en `laboratorio/corrida/<id>`. Ambos van retenidos, así que quien entra tarde también los recibe.

El resultado se calcula con los eventos registrados y sus marcas de tiempo:
- TH se mide después de 30 s de calentamiento.
- WIP es el número promedio de productos en proceso.
- W es el tiempo promedio en el sistema.

Cada corrida se descarga en cuatro CSV:
- eventos de cada producto;
- serie de salidas, rechazos y WIP cada 2 s;
- estados de los cubos;
- parámetros.

## Recomendaciones para la clase

- La página del maestro debe quedar en una ventana propia y visible, no minimizada ni en una pestaña de fondo. Los navegadores frenan los temporizadores de las pestañas ocultas, y eso detiene el detector y retrasa el fin de las corridas.
- La disposición física queda fija durante la sesión. Los experimentos cambian parámetros, no la disposición.
- Conexiones: cada estudiante usa 2 (lectura y envío). 30 estudiantes, más 8 cubos y el maestro, son unas 70, bajo el límite de 100 del plan gratuito. Hay que pedir que usen una sola pestaña.
