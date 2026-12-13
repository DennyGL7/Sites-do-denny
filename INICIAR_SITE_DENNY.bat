@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0"
if errorlevel 1 (
  echo [ERRO] Nao foi possivel acessar a pasta raiz do projeto.
  goto :fail
)

echo ===================================================
echo   SITE-DENNY - Inicializacao Controlada (Docker)
echo ===================================================
echo.

set "DOCKER_EXE="
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" set "DOCKER_EXE=%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
if not defined DOCKER_EXE if exist "%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe" set "DOCKER_EXE=%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe"

where docker >nul 2>&1
if errorlevel 1 (
  if not defined DOCKER_EXE (
    echo [ERRO] Docker CLI e Docker Desktop nao encontrados neste computador.
    goto :fail
  )
)

docker info >nul 2>&1
if errorlevel 1 (
  if not defined DOCKER_EXE (
    echo [ERRO] O mecanismo Docker nao esta ativo e o executavel do Docker Desktop nao foi encontrado.
    goto :fail
  )
  echo [1/4] Iniciando Docker Desktop...
  start "" "!DOCKER_EXE!"
  set /a TRIES=0
  :wait_docker
  set /a TRIES+=1
  if !TRIES! GTR 45 (
    echo [ERRO] Tempo limite de 90s excedido aguardando o Docker Desktop iniciar.
    goto :fail
  )
  ping -n 3 127.0.0.1 >nul
  docker info >nul 2>&1
  if errorlevel 1 goto :wait_docker
  echo [OK] Docker Desktop ativo.
) else (
  echo [1/4] Docker ativo.
)

echo [2/4] Subindo servicos com docker compose up -d (sem rebuild)...
docker compose up -d
if errorlevel 1 (
  echo [ERRO] Falha ao executar "docker compose up -d".
  goto :fail
)

echo [3/4] Aguardando container site-denny-agent responder em http://127.0.0.1:8790/health ...
set /a HTRIES=0
:wait_health
set /a HTRIES+=1
if !HTRIES! GTR 30 (
  echo [ERRO] Tempo limite de 60s excedido aguardando /health responder 200.
  docker compose ps
  goto :fail
)
curl.exe -fsS "http://127.0.0.1:8790/health" >nul 2>&1
if not errorlevel 1 goto :health_ok
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8790/health' -TimeoutSec 2; if ($r.ok) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 goto :health_ok
ping -n 3 127.0.0.1 >nul
goto :wait_health

:health_ok
echo [OK] Servidor respondendo normalmente em http://127.0.0.1:8790/health.
echo.
docker compose ps
echo.

if /i not "%~2"=="--no-open" (
  echo [4/4] Abrindo dashboard no navegador padrao...
  start "" "http://127.0.0.1:8790"
) else (
  echo [4/4] Abertura automatica do navegador ignorada via parametro --no-open.
)

echo.
echo [SUCESSO] SITE-DENNY iniciado em modo seguro (automacoes e envios nao foram alterados).
if /i not "%~1"=="--no-pause" pause
exit /b 0

:fail
echo.
echo [FALHA] Nao foi possivel iniciar o SITE-DENNY. Verifique a mensagem acima.
if /i not "%~1"=="--no-pause" pause
exit /b 1
