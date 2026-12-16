@echo off
rem Lo ejecuta el Programador de tareas cada 5 minutos: corre el despachador del Asesor OLO ePRAC.
cd /d "%~dp0.."
node worker\despachador.js >> worker\tarea.log 2>&1
