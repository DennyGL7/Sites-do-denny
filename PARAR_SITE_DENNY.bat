@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"
if errorlevel 1 (
  echo [ERRO] Nao foi possivel acessar a pasta raiz do projeto.
  goto :fail
)

echo ===================================================
echo   SITE-DENNY - Parada Controlada (Docker)
echo ===================================================
echo.

docker info >nul 2>&1
if errorlevel 1 (
  echo [ERRO] O mecanismo Docker nao esta ativo ou acessivel no momento.
  goto :fail
)

echo [1/2] Parando containers com docker compose stop (volumes preservados)...
docker compose stop
if errorlevel 1 (
  echo [ERRO] Falha ao executar "docker compose stop".
  goto :fail
)

echo.
echo [2/2] Estado atual dos servicos:
docker compose ps -a
echo.
echo [SUCESSO] SITE-DENNY parado com seguranca. Volumes e banco de dados foram preservados.
if /i not "%~1"=="--no-pause" pause
exit /b 0

:fail
echo.
echo [FALHA] Nao foi possivel parar o SITE-DENNY.
if /i not "%~1"=="--no-pause" pause
exit /b 1
