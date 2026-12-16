@echo off
rem Instala (o reinstala) la tarea de Windows que corre el despachador cada 5 minutos.
rem Correr UNA vez en un equipo de la red de OLO, con la sesión del usuario que tiene acceso a las bases.
set TAREA=Asesor OLO ePRAC - Despachador
schtasks /Create /F /TN "%TAREA%" /SC MINUTE /MO 5 /TR "\"%~dp0tarea.cmd\"" /RL LIMITED
if errorlevel 1 (echo No se pudo crear la tarea. & exit /b 1)
echo Tarea "%TAREA%" instalada: corre cada 5 minutos.
schtasks /Run /TN "%TAREA%" >nul
