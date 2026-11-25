@echo off
rem Btv remote + IR device test on Windows. Double-click.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0ir-test.ps1" %*
