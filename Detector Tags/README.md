# Detector de AprilTags con camara

Detecta simultaneamente estas nueve familias predefinidas:

- `tag16h5`
- `tag25h9`
- `tag36h10`
- `tag36h11`
- `tagCircle21h7`
- `tagCircle49h12`
- `tagCustom48h12`
- `tagStandard41h12`
- `tagStandard52h13`

En la imagen se muestra la familia, el ID, el proceso asignado y el tamano
aparente en pixeles. Con `--mqtt` publica ademas la disposicion de los cubos
para el gemelo digital (ver mas abajo). No necesita conocer el
tamano fisico de la etiqueta. Una etiqueta demasiado pequena, borrosa, tapada o
sin margen blanco suficiente puede no ser detectable.

## Procesos asignados por ID

El ID del tag es el ID del cubo y define su estacion
(`Integracion/CONTRATO_MQTT.md`):

| ID | Estacion |
| --- | --- |
| 0 | Alimentacion |
| 1 | Transporte |
| 2 | Almacen intermedio |
| 3 | Mecanizado A |
| 4 | Mecanizado B |
| 5 | Inspeccion |
| 6 | Empaquetado |
| 7 | Salida |

Los demas IDs se detectan y aparecen como `Sin asignar`.

## Publicar la disposicion para el gemelo digital

```powershell
py -3.10 -m pip install -r requirements.txt
py -3.10 detector_apriltags.py --mqtt --families tag36h11
```

`--mqtt` sin valor usa el broker en la nube `mqtts://broker.emqx.io:8883` y el prefijo
`droscarl/planta`, los mismos de los cubos y del gemelo web. Otras opciones: `--mqtt
mqtt://localhost:1883` (modo local), `--usuario`, `--clave` y `--prefijo`.

Con un broker que pide usuario y clave (HiveMQ Cloud, ver `Integracion/HIVEMQ.md`), usa solo `--usuario`:
el detector **pide la clave sin mostrarla** y asi no queda en el historial de la terminal. Tambien se
puede dejar en la variable de entorno `PLANTA_MQTT_CLAVE`.

```powershell
py -3.10 detector_apriltags.py --mqtt mqtts://CLUSTER:8883 --usuario cubos --families tag36h11
```

## Prueba de punta a punta con la camara cenital

1. **Camara fija y cenital**, con el tablero completo a la vista y luz pareja (sin reflejos sobre los tags).
   Cierra cualquier otra ventana del detector: dos programas no pueden usar la misma camara.
2. **Identifica la familia de los tags**: ejecuta `py -3.10 detector_apriltags.py` sin opciones; cada
   etiqueta muestra su familia (`tag36h11`, etc.). Despues usa `--families` con esa familia.
3. **Calibra la matriz** (seccion «Calibracion de la matriz»). Comprueba que la cuadricula amarilla
   coincida con las celdas del tablero.
4. **Verifica las lecturas antes de publicar**: pon un cubo en una celda conocida y comprueba que la
   etiqueta diga esa fila y columna (la celda de arriba a la izquierda es fila 1, columna 1) y que el
   giro sea correcto: un tag que se lee derecho da 0 y cada giro antihorario del cubo suma 90.
5. **Publica**: ejecuta el comando de arriba con tu clave de HiveMQ. La barra superior debe decir
   `MQTT: conectado`.
6. **Mira el gemelo** (con el usuario `gemelo`): debe decir «Nueva disposicion recibida desde la camara»
   y mostrar los cubos en sus celdas, con su orientacion. Cada cubo debe mostrar `sucesores` mayor que
   0 al escribir `info` en su Monitor Serie (la Salida muestra 0).
7. **Mueve y gira un cubo**: el gemelo debe actualizarse unos 0,8 s despues de que lo sueltes. Si un cubo
   queda fuera del camino de Alimentacion a Salida, su LED parpadea en ambar.

Con la matriz calibrada, el detector publica en `droscarl/planta/topologia` (mensaje retenido) la lista
de cubos 0 a 7 que estan dentro de la matriz, con fila y columna **desde 0** y su giro. Solo
publica cuando la disposicion cambia y se mantiene igual 0,8 s. La barra superior indica si la
conexion MQTT esta activa. Conviene indicar con `--families` la familia de los tags de los cubos:
buscar las nueve familias baja los FPS y aumenta el riesgo de lecturas falsas.

