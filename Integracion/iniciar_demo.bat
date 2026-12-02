@echo off
rem MODO LOCAL (respaldo sin internet): levanta el broker MQTT, el servidor web del gemelo y abre el navegador.
rem En este modo los cubos deben grabarse con MQTT_HOST = IP del notebook, MQTT_PORT = 1883 y MQTT_TLS = 0.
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
echo Para la camara:  cd "..\Detector Tags"  y  py -3.10 detector_apriltags.py --mqtt mqtt://localhost:1883
echo Sin cubos:       py -3.10 ..\Herramientas\emulador_cubos.py --broker mqtt://localhost:1883 --camara
echo.
pause
