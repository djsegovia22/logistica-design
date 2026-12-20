@echo off
title Logistica BASICA - servidor local (no cerrar esta ventana)
cd /d "%~dp0"
echo Iniciando la version basica en http://127.0.0.1:5001 ...
start "" /min cmd /c "timeout /t 4 >nul & start "" http://127.0.0.1:5001"
python app.py
echo.
echo La app se detuvo. Presiona una tecla para cerrar.
pause >nul
