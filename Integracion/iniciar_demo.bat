@echo off
rem Levanta el broker MQTT, el servidor web del gemelo y abre el navegador.
rem Requiere Mosquitto (https://mosquitto.org/download/) y Python 3.10.
cd /d "%~dp0"

set MOSQUITTO="C:\Program Files\mosquitto\mosquitto.exe"
if not exist %MOSQUITTO% (
  echo No se encontro Mosquitto en %MOSQUITTO%. Instalalo o corrige la ruta en este archivo.
  pause
  exit /b 1
)

start "Broker MQTT" %MOSQUITTO% -c "%~dp0mosquitto.conf" -v
start "Gemelo web" /d "%~dp0..\Gemelo" py -3.10 -m http.server 8000
timeout /t 2 >nul
start "" "http://localhost:8000/?broker=ws://localhost:9001"

echo.
echo Broker en los puertos 1883 (cubos y detector) y 9001 (navegador).
echo Para la camara:  cd "..\Detector Tags"  y  py -3.10 detector_apriltags.py --mqtt localhost
echo Sin cubos:       py -3.10 ..\Herramientas\emulador_cubos.py --broker localhost --camara
echo.
pause
