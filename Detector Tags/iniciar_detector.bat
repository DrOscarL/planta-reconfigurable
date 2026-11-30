@echo off
cd /d "%~dp0"
py -3.10 detector_apriltags.py
if errorlevel 1 pause
