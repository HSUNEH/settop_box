@echo off
rem TV settop box installer. Double-click (or run with -Uninstall / -EnableWake / -AlwaysOn / -NoShell).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
