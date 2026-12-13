@echo off
cd /d "C:\Users\Denny - PC\Documents\Antigravity\site-denny"

echo [1/3] Verificando Docker...
docker info >nul 2>&1
if not errorlevel 1 goto docker_ok

echo [AVISO] Docker Desktop ja esta fechado ou inativo. Nenhum container em execucao.
pause
exit /b 0

:docker_ok
echo [2/3] Parando servicos do SITE-DENNY (preservando banco e volumes)...
docker compose stop
if not errorlevel 1 goto stop_ok

echo [ERRO] Falha ao parar os servicos.
pause
exit /b 1

:stop_ok
echo [3/3] Status atual dos containers:
docker compose ps -a
echo [OK] SITE-DENNY parado com seguranca (dados preservados).
pause
