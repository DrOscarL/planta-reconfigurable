# Proyecto Cinthia y Valeria

Repositorio del proyecto de automatización y gemelo digital. Incluye el detector de AprilTags, un dashboard de simulación y los archivos de diseño mecánico disponibles.

## Contenido

- **`Detector Tags/`**: detector de cámara para nueve familias de AprilTags. Muestra el ID y el proceso asociado; la asignación se presenta en pantalla y todavía no acciona equipos. Consulta su [README](Detector%20Tags/README.md) para instalación y uso en Windows.
- **`Dashboard/`**: prototipo web de una línea de cinco estaciones con simulación local de cubos. Consulta su [README](Dashboard/README.md) para ejecutarlo.
- **Archivos CAD**: diseños editables de Fusion (`.f3d`), modelos STEP para intercambio y un STL para impresión.
- **GIF**: registros visuales de pruebas mecánicas del disco y la salida trasera.

## Requisitos principales

- Windows con Python 3.10 para el detector.
- Navegador moderno y conexión a internet para cargar Three.js desde jsDelivr en el dashboard.
- Autodesk Fusion para editar los archivos `.f3d`.

Cada carpeta incluye instrucciones más detalladas. El dashboard es una simulación local y no está conectado al detector, un PLC ni equipos físicos.
