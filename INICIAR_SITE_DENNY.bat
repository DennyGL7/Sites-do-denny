@echo off
cd /d "C:\Users\Denny - PC\Documents\Antigravity\site-denny"

echo [1/4] Verificando Docker...
docker info >nul 2>&1
if not errorlevel 1 goto docker_ok

echo Iniciando Docker Desktop...
if exist "C:\Users\Denny - PC\AppData\Local\Programs\DockerDesktop\Docker Desktop.exe" (
    start "" "C:\Users\Denny - PC\AppData\Local\Programs\DockerDesktop\Docker Desktop.exe"
) else (
    echo [ERRO] Docker Desktop nao encontrado no caminho configurado.
    pause
    exit /b 1
)
set /a tentativas=0

:espera_docker
timeout /t 3 /nobreak >nul
docker info >nul 2>&1
if not errorlevel 1 goto docker_ok
set /a tentativas+=1
if %tentativas% lss 40 goto espera_docker
echo [ERRO] Docker Desktop nao respondeu a tempo.
pause
exit /b 1

:docker_ok
echo [1/4] Docker ativo.

echo [2/4] Subindo servicos do SITE-DENNY...
docker compose up -d
if errorlevel 1 (
    echo [ERRO] Falha ao subir o container via docker compose up -d.
    pause
    exit /b 1
)

echo [3/4] Aguardando http://127.0.0.1:8790/health...
set /a checks=0

:espera_health
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8790/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if not errorlevel 1 goto health_ok
timeout /t 2 /nobreak >nul
set /a checks+=1
if %checks% lss 30 goto espera_health
echo [ERRO] O servidor nao respondeu em http://127.0.0.1:8790/health.
pause
exit /b 1

:health_ok
echo [4/4] Abrindo painel no navegador...
start "" "http://127.0.0.1:8790"
echo [OK] SITE-DENNY iniciado em Modo Seguro!
timeout /t 3 >nul
