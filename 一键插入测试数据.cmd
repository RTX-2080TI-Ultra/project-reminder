@echo off
rem One-click: insert 10 test records (2 done / 2 overdue / 6 due soon).
rem Extra args are passed through, e.g.:
rem   one-click.cmd --clean
rem   one-click.cmd --data-dir=.tmp\test-data
setlocal
chcp 65001 >nul
title Insert 10 test records

set "ROOT=%~dp0"
set "NODE_EXE="

where node >nul 2>nul && set "NODE_EXE=node"
if not defined NODE_EXE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"

if not defined NODE_EXE (
  echo [ERROR] Node.js not found.
  echo Install Node.js 18+ and run this file again, or run manually:
  echo     node scripts\add-test-data.js
  echo.
  if not defined TESTDATA_NO_PAUSE pause
  exit /b 1
)

if not exist "%ROOT%scripts\add-test-data.js" (
  echo [ERROR] scripts\add-test-data.js not found next to this file.
  echo Put this .cmd in the project root folder.
  echo.
  if not defined TESTDATA_NO_PAUSE pause
  exit /b 1
)

echo Inserting test records into the app data folder...
echo.
"%NODE_EXE%" "%ROOT%scripts\add-test-data.js" %*
set "CODE=%ERRORLEVEL%"
echo.
if not "%CODE%"=="0" echo [ERROR] exit code %CODE%
if not defined TESTDATA_NO_PAUSE pause
exit /b %CODE%