## Uso facil en Windows

1. Ejecuta `instalar_dependencias.bat` una sola vez.
2. Ejecuta `iniciar_detector.bat`.
3. Presiona `Q` o `Esc` para cerrar la ventana.

## Uso desde VS Code o PowerShell

```powershell
py -3.10 -m pip install -r requirements.txt
py -3.10 detector_apriltags.py
```

Si la camara correcta no es la numero 0:

```powershell
py -3.10 detector_apriltags.py --camera 1
```

Para detectar una lista menor de familias y obtener mas velocidad:

```powershell
py -3.10 detector_apriltags.py --families tag36h11 tagStandard41h12
```

Para ver todos los argumentos disponibles:

```powershell
py -3.10 detector_apriltags.py --help
```

## Calibracion de la matriz

Para saber en que celda esta cada cubo hay que calibrar la matriz una vez. Solo
se repite si mueves la camara o el tablero.

1. Ejecuta el detector. Si no hay calibracion guardada (o la guardada no es valida), la pide al
   iniciar; tambien se puede con `--calibrar` o pulsando `C` durante la deteccion.
   **Las teclas solo llegan si la ventana del video esta en primer plano: haz clic sobre ella antes
   de pulsar `C`, `ESPACIO`, `Enter`, etc.** Si tienes el cursor en la terminal o en VS Code, no pasa nada.
2. Deja el tablero a la vista y sin tapar. Pulsa `ESPACIO` para congelar la imagen.
3. Haz clic en las cuatro esquinas del borde exterior de la matriz, **en el sentido de las agujas del
   reloj**, empezando por la esquina que sera la celda fila 1, columna 1: arriba-izquierda,
   arriba-derecha, abajo-derecha, abajo-izquierda (cada punto muestra su nombre). La primera arista
   (de la esquina 1 a la 2) corre a lo largo de las **columnas**, y la segunda a lo largo de las
   **filas**. `Retroceso` quita el ultimo punto. Si las marcas en sentido antihorario, el detector
   lo rechaza (solo se admite con `--espejo`, para camaras que espejan la imagen).
4. Revisa que la cuadricula amarilla coincida con las celdas del tablero. Si las celdas salen muy
   alargadas, aparece un aviso `OJO`: casi siempre es el orden de las esquinas o que el tablero no tiene
   7 columnas x 5 filas (usa `--columnas N --filas M`). `Enter` guarda y `Esc` cancela.

La calibracion se guarda en `calibracion.json`. Ese archivo depende de tu camara
y de donde pusiste el tablero, por eso no se sube al repositorio. La matriz es de
7 columnas x 5 filas, igual que el dashboard; para otro tamano usa
`--columnas N --filas M` al calibrar.

Con la matriz calibrada, la etiqueta de cada tag agrega `fila F col C | giro G`
(o `fuera de la matriz`). Esos son los mismos datos que usa el dashboard:

- **Fila y columna**: la celda en que esta el centro del tag. La celda de arriba a
  la izquierda es fila 1, columna 1 (queda marcada como `F1 C1` en la imagen).
- **Giro**: 0, 90, 180 o 270. El frente del cubo es el borde inferior del tag
  impreso, el opuesto al lado rojo. Un tag que se lee derecho da 0, y cada giro
  del cubo en sentido antihorario suma 90. Si tu cubo sale girado de forma
  sistematica, ajusta `rotation_offset` (multiplo de 90) en `calibracion.json`.

Para comprobar el calculo sin camara (tablero sintetico con tags en celdas y giros
conocidos, pasado por el detector real):

```powershell
py -3.10 test_calibracion.py
```

## Notas sobre tamano y rendimiento

- El numero en `px` es el promedio de los cuatro lados detectados; no son
  centimetros.
- Para calcular distancia o tamano fisico hay que calibrar la camara e indicar
  el tamano real de cada etiqueta.
- Buscar nueve familias requiere nueve procesos de deteccion por cuadro y puede
  bajar los FPS. Si sabes que familias usaras, seleccionalas con `--families`.
- Mas resolucion ayuda con etiquetas lejanas o pequenas, pero tambien usa mas CPU.
- No es posible reconocer una familia personalizada si su definicion no fue
  incluida previamente en el detector.
