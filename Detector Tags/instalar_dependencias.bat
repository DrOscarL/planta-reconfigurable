@echo off
cd /d "%~dp0"
py -3.10 -m pip install -r requirements.txt
if errorlevel 1 (
    echo.
    echo No se pudieron instalar las dependencias.
    pause
    exit /b 1
)
echo.
echo Instalacion terminada.
pause
