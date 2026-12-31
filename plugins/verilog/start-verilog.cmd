@echo off
setlocal DisableDelayedExpansion
rem Winc 安裝 ZIP 時才會解開執行封裝，開發資料夾直接執行原始碼。
if not exist "%~dp0.winc-bin\node.exe" goto source
if not exist "%~dp0.winc-bin\app\open-waveform.mjs" goto source
"%~dp0.winc-bin\node.exe" "%~dp0.winc-bin\app\open-waveform.mjs"
exit /b %errorlevel%

:source
node.exe "%~dp0open-waveform.mjs"
exit /b %errorlevel%
