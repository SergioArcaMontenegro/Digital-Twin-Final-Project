@echo off
rem Levanta la planta en Docker: http://localhost:8080
cd /d "%~dp0"
set LOG=%~dp0docker-arranque.log
echo [%date% %time%] Inicio > "%LOG%"
docker info >nul 2>&1
if errorlevel 1 (
  echo Arrancando Docker Desktop... >> "%LOG%"
  start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
  for /l %%i in (1,1,60) do (
    timeout /t 3 /nobreak >nul
    docker info >nul 2>&1 && goto :listo
  )
  echo ERROR: Docker no responde >> "%LOG%"
  goto :fin
)
:listo
echo --- docker compose down --- >> "%LOG%"
docker compose down >> "%LOG%" 2>&1
echo --- docker compose up --build -d --- >> "%LOG%"
docker compose up --build -d >> "%LOG%" 2>&1
if errorlevel 1 (echo ERROR: fallo al construir >> "%LOG%" & goto :fin)
echo --- comprobacion --- >> "%LOG%"
timeout /t 6 /nobreak >nul
docker compose ps >> "%LOG%" 2>&1
docker exec gemelo-digital ls /app/dist >> "%LOG%" 2>&1
echo OK >> "%LOG%"
start "" http://localhost:8080/
:fin
echo [%date% %time%] Fin >> "%LOG%"
type "%LOG%" | more
pause
