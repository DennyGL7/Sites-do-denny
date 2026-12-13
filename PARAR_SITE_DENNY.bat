@echo off
chcp 65001 >nul
cd /d "C:\Users\Denny - PC\Documents\Antigravity\site-denny"

echo Parando servicos do SITE-DENNY (preservando banco e volumes)...
docker compose stop
if errorlevel 1 (
    echo [ERRO] Falha ao parar os servicos.
    pause
    exit /b 1
)

docker compose ps
echo [OK] SITE-DENNY parado com seguranca.
pause
