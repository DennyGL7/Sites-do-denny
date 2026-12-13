@echo off
cd /d "C:\Users\Denny - PC\Documents\Antigravity\site-denny"

echo [1/3] Verificando Docker...
docker info >nul 2>&1
if not errorlevel 1 goto docker_ok

echo [AVISO] Docker Desktop ja esta fechado.
timeout /t 2 >nul
exit /b 0

:docker_ok
echo [2/3] Parando container SITE-DENNY (preservando banco e volumes)...
docker compose stop
if errorlevel 1 (
    echo [ERRO] Falha ao parar os servicos.
    pause
    exit /b 1
)

echo [3/3] Fechando Docker Desktop para liberar RAM...
taskkill /IM "Docker Desktop.exe" /F >nul 2>&1
wsl --shutdown >nul 2>&1

echo [OK] SITE-DENNY e Docker encerrados com seguranca!
timeout /t 2 >nul
