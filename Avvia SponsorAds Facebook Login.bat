@echo off
setlocal
title SponsorAds - Facebook Login

cd /d "%~dp0"

set "PORT=4173"
set "APP_URL=http://localhost:%PORT%/"
set "META_LOGIN_REDIRECT_URI=http://localhost:%PORT%/auth/callback"

if not exist "package.json" (
  echo.
  echo Questo file .bat deve stare dentro la cartella estratta di SponsorAds.
  echo Non copiarlo da solo sul Desktop.
  echo.
  echo Apri la cartella dove hai estratto lo zip e avvia il .bat da li.
  echo Deve essere nella stessa cartella di package.json, server.js e app.js.
  echo.
  pause
  exit /b 1
)

echo.
echo ==========================================
echo  SponsorAds - avvio locale
echo ==========================================
echo.
echo URL tool:
echo %APP_URL%
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js non risulta installato.
  echo Installa Node.js 20 o superiore e riprova.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installazione dipendenze...
  call npm install
  if errorlevel 1 (
    echo.
    echo Installazione non riuscita.
    pause
    exit /b 1
  )
)

echo Avvio server...
echo Quando vuoi chiudere il tool, chiudi questa finestra.
echo.

start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%APP_URL%'"
call npm start

echo.
echo Server chiuso.
pause
