@echo off
rem Abre o Zelo: sobe o painel, abre o navegador na verificacao da maquina e
rem espera a escolha do perfil. Esta janela e o Zelo - fecha-la encerra tudo.
rem
rem   Zelo.bat           abre o Zelo
rem   Zelo.bat direto    sobe tudo com o perfil ja escolhido, sem abrir navegador
rem   Zelo.bat leve      o Zelo de quem usa, para computador de pouca memoria:
rem                      painel compilado em http://127.0.0.1:4173, sem as
rem                      ferramentas de desenvolvimento e sem abrir navegador
rem   Zelo.bat atalho    cria os atalhos na Area de Trabalho
rem
rem Sem acentos de proposito: o cmd le este arquivo na pagina de codigo do
rem sistema, e um acento aqui vira lixo na tela de quem abre.
setlocal
title Zelo
cd /d "%~dp0"

if /i "%~1"=="atalho" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0infra\criar-atalho.ps1"
  exit /b %errorlevel%
)

where node >nul 2>nul
if errorlevel 1 (
  echo [Zelo] O Node.js nao foi encontrado nesta maquina.
  echo        Instale o Node 22 ou mais novo em https://nodejs.org e abra de novo.
  pause
  exit /b 1
)

where pnpm >nul 2>nul
if errorlevel 1 (
  echo [Zelo] O pnpm nao foi encontrado. Rode uma vez, num terminal:
  echo            corepack enable
  echo        e abra o Zelo de novo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [Zelo] Primeira vez nesta pasta: instalando as dependencias...
  call pnpm install
  if errorlevel 1 (
    echo [Zelo] A instalacao das dependencias falhou. O motivo esta acima.
    pause
    exit /b 1
  )
)

rem E isto que faz o Zelo esperar a escolha do perfil na primeira tela.
set "ZELO_INICIO=escolher"
rem "direto": o perfil gravado sobe inteiro e nenhum navegador abre - num
rem computador de 8 GB, o navegador custa mais memoria que a camera. O painel
rem continua em http://127.0.0.1:5173 para quando alguem quiser olhar. Sem
rem perfil gravado nao ha o que subir, e vale a verificacao de sempre.
if /i "%~1"=="direto" if exist "apps\api\dados\perfil-da-maquina.json" set "ZELO_INICIO=direto"
rem "leve": o mesmo "direto", e mais - o painel e o compilado (porta 4173, a
rem mesma do celular), servido pelo proprio Zelo, e a API roda sem o vigia de
rem arquivos. Sem o Vite, o tsx watch e os pnpm por cima deles: menos memoria
rem alocada no notebook de 8 GB (2026-10-07). Sem perfil gravado, abre a
rem verificacao da maquina - ja no painel compilado.
if /i "%~1"=="leve" set "ZELO_LEVE=1"
if /i "%~1"=="leve" if exist "apps\api\dados\perfil-da-maquina.json" set "ZELO_INICIO=direto"
call pnpm dev
rem Sem erro (voce fechou, ou o Zelo ja estava no ar e so o painel abriu): a
rem janela fecha sozinha. Com erro, ela fica para o motivo ser lido.
if not errorlevel 1 exit /b 0

echo.
echo [Zelo] O Zelo parou com erro. O motivo esta nas linhas acima.
pause
