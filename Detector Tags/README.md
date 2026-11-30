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
aparente en pixeles. Por ahora la asignacion solo se muestra en pantalla; no
activa equipos ni procesos del sistema ciberfisico. No necesita conocer el
tamano fisico de la etiqueta. Una etiqueta demasiado pequena, borrosa, tapada o
sin margen blanco suficiente puede no ser detectable.

## Procesos asignados por ID

| ID | Proceso |
| --- | --- |
| 0 | Alimentador |
| 1 | Cinta |
| 3 | Procesos |
| 5 | Control de calidad |
| 6 | Empaquetado |

Los demas IDs se detectan y aparecen como `Sin asignar`.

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
